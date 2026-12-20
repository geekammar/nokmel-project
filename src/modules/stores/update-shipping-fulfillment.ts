import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { stores, storeShippingZones } from "@/db/schema";
import { isStagingOptionalDeliveryAreaEnabled } from "@/shared/staging-delivery";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  isMerchantWriter,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { getManualWalletSettingsForCheckout } from "../payments";
import { assertRevision, assertShippingFeeMinor } from "./validation";

import { classifyShippingPricing, type ShippingPricingMode } from "./shipping-pricing";

export const PICKUP_INSTRUCTIONS_MAX_LENGTH = 500;
export type { ShippingPricingMode } from "./shipping-pricing";
export type OtherAreaPolicy =
  | { kind: "free" }
  | { kind: "fixed"; feeMinor: number }
  | { kind: "inquiry" };

export type ShippingFulfillmentSettingsView = {
  fulfillmentMethod: "delivery" | "pickup";
  pickupInstructionsAr: string;
  pickupInstructionsEn: string;
  pickupCustomerNameRequirement: "required" | "optional" | "hidden";
  pickupCustomerPhoneRequirement: "required" | "optional" | "hidden";
  /** Null means the configured rate is unavailable, not zero. */
  pricingMode: ShippingPricingMode | null;
  fixedFeeMinor: number | null;
  otherAreaFeeMinor: number | null;
  /** True when the store default zone is an older non-flat-rate group. */
  legacyDefaultZone: boolean;
  defaultGroupId: string | null;
  settingsRevision: number;
  storeStatus: "draft" | "active" | "suspended";
  readOnly: boolean;
  wallet: { enabled: boolean; ready: boolean };
};

const FREE_FLAT_RATE_NAMES = { nameAr: "شحن مجاني", nameEn: "Free shipping" };
const FIXED_FLAT_RATE_NAMES = { nameAr: "شحن بسعر موحّد", nameEn: "Flat-rate shipping" };

function requirement(value: unknown, field: string): "required" | "optional" | "hidden" {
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

function parsePricingMode(value: unknown): ShippingPricingMode {
  if (value !== "free" && value !== "fixed" && value !== "area") {
    throw new AppError("invalid_input", 400, { field: "pricingMode" });
  }
  return value;
}

function parseOtherAreaPolicy(value: unknown): OtherAreaPolicy | undefined {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== "object") {
    throw new AppError("invalid_input", 400, { field: "otherAreaPolicy" });
  }
  const policy = value as { kind?: unknown; feeMinor?: unknown };
  if (policy.kind === "free") return { kind: "free" };
  if (policy.kind === "inquiry") return { kind: "inquiry" };
  if (policy.kind === "fixed") {
    return { kind: "fixed", feeMinor: assertShippingFeeMinor(policy.feeMinor, "otherAreaFeeMinor") };
  }
  throw new AppError("invalid_input", 400, { field: "otherAreaPolicy" });
}

type Row = {
  fulfillmentMethod: "delivery" | "pickup";
  pickupInstructionsAr: string;
  pickupInstructionsEn: string;
  pickupCustomerNameRequirement: "required" | "optional" | "hidden";
  pickupCustomerPhoneRequirement: "required" | "optional" | "hidden";
  otherAreaShippingFeeMinor: number | null;
  telegramDefaultZoneId: string | null;
  settingsRevision: number;
  status: "draft" | "active" | "suspended";
};

async function loadRow(executor: Executor, storeId: string): Promise<Row> {
  const [row] = await executor
    .select({
      fulfillmentMethod: stores.fulfillmentMethod,
      pickupInstructionsAr: stores.pickupInstructionsAr,
      pickupInstructionsEn: stores.pickupInstructionsEn,
      pickupCustomerNameRequirement: stores.pickupCustomerNameRequirement,
      pickupCustomerPhoneRequirement: stores.pickupCustomerPhoneRequirement,
      otherAreaShippingFeeMinor: stores.otherAreaShippingFeeMinor,
      telegramDefaultZoneId: stores.telegramDefaultZoneId,
      settingsRevision: stores.settingsRevision,
      status: stores.status,
    })
    .from(stores)
    .where(eq(stores.id, storeId))
    .limit(1);
  if (!row) throw new AppError("not_found", 404);
  return row;
}

async function loadDefaultZone(
  executor: Executor,
  storeId: string,
  zoneId: string | null,
) {
  if (!zoneId) return null;
  const [zone] = await executor
    .select({ id: storeShippingZones.id, enabled: storeShippingZones.enabled, feeMinor: storeShippingZones.feeMinor, flatRate: storeShippingZones.flatRate })
    .from(storeShippingZones)
    .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, storeId)))
    .limit(1);
  return zone ?? null;
}

