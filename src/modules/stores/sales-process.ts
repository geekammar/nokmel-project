import { and, eq, sql } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { inventoryReservations, stores } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { getManualWalletSettingsForCheckout } from "../payments";
import { assertRevision } from "./validation";

export const PICKUP_INSTRUCTIONS_MAX_LENGTH = 500;

export type SalesProcessSettings = {
  fulfillmentMethod: "delivery" | "pickup";
  pickupInstructionsAr: string;
  pickupInstructionsEn: string;
  pickupCustomerNameRequirement: "required" | "optional" | "hidden";
  pickupCustomerPhoneRequirement: "required" | "optional" | "hidden";
  deliveryCustomerNameRequirement: "required" | "optional" | "hidden";
  quantitySelectionEnabled: boolean;
  inventoryTrackingEnabled: boolean;
  inventoryTrackingReviewedAt: Date | null;
  settingsRevision: number;
};

export type SalesProcessSettingsView = SalesProcessSettings & {
  storeStatus: "draft" | "active" | "suspended";
  wallet: {
    enabled: boolean;
    ready: boolean;
    recipientName: string;
    recipientPhone: string;
  };
  pickupPaymentReady: boolean;
  inventoryReservations: {
    active: number;
    units: number;
  };
};

function requirement(value: unknown, field: string): SalesProcessSettings["pickupCustomerNameRequirement"] {
  if (value !== "required" && value !== "optional" && value !== "hidden") {
    throw new AppError("invalid_input", 400, { field });
  }
  return value;
}

function instructions(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new AppError("invalid_input", 400, { field });
  }
  const normalized = value.replaceAll("\r\n", "\n").trim();
  if (!normalized) return "";
  if (
    normalized.length < 3 ||
    normalized.length > PICKUP_INSTRUCTIONS_MAX_LENGTH ||
    !/[\p{L}\p{N}]/u.test(normalized) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(normalized)
  ) {
    throw new AppError("invalid_input", 400, { field });
  }
  return normalized;
}

async function loadRow(executor: Executor, storeId: string) {
  const [row] = await executor
    .select({
      fulfillmentMethod: stores.fulfillmentMethod,
      pickupInstructionsAr: stores.pickupInstructionsAr,
      pickupInstructionsEn: stores.pickupInstructionsEn,
      pickupCustomerNameRequirement: stores.pickupCustomerNameRequirement,
      pickupCustomerPhoneRequirement: stores.pickupCustomerPhoneRequirement,
      deliveryCustomerNameRequirement: stores.deliveryCustomerNameRequirement,
      quantitySelectionEnabled: stores.quantitySelectionEnabled,
      inventoryTrackingEnabled: stores.inventoryTrackingEnabled,
      inventoryTrackingReviewedAt: stores.inventoryTrackingReviewedAt,
      settingsRevision: stores.settingsRevision,
      status: stores.status,
    })
    .from(stores)
    .where(eq(stores.id, storeId))
    .limit(1);
  if (!row) throw new AppError("not_found", 404);
  return row;
}

export async function getSalesProcessSettings(
  db: Executor,
  actor: Principal | null,
  storeIdValue: unknown,
): Promise<SalesProcessSettingsView> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const row = await loadRow(db, storeId);
  const [wallet, reservationRows] = await Promise.all([
    getManualWalletSettingsForCheckout(db, storeId),
    db
      .select({
        active: sql<number>`count(*)::int`,
        units: sql<number>`coalesce(sum(${inventoryReservations.quantity}), 0)::int`,
      })
      .from(inventoryReservations)
      .where(
        and(
          eq(inventoryReservations.storeId, storeId),
          eq(inventoryReservations.status, "active"),
        ),
      ),
  ]);
  const walletReady = wallet.enabled && Boolean(wallet.recipientName && wallet.recipientPhone);
  return {
    fulfillmentMethod: row.fulfillmentMethod,
    pickupInstructionsAr: row.pickupInstructionsAr,
    pickupInstructionsEn: row.pickupInstructionsEn,
    pickupCustomerNameRequirement: row.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: row.pickupCustomerPhoneRequirement,
    deliveryCustomerNameRequirement: row.deliveryCustomerNameRequirement,
    quantitySelectionEnabled: row.quantitySelectionEnabled,
    inventoryTrackingEnabled: row.inventoryTrackingEnabled,
    inventoryTrackingReviewedAt: row.inventoryTrackingReviewedAt,
    settingsRevision: row.settingsRevision,
    storeStatus: access.storeStatus,
    wallet: {
      enabled: wallet.enabled,
      ready: walletReady,
      recipientName: wallet.recipientName,
      recipientPhone: wallet.recipientPhone,
    },
    pickupPaymentReady: row.fulfillmentMethod !== "pickup" || walletReady,
    inventoryReservations: {
      active: reservationRows[0]?.active ?? 0,
      units: reservationRows[0]?.units ?? 0,
    },
  };
}

