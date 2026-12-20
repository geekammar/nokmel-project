import type { CheckoutCart, CheckoutQuote } from "@/db/schema";
import { AppError } from "../identity";
import {
  resolveCheckoutPaymentMethod,
  type PaymentMethodValue,
} from "../payments";
import { CART_QUANTITY_MAX, type CheckoutStepValue } from "./validation";

export const SALES_FLOW_POLICY_VERSION = 5 as const;

export type CheckoutRequirement = "required" | "optional" | "hidden";
export type CheckoutFulfillmentMethod = "delivery" | "pickup";
export type CheckoutField =
  | "customerName"
  | "customerPhone"
  | "addressText"
  | "zoneId";

export type PickupPaymentReason = "wallet_disabled" | "wallet_incomplete" | null;

export type SalesFlowPolicy = {
  version: typeof SALES_FLOW_POLICY_VERSION;
  fulfillment: {
    method: CheckoutFulfillmentMethod;
    pickupInstructionsAr: string;
    pickupInstructionsEn: string;
  };
  delivery: {
    mode: "shipping" | "pickup";
    zoneSelection: "store_default" | "buyer_selection" | "unavailable" | "none";
    /** Mandatory rate only. An optional suggestion never supplies a cart zone. */
    defaultZoneId: string | null;
    suggestedZoneId: string | null;
    stagingAreaRules: boolean;
    address: CheckoutRequirement;
    zone: CheckoutRequirement;
    /**
     * Other-area coverage is a separate explicit merchant setting. A null fee
     * means no configured coverage: selecting "Other" can never produce a
     * payable quote; the buyer is offered a shipping inquiry instead.
     */
    otherArea: { feeMinor: number | null };
  };
  customer: {
    name: CheckoutRequirement;
    phone: CheckoutRequirement;
  };
  quantity: {
    maxPerSku: number;
  };
  inventory: {
    trackingEnabled: boolean;
  };
  payments: {
    availableMethods: readonly PaymentMethodValue[];
    pickupPaymentReason: PickupPaymentReason;
  };
};

type CartCheckoutFields = Pick<
  CheckoutCart,
  "customerName" | "customerPhone" | "addressText" | "zoneId" | "paymentMethod"
> & Partial<Pick<CheckoutCart, "customerNameSkipped" | "customerPhoneSkipped" | "otherAreaSelected">>;

type QuoteCheckoutFields = Pick<
  CheckoutQuote,
  | "customerName"
  | "customerPhone"
  | "customerNameRequirement"
  | "customerPhoneRequirement"
  | "addressText"
  | "zoneId"
  | "fulfillmentMethod"
  | "pickupInstructionsAr"
  | "pickupInstructionsEn"
  | "quantityLimit"
  | "inventoryTracking"
  | "paymentMethod"
> & Partial<Pick<CheckoutQuote, "otherAreaSelected" | "shippingFeeMinor">>;

export type EffectiveCheckoutFields = {
  customerName: string | null;
  customerPhone: string | null;
  addressText: string | null;
  zoneId: string | null;
};

export type MissingCheckoutField = {
  field: CheckoutField;
  step: CheckoutStepValue;
  requirement: CheckoutRequirement;
};

export type CheckoutDecision = {
  version: typeof SALES_FLOW_POLICY_VERSION;
  step: CheckoutStepValue;
  missing: MissingCheckoutField | null;
  paymentMethod: PaymentMethodValue | null;
};

/**
 * Resolves the single sales policy used by checkout steps, validation, pricing
 * and confirmation. Delivery remains the default. Delivery configures only the
 * customer-name requirement and keeps the contact phone, address and zone
 * required. Pickup deliberately filters payment methods to a valid manual wallet
 * and hides delivery fields.
 */
