/**
 * Pure presentation helpers for Merchant v2 Payments & Checkout Policy (M55, M56, M72).
 * Consumes only serializable facts derived server-side from loadCheckoutPolicy —
 * never imports @/modules/*.
 */

export type PolicyPaymentMethod = "cod" | "manual_wallet";
export type PickupPaymentReason = "wallet_disabled" | "wallet_incomplete" | null;
export type DeliveryZoneSelection = "store_default" | "buyer_selection" | "unavailable" | "none";

export type CheckoutPolicySummary = {
  fulfillmentMethod: "delivery" | "pickup";
  availableMethods: readonly PolicyPaymentMethod[];
  pickupPaymentReason: PickupPaymentReason;
  deliveryZoneSelection: DeliveryZoneSelection;
  walletEnabled: boolean;
  walletReady: boolean;
  codEnabled: boolean;
  storeStatus: "draft" | "active" | "suspended";
  readOnly: boolean;
};

export type CheckoutBlockedReason =
  | "pickup_wallet_disabled"
  | "pickup_wallet_incomplete"
  | "no_payment_methods"
  | "shipping_unavailable";

export function resolveCheckoutBlockedReasons(policy: CheckoutPolicySummary): CheckoutBlockedReason[] {
  const reasons: CheckoutBlockedReason[] = [];
  if (policy.fulfillmentMethod === "pickup" && policy.pickupPaymentReason === "wallet_disabled") {
    reasons.push("pickup_wallet_disabled");
  } else if (policy.fulfillmentMethod === "pickup" && policy.pickupPaymentReason === "wallet_incomplete") {
    reasons.push("pickup_wallet_incomplete");
  } else if (policy.availableMethods.length === 0) {
    reasons.push("no_payment_methods");
  }
  if (policy.fulfillmentMethod === "delivery" && policy.deliveryZoneSelection === "unavailable") {
    reasons.push("shipping_unavailable");
  }
  return reasons;
}

export type CodEligibilityState = "eligible" | "saved_ineligible_pickup" | "disabled" | "read_only";

export function resolveCodEligibility(policy: CheckoutPolicySummary): CodEligibilityState {
  if (policy.readOnly) return "read_only";
  if (policy.fulfillmentMethod === "pickup") {
    return policy.codEnabled ? "saved_ineligible_pickup" : "disabled";
  }
  return policy.availableMethods.includes("cod") ? "eligible" : "disabled";
}

export type WalletEligibilityState = "ready" | "incomplete" | "disabled" | "read_only";

export function resolveWalletEligibility(input: {
  enabled: boolean;
  ready: boolean;
  readOnly: boolean;
}): WalletEligibilityState {
  if (input.readOnly) return "read_only";
  if (!input.enabled) return "disabled";
  return input.ready ? "ready" : "incomplete";
}
