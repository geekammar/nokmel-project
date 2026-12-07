import { expect, test } from "vitest";
import {
  SALES_FLOW_POLICY_VERSION,
  assertCheckoutCanConfirm,
  assertCheckoutCanQuote,
  decideCheckout,
  isDeliveryZoneAllowed,
  resolveSalesFlowPolicy,
  type SalesFlowPolicy,
} from "../../src/modules/checkout";

const ZONE_A = "11111111-1111-4111-8111-111111111111";
const ZONE_B = "22222222-2222-4222-8222-222222222222";

type CartInput = {
  customerName: string | null;
  customerPhone: string | null;
  addressText: string | null;
  zoneId: string | null;
  paymentMethod: "cod" | "manual_wallet" | null;
};

function cart(overrides: Partial<CartInput> = {}): CartInput {
  return {
    customerName: "Buyer One",
    customerPhone: "+201000000001",
    addressText: "12 Nile Street, Cairo",
    zoneId: ZONE_A,
    paymentMethod: null,
    ...overrides,
  };
}

function policy(
  methods: SalesFlowPolicy["payments"]["availableMethods"] = ["cod"],
  defaultZoneId: string | null = null,
): SalesFlowPolicy {
  return resolveSalesFlowPolicy({ defaultZoneId, paymentMethods: methods });
}

function expectAppError(
  action: () => unknown,
  expected: { code: string; field?: string },
) {
  try {
    action();
  } catch (error) {
    expect(error).toMatchObject(expected);
    return;
  }
  throw new Error("Expected the sales policy to reject the checkout.");
}

test("resolves the current shipping-only policy from store and payment sources", () => {
  const storeDefault = policy(["manual_wallet", "cod", "cod"], ZONE_A);
  expect(storeDefault).toMatchObject({
    version: SALES_FLOW_POLICY_VERSION,
    delivery: {
      mode: "shipping",
      zoneSelection: "store_default",
      defaultZoneId: ZONE_A,
      address: "required",
      zone: "required",
    },
    customer: { name: "required", phone: "required" },
    payments: { availableMethods: ["manual_wallet", "cod"] },
  });

  expect(policy([], null)).toMatchObject({
    delivery: { zoneSelection: "buyer_selection", defaultZoneId: null },
    payments: { availableMethods: [] },
  });
});

test("keeps the established checkout step order and payment resolution", () => {
  const cod = policy();
  expect(decideCheckout(cart({ customerName: null }), cod)).toMatchObject({
    step: "name",
    missing: { field: "customerName", step: "name" },
  });
  expect(decideCheckout(cart({ customerPhone: null }), cod)).toMatchObject({
    step: "phone",
    missing: { field: "customerPhone", step: "phone" },
  });
  expect(decideCheckout(cart({ addressText: null }), cod)).toMatchObject({
    step: "address",
    missing: { field: "addressText", step: "address" },
  });
  expect(decideCheckout(cart({ zoneId: null }), cod)).toMatchObject({
    step: "zone",
    missing: { field: "zoneId", step: "zone" },
  });
  expect(decideCheckout(cart({ zoneId: null }), cod, { shippingZoneFirst: true })).toMatchObject({
    step: "zone",
    missing: { field: "zoneId", step: "zone" },
  });
  expect(decideCheckout(cart({ customerName: null, zoneId: null }), cod, { shippingZoneFirst: true })).toMatchObject({
    step: "zone",
  });
  expect(decideCheckout(cart(), cod)).toMatchObject({
    step: "review",
    paymentMethod: "cod",
    missing: null,
  });

  const both = policy(["cod", "manual_wallet"]);
  expect(decideCheckout(cart(), both)).toMatchObject({
    step: "payment",
    paymentMethod: null,
  });
  expect(decideCheckout(cart({ paymentMethod: "manual_wallet" }), both)).toMatchObject({
    step: "review",
    paymentMethod: "manual_wallet",
  });
  expect(decideCheckout(cart({ customerName: null }), both)).toMatchObject({ step: "name" });
  expect(decideCheckout(cart({ customerName: null }), policy([]))).toMatchObject({ step: "payment" });
});