export async function getShippingFulfillmentSettings(
  db: Executor,
  actor: Principal | null,
  storeIdValue: unknown,
): Promise<ShippingFulfillmentSettingsView> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const row = await loadRow(db, storeId);
  const [wallet, defaultZone] = await Promise.all([
    getManualWalletSettingsForCheckout(db, storeId),
    loadDefaultZone(db, storeId, row.telegramDefaultZoneId),
  ]);
  const pricingMode = classifyShippingPricing(row.telegramDefaultZoneId, defaultZone);
  return {
    fulfillmentMethod: row.fulfillmentMethod,
    pickupInstructionsAr: row.pickupInstructionsAr,
    pickupInstructionsEn: row.pickupInstructionsEn,
    pickupCustomerNameRequirement: row.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: row.pickupCustomerPhoneRequirement,
    pricingMode,
    fixedFeeMinor: pricingMode === "free" || pricingMode === "fixed" ? defaultZone!.feeMinor : null,
    otherAreaFeeMinor: row.otherAreaShippingFeeMinor,
    legacyDefaultZone: defaultZone !== null && !defaultZone.flatRate,
    defaultGroupId: pricingMode === "area" ? row.telegramDefaultZoneId : null,
    settingsRevision: row.settingsRevision,
    storeStatus: access.storeStatus,
    readOnly: access.storeStatus === "suspended" || !isMerchantWriter(access.role),
    wallet: {
      enabled: wallet.enabled,
      ready: wallet.enabled && Boolean(wallet.recipientName && wallet.recipientPhone),
    },
  };
}