export function resolveSalesFlowPolicy(input: {
  defaultZoneId: string | null;
  /** Undefined is the legacy interpretation; null is a broken saved default. */
  stagingDeliveryPricing?: "area" | "free" | "fixed" | null;
  paymentMethods: readonly PaymentMethodValue[];
  fulfillmentMethod?: CheckoutFulfillmentMethod;
  pickupInstructionsAr?: string;
  pickupInstructionsEn?: string;
  pickupCustomerNameRequirement?: CheckoutRequirement;
  pickupCustomerPhoneRequirement?: CheckoutRequirement;
  deliveryCustomerNameRequirement?: CheckoutRequirement;
  otherAreaShippingFeeMinor?: number | null;
  quantitySelectionEnabled?: boolean;
  inventoryTrackingEnabled?: boolean;
  walletReady?: boolean;
}): SalesFlowPolicy {
  const fulfillmentMethod = input.fulfillmentMethod ?? "delivery";
  const quantitySelectionEnabled = input.quantitySelectionEnabled ?? true;
  const inventoryTrackingEnabled = input.inventoryTrackingEnabled ?? true;
  const walletEnabled = input.paymentMethods.includes("manual_wallet");
  const walletReady = input.walletReady ?? walletEnabled;
  const pickupPaymentReason: PickupPaymentReason =
    fulfillmentMethod !== "pickup" || (walletEnabled && walletReady)
      ? null
      : walletEnabled
        ? "wallet_incomplete"
        : "wallet_disabled";
  const methods = fulfillmentMethod === "pickup"
    ? input.paymentMethods.filter((method) => method === "manual_wallet" && walletReady)
    : input.paymentMethods;
  const stagingAreaRules = input.stagingDeliveryPricing !== undefined;
  const unavailable = input.stagingDeliveryPricing === null;
  const suggestArea = input.stagingDeliveryPricing === "area";
  const defaultZoneId = suggestArea || unavailable ? null : input.defaultZoneId;
  return {
    version: SALES_FLOW_POLICY_VERSION,
    fulfillment: {
      method: fulfillmentMethod,
      pickupInstructionsAr: input.pickupInstructionsAr ?? "",
      pickupInstructionsEn: input.pickupInstructionsEn ?? "",
    },
    delivery: fulfillmentMethod === "pickup"
      ? {
          mode: "pickup",
          zoneSelection: "none",
          defaultZoneId: null,
          suggestedZoneId: null,
          stagingAreaRules: false,
          address: "hidden",
          zone: "hidden",
          otherArea: { feeMinor: null },
        }
      : {
          mode: "shipping",
          zoneSelection: unavailable ? "unavailable" : defaultZoneId ? "store_default" : "buyer_selection",
          defaultZoneId,
          suggestedZoneId: suggestArea ? input.defaultZoneId : null,
          stagingAreaRules,
          address: "required",
          zone: "required",
          otherArea: { feeMinor: input.otherAreaShippingFeeMinor ?? null },
        },
    customer: {
      name: fulfillmentMethod === "pickup"
        ? input.pickupCustomerNameRequirement ?? "required"
        : input.deliveryCustomerNameRequirement ?? "required",
      phone: fulfillmentMethod === "pickup"
        ? input.pickupCustomerPhoneRequirement ?? "required"
        : "required",
    },
    quantity: {
      maxPerSku: quantitySelectionEnabled ? CART_QUANTITY_MAX : 1,
    },
    inventory: {
      trackingEnabled: inventoryTrackingEnabled,
    },
    payments: {
      availableMethods: [...new Set(methods)],
      pickupPaymentReason,
    },
  };
}

/** Applies hidden-field rules before a value can reach a quote or order. */
export function effectiveCheckoutFields(
  cart: CartCheckoutFields,
  policy: SalesFlowPolicy,
): EffectiveCheckoutFields {
  return {
    customerName: policy.customer.name === "hidden" ? null : cart.customerName,
    customerPhone: policy.customer.phone === "hidden" ? null : cart.customerPhone,
    addressText: policy.delivery.address === "hidden" ? null : cart.addressText,
    zoneId: policy.delivery.zone === "hidden" ? null : cart.zoneId,
  };
}

function isMissingField(
  value: string | null,
  requirement: CheckoutRequirement,
): boolean {
  return requirement === "required" && !value;
}

function promptFor(
  cart: CartCheckoutFields,
  policy: SalesFlowPolicy,
  field: CheckoutField,
  value: string | null,
  requirement: CheckoutRequirement,
  step: CheckoutStepValue,
): MissingCheckoutField | null {
  if (requirement === "hidden") return null;
  if (requirement === "required" && !value) {
    return { field, step, requirement };
  }
  if (
    requirement === "optional" &&
    !value &&
    !(field === "customerName" ? cart.customerNameSkipped : cart.customerPhoneSkipped)
  ) {
    return { field, step, requirement };
  }
  return null;
}