test("shares field, zone and payment validation between quote offers and server pricing", () => {
  const noDefault = policy(["cod", "manual_wallet"]);
  expectAppError(() => assertCheckoutCanQuote(cart({ customerName: null }), noDefault), {
    code: "checkout_incomplete",
    field: "customerName",
  });
  expectAppError(() => assertCheckoutCanQuote(cart({ customerPhone: null }), noDefault), {
    code: "checkout_incomplete",
    field: "customerPhone",
  });
  expectAppError(() => assertCheckoutCanQuote(cart({ addressText: null }), noDefault), {
    code: "checkout_incomplete",
    field: "addressText",
  });
  expectAppError(() => assertCheckoutCanQuote(cart({ zoneId: null }), noDefault), {
    code: "checkout_incomplete",
    field: "zoneId",
  });
  expectAppError(() => assertCheckoutCanQuote(cart(), noDefault), {
    code: "checkout_incomplete",
    field: "paymentMethod",
  });
  const completedCart = cart({ paymentMethod: "cod" });
  expect(assertCheckoutCanQuote(completedCart, noDefault)).toEqual({
    customerName: completedCart.customerName,
    customerPhone: completedCart.customerPhone,
    addressText: completedCart.addressText,
    zoneId: completedCart.zoneId,
    paymentMethod: "cod",
  });

  const defaulted = policy(["cod"], ZONE_A);
  expectAppError(() => assertCheckoutCanQuote(cart({ zoneId: ZONE_B }), defaulted), {
    code: "zone_unavailable",
  });
  expectAppError(() => assertCheckoutCanQuote(cart({ zoneId: null }), defaulted), {
    code: "zone_unavailable",
  });
  expect(assertCheckoutCanQuote(cart(), defaulted).paymentMethod).toBe("cod");

  expectAppError(() => assertCheckoutCanQuote(cart(), policy([])), {
    code: "payment_method_unavailable",
  });
  expect(assertCheckoutCanQuote(cart(), policy(["manual_wallet"])).paymentMethod).toBe("manual_wallet");
});

test("confirms a quote against current policy and the cart snapshot", () => {
  const active = policy(["cod"], ZONE_A);
  const quote = {
    customerName: "Buyer One",
    customerPhone: "+201000000001",
    addressText: "12 Nile Street, Cairo",
    zoneId: ZONE_A,
    paymentMethod: "cod" as const,
  };
  expect(() => assertCheckoutCanConfirm({ cart: cart(), quote, policy: active })).not.toThrow();

  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart(),
      quote: { ...quote, zoneId: ZONE_B },
      policy: active,
    }),
    { code: "checkout_stale" },
  );
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart(),
      quote,
      policy: policy([], ZONE_A),
    }),
    { code: "payment_method_unavailable" },
  );
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart({ paymentMethod: "manual_wallet" }),
      quote,
      policy: policy(["cod", "manual_wallet"], ZONE_A),
    }),
    { code: "checkout_stale" },
  );
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart({ addressText: "Another address" }),
      quote,
      policy: active,
    }),
    { code: "checkout_stale" },
  );
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart({ customerName: null }),
      quote,
      policy: active,
    }),
    { code: "checkout_stale" },
  );
});

test("accepts only enabled zones from the active delivery selection", () => {
  const buyerChooses = policy(["cod"], null);
  expect(isDeliveryZoneAllowed(buyerChooses, { id: ZONE_A, enabled: true })).toBe(true);
  expect(isDeliveryZoneAllowed(buyerChooses, { id: ZONE_A, enabled: false })).toBe(false);
  expect(isDeliveryZoneAllowed(buyerChooses, null)).toBe(false);

  const storeDefault = policy(["cod"], ZONE_A);
  expect(isDeliveryZoneAllowed(storeDefault, { id: ZONE_A, enabled: true })).toBe(true);
  expect(isDeliveryZoneAllowed(storeDefault, { id: ZONE_B, enabled: true })).toBe(false);
  expect(isDeliveryZoneAllowed(storeDefault, { id: ZONE_A, enabled: false })).toBe(false);
});
