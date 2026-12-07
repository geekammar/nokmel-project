import type { CheckoutCart, CheckoutQuote } from "@/db/schema";
import { AppError } from "../identity";
import {
  resolveCheckoutPaymentMethod,
  type PaymentMethodValue,
} from "../payments";
import type { CheckoutStepValue } from "./validation";

export const SALES_FLOW_POLICY_VERSION = 1 as const;

export type CheckoutRequirement = "required" | "optional" | "hidden";
export type CheckoutField =
  | "customerName"
  | "customerPhone"
  | "addressText"
  | "zoneId";

export type SalesFlowPolicy = {
  version: typeof SALES_FLOW_POLICY_VERSION;
  delivery: {
    mode: "shipping";
    zoneSelection: "store_default" | "buyer_selection";
    defaultZoneId: string | null;
    address: CheckoutRequirement;
    zone: CheckoutRequirement;
  };
  customer: {
    name: CheckoutRequirement;
    phone: CheckoutRequirement;
  };
  payments: {
    availableMethods: readonly PaymentMethodValue[];
  };
};

type CartCheckoutFields = Pick<
  CheckoutCart,
  "customerName" | "customerPhone" | "addressText" | "zoneId" | "paymentMethod"
>;

type QuoteCheckoutFields = Pick<
  CheckoutQuote,
  "customerName" | "customerPhone" | "addressText" | "zoneId" | "paymentMethod"
>;

export type MissingCheckoutField = {
  field: CheckoutField;
  step: CheckoutStepValue;
};

export type CheckoutDecision = {
  version: typeof SALES_FLOW_POLICY_VERSION;
  step: CheckoutStepValue;
  missing: MissingCheckoutField | null;
  paymentMethod: PaymentMethodValue | null;
};

/**
 * Resolves the sales policy that the current checkout journey actually uses:
 * shipping only, buyer details in the established order, and the payment
 * methods the store currently exposes. The zone default is read from the
 * store setting, not duplicated here.
 */
export function resolveSalesFlowPolicy(input: {
  defaultZoneId: string | null;
  paymentMethods: readonly PaymentMethodValue[];
}): SalesFlowPolicy {
  return {
    version: SALES_FLOW_POLICY_VERSION,
    delivery: {
      mode: "shipping",
      zoneSelection: input.defaultZoneId ? "store_default" : "buyer_selection",
      defaultZoneId: input.defaultZoneId,
      address: "required",
      zone: "required",
    },
    customer: {
      name: "required",
      phone: "required",
    },
    payments: {
      availableMethods: [...new Set(input.paymentMethods)],
    },
  };
}

function isMissing(
  value: string | null,
  requirement: CheckoutRequirement,
): boolean {
  return requirement === "required" && !value;
}

export function firstMissingCheckoutField(
  cart: CartCheckoutFields,
  policy: SalesFlowPolicy,
  options: { shippingZoneFirst?: boolean } = {},
): MissingCheckoutField | null {
  const zoneRequired = policy.delivery.zone === "required";
  if (options.shippingZoneFirst && zoneRequired && !cart.zoneId) {
    return { field: "zoneId", step: "zone" };
  }
  if (isMissing(cart.customerName, policy.customer.name)) {
    return { field: "customerName", step: "name" };
  }
  if (isMissing(cart.customerPhone, policy.customer.phone)) {
    return { field: "customerPhone", step: "phone" };
  }
  if (isMissing(cart.addressText, policy.delivery.address)) {
    return { field: "addressText", step: "address" };
  }
  if (zoneRequired && !cart.zoneId) {
    return { field: "zoneId", step: "zone" };
  }
  return null;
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
  options: { shippingZoneFirst?: boolean } = {},
): CheckoutDecision {
  if (policy.payments.availableMethods.length === 0) {
    return {
      version: policy.version,
      step: "payment",
      missing: null,
      paymentMethod: null,
    };
  }
  const missing = firstMissingCheckoutField(cart, policy, options);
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
  zone: { id: string; enabled: boolean } | null,
): boolean {
  if (!zone || !zone.enabled) return false;
  return (
    policy.delivery.zoneSelection === "buyer_selection" ||
    zone.id === policy.delivery.defaultZoneId
  );
}

function incompleteCheckout(
  field: CheckoutField | "paymentMethod",
): AppError {
  return new AppError("checkout_incomplete", 409, { field });
}

/**
 * Shared quote-time gate. It preserves the established field order and error
 * codes while keeping the step decision in one policy.
 */
export function assertCheckoutCanQuote(
  cart: CartCheckoutFields,
  policy: SalesFlowPolicy,
) {
  const { customerName, customerPhone, addressText, zoneId } = cart;
  if (!customerName) throw incompleteCheckout("customerName");
  if (!customerPhone) throw incompleteCheckout("customerPhone");
  if (!addressText) throw incompleteCheckout("addressText");
  if (
    policy.delivery.mode === "shipping" &&
    policy.delivery.zoneSelection === "store_default" &&
    cart.zoneId !== policy.delivery.defaultZoneId
  ) {
    throw new AppError("zone_unavailable", 409);
  }
  if (!zoneId) throw incompleteCheckout("zoneId");
  if (policy.payments.availableMethods.length === 0) {
    throw new AppError("payment_method_unavailable", 409);
  }
  const paymentMethod = resolveCheckoutPaymentMethod(
    policy.payments.availableMethods,
    cart.paymentMethod,
  );
  if (!paymentMethod) throw incompleteCheckout("paymentMethod");
  return { customerName, customerPhone, addressText, zoneId, paymentMethod };
}

/**
 * Shared confirmation gate. It validates the quote against current store
 * policy and the cart snapshot, preserving payment and stale-trip errors.
 */
export function assertCheckoutCanConfirm(input: {
  cart: CartCheckoutFields;
  quote: QuoteCheckoutFields;
  policy: SalesFlowPolicy;
}): void {
  const { cart, quote, policy } = input;
  if (
    policy.delivery.mode === "shipping" &&
    policy.delivery.zoneSelection === "store_default" &&
    quote.zoneId !== policy.delivery.defaultZoneId
  ) {
    throw new AppError("checkout_stale", 409);
  }
  if (!isPaymentMethodAvailable(policy, quote.paymentMethod)) {
    throw new AppError("payment_method_unavailable", 409);
  }
  if (
    cart.paymentMethod &&
    isPaymentMethodAvailable(policy, cart.paymentMethod) &&
    cart.paymentMethod !== quote.paymentMethod
  ) {
    throw new AppError("checkout_stale", 409);
  }
  const decision = decideCheckout(
    { ...cart, paymentMethod: quote.paymentMethod },
    policy,
  );
  if (decision.missing) throw new AppError("checkout_stale", 409);
  if (
    cart.customerName !== quote.customerName ||
    cart.customerPhone !== quote.customerPhone ||
    cart.addressText !== quote.addressText ||
    cart.zoneId !== quote.zoneId
  ) {
    throw new AppError("checkout_stale", 409);
  }
}
