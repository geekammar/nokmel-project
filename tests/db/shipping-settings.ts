import { randomUUID } from "node:crypto";
import type { Database } from "../../src/db/types";
import type { Principal } from "../../src/modules/identity";
import {
  getShippingFulfillmentSettings,
  updateShippingFulfillmentSettings,
  type OtherAreaPolicy,
} from "../../src/modules/stores";

/**
 * Test helpers for the canonical Shipping & Fulfillment writer. They read the
 * current settingsRevision first so callers never need to track it.
 */

export async function switchPricingMode(
  db: Database,
  merchant: Principal,
  storeId: string,
  pricingMode: "free" | "fixed" | "area",
  input: { fixedFeeMinor?: number; otherAreaPolicy?: OtherAreaPolicy } = {},
): Promise<void> {
  const current = await getShippingFulfillmentSettings(db, merchant, storeId);
  await updateShippingFulfillmentSettings(db, merchant, {
    storeId,
    fulfillmentMethod: current.fulfillmentMethod,
    pickupInstructionsAr: current.pickupInstructionsAr,
    pickupInstructionsEn: current.pickupInstructionsEn,
    pickupCustomerNameRequirement: current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: current.pickupCustomerPhoneRequirement,
    pricingMode,
    fixedFeeMinor: pricingMode === "fixed" ? (input.fixedFeeMinor ?? 2_500) : undefined,
    // Tests keep an unconfigured Other area unless explicitly overridden,
    // matching the pre-consolidation "no coverage" semantics. The policy is
    // only written for delivery area pricing.
    otherAreaPolicy:
      pricingMode === "area" && current.fulfillmentMethod === "delivery"
        ? (input.otherAreaPolicy ?? { kind: "inquiry" })
        : undefined,
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  });
}

export async function switchToPickup(
  db: Database,
  merchant: Principal,
  storeId: string,
  input: {
    pickupInstructionsAr?: string;
    pickupInstructionsEn?: string;
    pickupCustomerNameRequirement?: "required" | "optional" | "hidden";
    pickupCustomerPhoneRequirement?: "required" | "optional" | "hidden";
  } = {},
): Promise<void> {
  const current = await getShippingFulfillmentSettings(db, merchant, storeId);
  await updateShippingFulfillmentSettings(db, merchant, {
    storeId,
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: input.pickupInstructionsAr ?? "الاستلام من الفرع.",
    pickupInstructionsEn: input.pickupInstructionsEn ?? "Pick up from the branch.",
    pickupCustomerNameRequirement:
      input.pickupCustomerNameRequirement ?? current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement:
      input.pickupCustomerPhoneRequirement ?? current.pickupCustomerPhoneRequirement,
    pricingMode: current.pricingMode,
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  });
}

export async function switchToDelivery(
  db: Database,
  merchant: Principal,
  storeId: string,
): Promise<void> {
  const current = await getShippingFulfillmentSettings(db, merchant, storeId);
  await updateShippingFulfillmentSettings(db, merchant, {
    storeId,
    fulfillmentMethod: "delivery",
    pickupInstructionsAr: current.pickupInstructionsAr,
    pickupInstructionsEn: current.pickupInstructionsEn,
    pickupCustomerNameRequirement: current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: current.pickupCustomerPhoneRequirement,
    pricingMode: current.pricingMode,
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  });
}