export async function updateSalesProcessSettings(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    fulfillmentMethod: unknown;
    pickupInstructionsAr: unknown;
    pickupInstructionsEn: unknown;
    pickupCustomerNameRequirement: unknown;
    pickupCustomerPhoneRequirement: unknown;
    deliveryCustomerNameRequirement?: unknown;
    quantitySelectionEnabled: unknown;
    inventoryTrackingEnabled?: unknown;
    inventoryReviewConfirmed?: unknown;
    expectedRevision: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<{ settings: SalesProcessSettingsView; replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  if (input.fulfillmentMethod !== "delivery" && input.fulfillmentMethod !== "pickup") {
    throw new AppError("invalid_input", 400, { field: "fulfillmentMethod" });
  }
  const fulfillmentMethod = input.fulfillmentMethod;
  const pickupInstructionsAr = instructions(input.pickupInstructionsAr, "pickupInstructionsAr");
  const pickupInstructionsEn = instructions(input.pickupInstructionsEn, "pickupInstructionsEn");
  if (
    fulfillmentMethod === "pickup" &&
    (!pickupInstructionsAr || !pickupInstructionsEn)
  ) {
    throw new AppError("invalid_input", 400, {
      field: pickupInstructionsAr ? "pickupInstructionsEn" : "pickupInstructionsAr",
    });
  }
  const pickupCustomerNameRequirement = requirement(
    input.pickupCustomerNameRequirement,
    "pickupCustomerNameRequirement",
  );
  const pickupCustomerPhoneRequirement = requirement(
    input.pickupCustomerPhoneRequirement,
    "pickupCustomerPhoneRequirement",
  );
  const requestedDeliveryCustomerNameRequirement = input.deliveryCustomerNameRequirement;
  const deliveryCustomerNameRequirement =
    requestedDeliveryCustomerNameRequirement === undefined
      ? undefined
      : requirement(
          requestedDeliveryCustomerNameRequirement,
          "deliveryCustomerNameRequirement",
        );
  if (typeof input.quantitySelectionEnabled !== "boolean") {
    throw new AppError("invalid_input", 400, { field: "quantitySelectionEnabled" });
  }
  const quantitySelectionEnabled = input.quantitySelectionEnabled;
  const requestedInventoryTracking = input.inventoryTrackingEnabled;
  if (requestedInventoryTracking !== undefined && typeof requestedInventoryTracking !== "boolean") {
    throw new AppError("invalid_input", 400, { field: "inventoryTrackingEnabled" });
  }
  if (
    input.inventoryReviewConfirmed !== undefined &&
    typeof input.inventoryReviewConfirmed !== "boolean"
  ) {
    throw new AppError("invalid_input", 400, { field: "inventoryReviewConfirmed" });
  }
  const expectedRevision = assertRevision(input.expectedRevision);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `store.sales-process:${access.storeId}`;
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      return {
        settings: await getSalesProcessSettings(tx, actor, storeId),
        replayed: true,
      };
    }
    const current = await tx
      .select({
        settingsRevision: stores.settingsRevision,
        inventoryTrackingEnabled: stores.inventoryTrackingEnabled,
        deliveryCustomerNameRequirement: stores.deliveryCustomerNameRequirement,
      })
      .from(stores)
      .where(eq(stores.id, storeId))
      .for("update")
      .limit(1);
    if (!current[0]) throw new AppError("not_found", 404);
    if (current[0].settingsRevision !== expectedRevision) {
      throw new AppError("stale_revision", 409);
    }
    const inventoryTrackingEnabled = requestedInventoryTracking ?? current[0].inventoryTrackingEnabled;
    const enablingInventoryTracking =
      inventoryTrackingEnabled && !current[0].inventoryTrackingEnabled;
    if (enablingInventoryTracking && input.inventoryReviewConfirmed !== true) {
      throw new AppError("inventory_review_required", 409, {
        field: "inventoryTrackingEnabled",
      });
    }
    if (fulfillmentMethod === "pickup") {
      const wallet = await getManualWalletSettingsForCheckout(tx, storeId, { lock: true });
      const ready = wallet.enabled && Boolean(wallet.recipientName && wallet.recipientPhone);
      if (!ready) {
        throw new AppError("pickup_payment_unavailable", 409, {
          field: "fulfillmentMethod",
        });
      }
    }
    await tx
      .update(stores)
      .set({
        fulfillmentMethod,
        pickupInstructionsAr,
        pickupInstructionsEn,
        pickupCustomerNameRequirement,
        pickupCustomerPhoneRequirement,
        deliveryCustomerNameRequirement:
          deliveryCustomerNameRequirement ?? current[0].deliveryCustomerNameRequirement,
        quantitySelectionEnabled,
        inventoryTrackingEnabled,
        inventoryTrackingReviewedAt: enablingInventoryTracking ? now : undefined,
        settingsRevision: current[0].settingsRevision + 1,
        updatedAt: now,
      })
      .where(eq(stores.id, storeId));
    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      {
        storeId,
        fulfillmentMethod,
        deliveryCustomerNameRequirement:
          deliveryCustomerNameRequirement ?? current[0].deliveryCustomerNameRequirement,
        inventoryTrackingEnabled,
        settingsRevision: current[0].settingsRevision + 1,
      },
      now,
    );
    return {
      settings: await getSalesProcessSettings(tx, actor, storeId),
      replayed: false,
    };
  });
}