/**
 * An Other-area selection satisfies the delivery-zone requirement only while
 * it is actually payable: the store must still be in buyer-selection shipping
 * mode with an authoritative configured fee. A removed fee, a pickup switch
 * or store-default pricing invalidates the selection instead of hiding the
 * missing zone behind it.
 */
function otherAreaSatisfiesZone(cart: CartCheckoutFields, policy: SalesFlowPolicy): boolean {
  return cart.otherAreaSelected === true &&
    policy.delivery.mode === "shipping" &&
    policy.delivery.zoneSelection === "buyer_selection" &&
    policy.delivery.otherArea.feeMinor !== null;
}

function checkoutFieldPrompt(
  cart: CartCheckoutFields,
  policy: SalesFlowPolicy,
  options: { shippingZoneFirst?: boolean; promptOptional?: boolean },
): MissingCheckoutField | null {
  const fields = effectiveCheckoutFields(cart, policy);
  const zoneRequired = policy.delivery.zone === "required";
  if (
    options.shippingZoneFirst &&
    policy.delivery.mode === "shipping" &&
    zoneRequired &&
    !fields.zoneId &&
    !otherAreaSatisfiesZone(cart, policy)
  ) {
    return { field: "zoneId", step: "zone", requirement: "required" };
  }
  // Address-first journey: after the zone (or Other area) selection the buyer
  // enters one complete delivery address, then name and phone per policy.
  if (isMissingField(fields.addressText, policy.delivery.address)) {
    return {
      field: "addressText",
      step: "address",
      requirement: policy.delivery.address,
    };
  }
  if (options.promptOptional) {
    const name = promptFor(
      cart,
      policy,
      "customerName",
      fields.customerName,
      policy.customer.name,
      "name",
    );
    if (name) return name;
    const phone = promptFor(
      cart,
      policy,
      "customerPhone",
      fields.customerPhone,
      policy.customer.phone,
      "phone",
    );
    if (phone) return phone;
  } else {
    if (isMissingField(fields.customerName, policy.customer.name)) {
      return {
        field: "customerName",
        step: "name",
        requirement: policy.customer.name,
      };
    }
    if (isMissingField(fields.customerPhone, policy.customer.phone)) {
      return {
        field: "customerPhone",
        step: "phone",
        requirement: policy.customer.phone,
      };
    }
  }
  if (policy.delivery.mode === "shipping" && zoneRequired && !fields.zoneId && !otherAreaSatisfiesZone(cart, policy)) {
    return { field: "zoneId", step: "zone", requirement: "required" };
  }
  return null;
}

export function firstMissingCheckoutField(
  cart: CartCheckoutFields,
  policy: SalesFlowPolicy,
  options: { shippingZoneFirst?: boolean } = {},
): MissingCheckoutField | null {
  return checkoutFieldPrompt(cart, policy, options);
}

/** UI prompt includes one explicit optional-field decision per buyer. */
export function firstCheckoutPrompt(
  cart: CartCheckoutFields,
  policy: SalesFlowPolicy,
  options: { shippingZoneFirst?: boolean } = {},
): MissingCheckoutField | null {
  return checkoutFieldPrompt(cart, policy, { ...options, promptOptional: true });
}

export function isPaymentMethodAvailable(
  policy: SalesFlowPolicy,
  method: PaymentMethodValue,
): boolean {
  return policy.payments.availableMethods.includes(method);
}

export function decideCheckout(
  cart: CartCheckoutFields,
  policy: SalesFlowPolicy,
  options: { shippingZoneFirst?: boolean; promptOptional?: boolean } = {},
): CheckoutDecision {
  if (policy.payments.availableMethods.length === 0) {
    return {
      version: policy.version,
      step: "payment",
      missing: null,
      paymentMethod: null,
    };
  }
  const missing = checkoutFieldPrompt(cart, policy, options);
  if (missing) {
    return {
      version: policy.version,
      step: missing.step,
      missing,
      paymentMethod: null,
    };
  }
  const paymentMethod = resolveCheckoutPaymentMethod(
    policy.payments.availableMethods,
    cart.paymentMethod,
  );
  return {
    version: policy.version,
    step: paymentMethod ? "review" : "payment",
    missing: null,
    paymentMethod,
  };
}

