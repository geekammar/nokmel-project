import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { inventoryReservations, stores } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  isMerchantWriter,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { getManualWalletSettingsForCheckout } from "../payments";
import { assertRevision } from "./validation";

/**
 * Sales-process settings that do NOT belong to the canonical Shipping &
 * Fulfillment surface: the delivery customer-name requirement, quantity
 * selection and inventory tracking. Fulfillment method, pickup instructions
 * and pickup field requirements are written exclusively by
 * `updateShippingFulfillmentSettings`.
 */
export type SalesProcessSettings = {
  fulfillmentMethod: "delivery" | "pickup";
  deliveryCustomerNameRequirement: "required" | "optional" | "hidden";
  quantitySelectionEnabled: boolean;
  inventoryTrackingEnabled: boolean;
  inventoryTrackingReviewedAt: Date | null;
  settingsRevision: number;
};

export type SalesProcessSettingsView = SalesProcessSettings & {
  storeStatus: "draft" | "active" | "suspended";
  readOnly: boolean;
  pickupPaymentReady: boolean;
  inventoryReservations: {
    active: number;
    units: number;
  };
};

function requirement(value: unknown, field: string): SalesProcessSettings["deliveryCustomerNameRequirement"] {
  if (value !== "required" && value !== "optional" && value !== "hidden") {
    throw new AppError("invalid_input", 400, { field });
  }
  return value;
}

async function loadRow(executor: Executor, storeId: string) {
  const [row] = await executor
    .select({
      fulfillmentMethod: stores.fulfillmentMethod,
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

export async function getSalesProcessEditStatus(db: Executor, actor: Principal | null, storeId: string) {
  const access = await requireMerchantWorkspaceAccess(db, actor, assertUuid(storeId, "storeId"), "write");
  const row = await loadRow(db, access.storeId);
  return { id: access.storeId, storeId: access.storeId, revision: row.settingsRevision };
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
    deliveryCustomerNameRequirement: row.deliveryCustomerNameRequirement,
    quantitySelectionEnabled: row.quantitySelectionEnabled,
    inventoryTrackingEnabled: row.inventoryTrackingEnabled,
    inventoryTrackingReviewedAt: row.inventoryTrackingReviewedAt,
    settingsRevision: row.settingsRevision,
    storeStatus: access.storeStatus,
    readOnly: access.storeStatus === "suspended" || !isMerchantWriter(access.role),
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
  const fingerprint = createHash("sha256").update(JSON.stringify([
    expectedRevision, deliveryCustomerNameRequirement, quantitySelectionEnabled,
    requestedInventoryTracking, input.inventoryReviewConfirmed,
  ])).digest("hex");
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      if (existing.storeId !== access.storeId || existing.settingsRevision !== expectedRevision + 1 ||
          existing.fingerprint !== fingerprint) throw new AppError("conflict", 409);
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
    await tx
      .update(stores)
      .set({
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
        storeId: access.storeId,
        fingerprint,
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