export async function updateShippingFulfillmentSettings(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    fulfillmentMethod: unknown;
    pickupInstructionsAr: unknown;
    pickupInstructionsEn: unknown;
    pickupCustomerNameRequirement: unknown;
    pickupCustomerPhoneRequirement: unknown;
    /** Omit the price fields to retain the store’s existing delivery rates. */
    pricingMode?: unknown;
    fixedFeeMinor?: unknown;
    /** New clients only send this for a deliberate switch away from a saved group. */
    replaceDefaultGroup?: unknown;
    otherAreaPolicy?: unknown;
    /** For area pricing only: omit to preserve, or send null to clear. */
    defaultGroupId?: unknown;
    expectedRevision: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<{ settings: ShippingFulfillmentSettingsView; replayed: boolean }> {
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
  const pricingMode = input.pricingMode === undefined ? undefined : parsePricingMode(input.pricingMode);
  if (pricingMode === undefined && input.fixedFeeMinor !== undefined) {
    throw new AppError("invalid_input", 400, { field: "pricingMode" });
  }
  if (input.replaceDefaultGroup !== undefined && (input.replaceDefaultGroup !== true ||
      fulfillmentMethod !== "delivery" || (pricingMode !== "free" && pricingMode !== "fixed"))) {
    throw new AppError("invalid_input", 400, { field: "replaceDefaultGroup" });
  }
  let fixedFeeMinor: number | null = null;
  if (fulfillmentMethod === "delivery" && pricingMode === "fixed") {
    const fee = input.fixedFeeMinor;
    if (typeof fee !== "number" || !Number.isInteger(fee) || fee < 1) {
      throw new AppError("invalid_input", 400, { field: "fixedFeeMinor" });
    }
    fixedFeeMinor = assertShippingFeeMinor(fee, "fixedFeeMinor");
  }
  const requestedOtherArea = parseOtherAreaPolicy(input.otherAreaPolicy);
  if (requestedOtherArea !== undefined && (fulfillmentMethod !== "delivery" || pricingMode !== "area")) {
    throw new AppError("invalid_input", 400, { field: "otherAreaPolicy" });
  }
  const optionalDefaultEnabled = isStagingOptionalDeliveryAreaEnabled();
  let requestedDefaultGroupId: string | null | undefined;
  if (input.defaultGroupId !== undefined) {
    if (!optionalDefaultEnabled || fulfillmentMethod !== "delivery" || pricingMode !== "area") {
      throw new AppError("invalid_input", 400, { field: "defaultGroupId" });
    }
    requestedDefaultGroupId = input.defaultGroupId === null
      ? null
      : assertUuid(input.defaultGroupId, "defaultGroupId");
  }
  const expectedRevision = assertRevision(input.expectedRevision);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `store.shipping-fulfillment:${access.storeId}`;
  const now = input.now ?? new Date();
  // Omission preserves the current pointer, while explicit null clears it.
  const defaultGroupIntent = requestedDefaultGroupId === undefined ? ["keep"] : ["set", requestedDefaultGroupId];
  const fingerprint = createHash("sha256").update(JSON.stringify([
    expectedRevision, fulfillmentMethod, pickupInstructionsAr, pickupInstructionsEn,
    pickupCustomerNameRequirement, pickupCustomerPhoneRequirement, pricingMode, fixedFeeMinor,
    input.replaceDefaultGroup === true, requestedOtherArea, optionalDefaultEnabled, defaultGroupIntent,
  ])).digest("hex");

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      if (existing.storeId !== access.storeId || existing.fingerprint !== fingerprint ||
          existing.settingsRevision !== expectedRevision + 1) throw new AppError("conflict", 409);
      const settings = await getShippingFulfillmentSettings(tx, actor, storeId);
      if (settings.settingsRevision !== expectedRevision + 1) throw new AppError("conflict", 409);
      return { settings, replayed: true };
    }
    const current = await tx
      .select({
        settingsRevision: stores.settingsRevision,
        otherAreaShippingFeeMinor: stores.otherAreaShippingFeeMinor,
        telegramDefaultZoneId: stores.telegramDefaultZoneId,
      })
      .from(stores)
      .where(eq(stores.id, storeId))
      .for("update")
      .limit(1);
    if (!current[0]) throw new AppError("not_found", 404);
    if (current[0].settingsRevision !== expectedRevision) {
      throw new AppError("stale_revision", 409);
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

    let selectedZoneId = current[0].telegramDefaultZoneId;
    if (fulfillmentMethod === "delivery" && pricingMode !== undefined) {
      if (pricingMode === "area") {
        if (requestedDefaultGroupId) {
          // Serialize against edits to this group without acquiring the zone
          // conflict advisory lock. Zone writers do not lock the store row.
          const [group] = await tx
            .select({ id: storeShippingZones.id })
            .from(storeShippingZones)
            .where(and(
              eq(storeShippingZones.id, requestedDefaultGroupId),
              eq(storeShippingZones.storeId, storeId),
              eq(storeShippingZones.enabled, true),
              eq(storeShippingZones.flatRate, false),
            ))
            .for("share")
            .limit(1);
          if (!group) throw new AppError("invalid_input", 400, { field: "defaultGroupId" });
        }
        // Retain regular groups and their fees; disable only the synthetic rate.
        await tx
          .update(storeShippingZones)
          .set({ enabled: false, updatedAt: now })
          .where(and(
            eq(storeShippingZones.storeId, storeId),
            eq(storeShippingZones.flatRate, true),
            eq(storeShippingZones.enabled, true),
          ));
        if (optionalDefaultEnabled && requestedDefaultGroupId === undefined) {
          const saved = await loadDefaultZone(tx, storeId, selectedZoneId);
          // No explicit edit: retain a regular pointer, including a disabled
          // one that needs explicit repair; never retain a synthetic flat rate.
          if (saved?.flatRate) selectedZoneId = null;
        } else {
          selectedZoneId = requestedDefaultGroupId ?? null;
        }
      } else {
        const feeMinor = pricingMode === "free" ? 0 : (fixedFeeMinor ?? 0);
        // Full-form clients may resend the same fee on an unrelated save.
        // Do not replace a real delivery group with a synthetic rate in that case.
        const defaultZone = await loadDefaultZone(tx, storeId, selectedZoneId);
        if (optionalDefaultEnabled || input.replaceDefaultGroup || !defaultZone || defaultZone.flatRate || defaultZone.feeMinor !== feeMinor) {
          const names = pricingMode === "free" ? FREE_FLAT_RATE_NAMES : FIXED_FLAT_RATE_NAMES;
          const [zone] = await tx
            .insert(storeShippingZones)
            .values({ storeId, flatRate: true, feeMinor, enabled: true, ...names, updatedAt: now })
            .onConflictDoUpdate({
              target: storeShippingZones.storeId,
              targetWhere: sql`${storeShippingZones.flatRate}`,
              set: { feeMinor, enabled: true, ...names, updatedAt: now },
            })
            .returning({ id: storeShippingZones.id });
          selectedZoneId = zone.id;
        }
      }
    }

    // Other-area policy applies only to area-based pricing. A NULL fee always
    // means "no confirmed coverage" (shipping inquiry) and is NEVER inferred
    // as free shipping: an omitted policy preserves the saved value exactly,
    // including NULL. Newly created stores receive an explicit zero at
    // creation (see create-draft-store), so a NULL on an existing store keeps
    // its historical inquiry meaning across every pricing-mode transition.
    let otherAreaFeeMinor = current[0].otherAreaShippingFeeMinor;
    if (fulfillmentMethod === "delivery" && pricingMode === "area") {
      if (requestedOtherArea !== undefined) {
        otherAreaFeeMinor =
          requestedOtherArea.kind === "free" ? 0
            : requestedOtherArea.kind === "fixed" ? requestedOtherArea.feeMinor
              : null;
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
        telegramDefaultZoneId: selectedZoneId,
        otherAreaShippingFeeMinor: otherAreaFeeMinor,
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
        pricingMode: pricingMode ?? "unchanged",
        fixedFeeMinor,
        otherAreaFeeMinor,
        settingsRevision: current[0].settingsRevision + 1,
        fingerprint,
      },
      now,
    );
    return {
      settings: await getShippingFulfillmentSettings(tx, actor, storeId),
      replayed: false,
    };
  });
}