export function isDeliveryZoneAllowed(
  policy: SalesFlowPolicy,
  zone: { id: string; enabled: boolean; flatRate?: boolean } | null,
): boolean {
  if (policy.delivery.mode !== "shipping" || !zone?.enabled) return false;
  if (policy.delivery.zoneSelection === "buyer_selection") {
    return !policy.delivery.stagingAreaRules || zone.flatRate === false;
  }
  return policy.delivery.zoneSelection === "store_default" &&
    zone.id === policy.delivery.defaultZoneId &&
    (!policy.delivery.stagingAreaRules || zone.flatRate === true);
}

export function quantityLimitExceeded(
  items: readonly { skuId: string; quantity: number }[],
  policy: SalesFlowPolicy,
): { skuId: string; quantity: number; limit: number } | null {
  const item = items.find((candidate) => candidate.quantity > policy.quantity.maxPerSku);
  return item
    ? { skuId: item.skuId, quantity: item.quantity, limit: policy.quantity.maxPerSku }
    : null;
}

function incompleteCheckout(
  field: CheckoutField | "paymentMethod",
): AppError {
  return new AppError("checkout_incomplete", 409, { field });
}

function paymentUnavailable(policy: SalesFlowPolicy): AppError {
  return policy.fulfillment.method === "pickup"
    ? new AppError("pickup_payment_unavailable", 409, { field: "paymentMethod" })
    : new AppError("payment_method_unavailable", 409);
}

export function assertCheckoutFieldsAllowed(
  cart: CartCheckoutFields,
  policy: SalesFlowPolicy,
): void {
  if (policy.customer.name === "hidden" && cart.customerName) {
    throw new AppError("checkout_field_unavailable", 409, { field: "customerName" });
  }
  if (policy.customer.phone === "hidden" && cart.customerPhone) {
    throw new AppError("checkout_field_unavailable", 409, { field: "customerPhone" });
  }
  if (policy.delivery.address === "hidden" && cart.addressText) {
    throw new AppError("checkout_field_unavailable", 409, { field: "addressText" });
  }
  if (policy.delivery.zone === "hidden" && cart.zoneId) {
    throw new AppError("checkout_field_unavailable", 409, { field: "zoneId" });
  }
  if (policy.delivery.zone === "hidden" && cart.otherAreaSelected) {
    throw new AppError("checkout_field_unavailable", 409, { field: "zoneId" });
  }
}

/**
 * Shared quote-time gate. Hidden fields are dropped, optional fields may be
 * empty, and only a compatible payment method can produce a quote.
 */
export function assertCheckoutCanQuote(
  cart: CartCheckoutFields,
  policy: SalesFlowPolicy,
) {
  if (policy.delivery.zoneSelection === "unavailable") {
    throw new AppError("zone_unavailable", 409);
  }
  const fields = effectiveCheckoutFields(cart, policy);
  if (isMissingField(fields.customerName, policy.customer.name)) {
    throw incompleteCheckout("customerName");
  }
  if (isMissingField(fields.customerPhone, policy.customer.phone)) {
    throw incompleteCheckout("customerPhone");
  }
  if (isMissingField(fields.addressText, policy.delivery.address)) {
    throw incompleteCheckout("addressText");
  }
  if (
    policy.delivery.mode === "shipping" &&
    policy.delivery.zoneSelection === "store_default" &&
    !cart.otherAreaSelected &&
    fields.zoneId !== policy.delivery.defaultZoneId
  ) {
    throw new AppError("zone_unavailable", 409);
  }
  if (policy.delivery.zone === "required" && !fields.zoneId && !cart.otherAreaSelected) {
    throw incompleteCheckout("zoneId");
  }
  if (cart.otherAreaSelected) {
    // Other-area selection is only a payable destination when the merchant
    // configured an authoritative fee. An unknown fee can never produce a quote.
    if (policy.delivery.mode !== "shipping" || policy.delivery.zoneSelection !== "buyer_selection") {
      throw new AppError("checkout_field_unavailable", 409, { field: "zoneId" });
    }
    if (policy.delivery.otherArea.feeMinor === null) {
      throw new AppError("other_area_fee_missing", 409);
    }
    if (fields.zoneId) {
      throw new AppError("checkout_field_unavailable", 409, { field: "zoneId" });
    }
  }
  if (policy.payments.availableMethods.length === 0) {
    throw paymentUnavailable(policy);
  }
  const paymentMethod = resolveCheckoutPaymentMethod(
    policy.payments.availableMethods,
    cart.paymentMethod,
  );
  if (!paymentMethod) throw incompleteCheckout("paymentMethod");
  return { ...fields, paymentMethod };
}

function quoteFieldsMatchPolicy(
  quote: QuoteCheckoutFields,
  policy: SalesFlowPolicy,
): boolean {
  if (quote.fulfillmentMethod !== policy.fulfillment.method) return false;
  if (
    quote.pickupInstructionsAr !== policy.fulfillment.pickupInstructionsAr ||
    quote.pickupInstructionsEn !== policy.fulfillment.pickupInstructionsEn
  ) {
    return false;
  }
  if (
    quote.customerNameRequirement !== policy.customer.name ||
    quote.customerPhoneRequirement !== policy.customer.phone
  ) {
    return false;
  }
  if (quote.quantityLimit !== policy.quantity.maxPerSku) return false;
  if (quote.inventoryTracking !== policy.inventory.trackingEnabled) return false;
  if (policy.customer.name === "hidden" && quote.customerName !== null) return false;
  if (policy.customer.phone === "hidden" && quote.customerPhone !== null) return false;
  if (policy.delivery.address === "hidden" && quote.addressText !== null) return false;
  if (policy.delivery.zone === "hidden" && quote.zoneId !== null) return false;
  return true;
}

export function isQuoteCurrent(
  quote: QuoteCheckoutFields,
  policy: SalesFlowPolicy,
): boolean {
  if (!quoteFieldsMatchPolicy(quote, policy)) return false;
  if (!isPaymentMethodAvailable(policy, quote.paymentMethod)) return false;
  if (policy.delivery.mode === "shipping") {
    if (policy.delivery.zoneSelection === "unavailable") return false;
    if (policy.delivery.zoneSelection === "store_default" &&
        quote.zoneId !== policy.delivery.defaultZoneId) {
      return false;
    }
    if (policy.delivery.zone === "required" && !quote.zoneId && !quote.otherAreaSelected) return false;
    if (quote.otherAreaSelected) {
      // The authoritative fee is re-read at confirmation: a changed or removed
      // coverage invalidates the quote.
      if (policy.delivery.otherArea.feeMinor === null ||
          quote.zoneId !== null ||
          quote.shippingFeeMinor !== policy.delivery.otherArea.feeMinor) {
        return false;
      }
    }
  }
  if (isMissingField(quote.customerName, policy.customer.name)) return false;
  if (isMissingField(quote.customerPhone, policy.customer.phone)) return false;
  if (isMissingField(quote.addressText, policy.delivery.address)) return false;
  return true;
}

/**
 * Shared confirmation gate. Every sale rule that affects the buyer decision is
 * compared with the quote snapshot, while labels and presentation stay free to
 * change without invalidating a quote.
 */
export function assertCheckoutCanConfirm(input: {
  cart: CartCheckoutFields;
  quote: QuoteCheckoutFields;
  policy: SalesFlowPolicy;
}): void {
  const { cart, quote, policy } = input;
  if (quote.fulfillmentMethod !== policy.fulfillment.method) {
    throw new AppError("checkout_stale", 409);
  }
  if (!isPaymentMethodAvailable(policy, quote.paymentMethod)) {
    throw paymentUnavailable(policy);
  }
  if (!isQuoteCurrent(quote, policy)) {
    throw new AppError("checkout_stale", 409);
  }
  if (cart.otherAreaSelected !== quote.otherAreaSelected) {
    throw new AppError("checkout_stale", 409);
  }
  if (
    cart.paymentMethod &&
    isPaymentMethodAvailable(policy, cart.paymentMethod) &&
    cart.paymentMethod !== quote.paymentMethod
  ) {
    throw new AppError("checkout_stale", 409);
  }
  const fields = effectiveCheckoutFields(cart, policy);
  if (isMissingField(fields.customerName, policy.customer.name)) {
    throw new AppError("checkout_stale", 409);
  }
  if (isMissingField(fields.customerPhone, policy.customer.phone)) {
    throw new AppError("checkout_stale", 409);
  }
  if (isMissingField(fields.addressText, policy.delivery.address)) {
    throw new AppError("checkout_stale", 409);
  }
  if (
    fields.customerName !== quote.customerName ||
    fields.customerPhone !== quote.customerPhone ||
    fields.addressText !== quote.addressText ||
    fields.zoneId !== quote.zoneId
  ) {
    throw new AppError("checkout_stale", 409);
  }
}
