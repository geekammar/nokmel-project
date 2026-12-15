import { expect, test } from "vitest";
import {
  SALES_FLOW_POLICY_VERSION,
  assertCheckoutCanConfirm,
  assertCheckoutCanQuote,
  decideCheckout,
  firstCheckoutPrompt,
  isDeliveryZoneAllowed,
  quantityLimitExceeded,
  resolveSalesFlowPolicy,
  type SalesFlowPolicy,
} from "../../src/modules/checkout";

const ZONE_A = "11111111-1111-4111-8111-111111111111";
const ZONE_B = "22222222-2222-4222-8222-222222222222";

type CartInput = {
  customerName: string | null;
  customerPhone: string | null;
  customerNameSkipped: boolean;
  customerPhoneSkipped: boolean;
  addressText: string | null;
  zoneId: string | null;
  paymentMethod: "cod" | "manual_wallet" | null;
};

function cart(overrides: Partial<CartInput> = {}): CartInput {
  return {
    customerName: "Buyer One",
    customerPhone: "+201000000001",
    customerNameSkipped: false,
    customerPhoneSkipped: false,
    addressText: "12 Nile Street, Cairo",
    zoneId: ZONE_A,
    paymentMethod: null,
    ...overrides,
  };
}

function policy(
  methods: SalesFlowPolicy["payments"]["availableMethods"] = ["cod"],
  defaultZoneId: string | null = null,
  overrides: Parameters<typeof resolveSalesFlowPolicy>[0] extends infer Input
    ? Partial<Omit<Input, "defaultZoneId" | "paymentMethods">>
    : never = {},
): SalesFlowPolicy {
  return resolveSalesFlowPolicy({ defaultZoneId, paymentMethods: methods, ...overrides });
}

function pickupPolicy(overrides: Record<string, unknown> = {}): SalesFlowPolicy {
  return resolveSalesFlowPolicy({
    defaultZoneId: null,
    paymentMethods: ["manual_wallet", "cod"],
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: "الاستلام من الفرع يوميًا من ١٠ إلى ٦.",
    pickupInstructionsEn: "Pick up from the branch daily from 10 to 6.",
    walletReady: true,
    ...overrides,
  });
}

function quote(
  current: SalesFlowPolicy,
  fields: {
    customerName?: string | null;
    customerPhone?: string | null;
    addressText?: string | null;
    zoneId?: string | null;
    paymentMethod?: "cod" | "manual_wallet";
  } = {},
) {
  return {
    customerName: fields.customerName === undefined ? "Buyer One" : fields.customerName,
    customerPhone: fields.customerPhone === undefined ? "+201000000001" : fields.customerPhone,
    customerNameRequirement: current.customer.name,
    customerPhoneRequirement: current.customer.phone,
    addressText: fields.addressText === undefined ? "12 Nile Street, Cairo" : fields.addressText,
    zoneId: fields.zoneId === undefined ? ZONE_A : fields.zoneId,
    fulfillmentMethod: current.fulfillment.method,
    pickupInstructionsAr: current.fulfillment.pickupInstructionsAr,
    pickupInstructionsEn: current.fulfillment.pickupInstructionsEn,
    quantityLimit: current.quantity.maxPerSku,
    inventoryTracking: current.inventory.trackingEnabled,
    paymentMethod: fields.paymentMethod ?? current.payments.availableMethods[0],
  };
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

test("resolves the delivery policy as the default for existing stores", () => {
  const storeDefault = policy(["manual_wallet", "cod", "cod"], ZONE_A);
  expect(storeDefault).toMatchObject({
    version: SALES_FLOW_POLICY_VERSION,
    fulfillment: { method: "delivery", pickupInstructionsAr: "", pickupInstructionsEn: "" },
    delivery: {
      mode: "shipping",
      zoneSelection: "store_default",
      defaultZoneId: ZONE_A,
      address: "required",
      zone: "required",
    },
    customer: { name: "required", phone: "required" },
    quantity: { maxPerSku: 99 },
    inventory: { trackingEnabled: true },
    payments: { availableMethods: ["manual_wallet", "cod"], pickupPaymentReason: null },
  });

  expect(policy([], null)).toMatchObject({
    delivery: { zoneSelection: "buyer_selection", defaultZoneId: null },
    payments: { availableMethods: [] },
  });
});

test("resolves pickup with wallet-only payment, hidden delivery fields and configured customer rules", () => {
  expect(pickupPolicy({
    pickupCustomerNameRequirement: "optional",
    pickupCustomerPhoneRequirement: "hidden",
    quantitySelectionEnabled: false,
  })).toMatchObject({
    fulfillment: { method: "pickup" },
    delivery: {
      mode: "pickup",
      zoneSelection: "none",
      defaultZoneId: null,
      address: "hidden",
      zone: "hidden",
    },
    customer: { name: "optional", phone: "hidden" },
    quantity: { maxPerSku: 1 },
    payments: { availableMethods: ["manual_wallet"], pickupPaymentReason: null },
  });

  expect(pickupPolicy({ walletReady: false })).toMatchObject({
    payments: { availableMethods: [], pickupPaymentReason: "wallet_incomplete" },
  });
  expect(pickupPolicy({ paymentMethods: ["cod"], walletReady: false })).toMatchObject({
    payments: { availableMethods: [], pickupPaymentReason: "wallet_disabled" },
  });
});

test("resolves an independent delivery name rule while keeping the delivery phone, address and zone requirements", () => {
  const optional = policy(["cod"], ZONE_A, {
    deliveryCustomerNameRequirement: "optional",
    pickupCustomerNameRequirement: "hidden",
    pickupCustomerPhoneRequirement: "hidden",
  });
  expect(optional.customer).toEqual({ name: "optional", phone: "required" });
  expect(optional.delivery).toMatchObject({ address: "required", zone: "required" });

  const emptyName = cart({
    customerName: null,
    customerNameSkipped: false,
    paymentMethod: "cod",
  });
  expect(decideCheckout(emptyName, optional, { promptOptional: true })).toMatchObject({
    step: "name",
    missing: { field: "customerName", requirement: "optional" },
  });
  expect(decideCheckout({ ...emptyName, customerNameSkipped: true }, optional, {
    promptOptional: true,
  })).toMatchObject({ step: "review", paymentMethod: "cod" });

  const hidden = policy(["manual_wallet"], null, {
    deliveryCustomerNameRequirement: "hidden",
  });
  expect(hidden.customer).toEqual({ name: "hidden", phone: "required" });
  expect(assertCheckoutCanQuote(emptyName, hidden)).toMatchObject({
    customerName: null,
    customerPhone: "+201000000001",
    addressText: "12 Nile Street, Cairo",
    zoneId: ZONE_A,
    paymentMethod: "manual_wallet",
  });
  expectAppError(() => assertCheckoutCanQuote(cart({ customerPhone: null }), hidden), {
    code: "checkout_incomplete",
    field: "customerPhone",
  });
  expectAppError(() => assertCheckoutCanQuote(cart({ addressText: null }), hidden), {
    code: "checkout_incomplete",
    field: "addressText",
  });
  expectAppError(() => assertCheckoutCanQuote(cart({ zoneId: null }), hidden), {
    code: "checkout_incomplete",
    field: "zoneId",
  });

  expect(pickupPolicy({ deliveryCustomerNameRequirement: "hidden" }).customer.name).toBe(
    "required",
  );
});

test("keeps the address-first delivery checkout step order", () => {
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
  // The delivery address is requested before the customer name and phone.
  expect(decideCheckout(cart({ addressText: null, customerName: null, customerPhone: null }), cod)).toMatchObject({
    step: "address",
    missing: { field: "addressText", step: "address" },
  });
  expect(decideCheckout(cart({ customerName: null, customerPhone: null }), cod)).toMatchObject({
    step: "name",
    missing: { field: "customerName", step: "name" },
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

test("pickup skips address and zone and prompts optional fields until an explicit skip", () => {
  const pickup = pickupPolicy({
    pickupCustomerNameRequirement: "optional",
    pickupCustomerPhoneRequirement: "optional",
  });
  const empty = cart({
    customerName: null,
    customerPhone: null,
    customerNameSkipped: false,
    customerPhoneSkipped: false,
    addressText: null,
    zoneId: null,
  });
  expect(firstCheckoutPrompt(empty, pickup)).toMatchObject({
    field: "customerName",
    requirement: "optional",
  });
  expect(decideCheckout({ ...empty, customerNameSkipped: true }, pickup, { promptOptional: true }))
    .toMatchObject({ step: "phone" });
  expect(decideCheckout({
    ...empty,
    customerNameSkipped: true,
    customerPhoneSkipped: true,
  }, pickup, { promptOptional: true })).toMatchObject({
    step: "review",
    paymentMethod: "manual_wallet",
  });

  const hidden = pickupPolicy({
    pickupCustomerNameRequirement: "hidden",
    pickupCustomerPhoneRequirement: "hidden",
  });
  expect(decideCheckout(empty, hidden, { promptOptional: true })).toMatchObject({
    step: "review",
    paymentMethod: "manual_wallet",
  });
  expect(assertCheckoutCanQuote(empty, hidden)).toMatchObject({
    customerName: null,
    customerPhone: null,
    addressText: null,
    zoneId: null,
    paymentMethod: "manual_wallet",
  });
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
  expectAppError(() => assertCheckoutCanQuote(cart(), pickupPolicy({ walletReady: false })), {
    code: "pickup_payment_unavailable",
  });
});

test("confirms a quote against current policy and the cart snapshot", () => {
  const active = policy(["cod"], ZONE_A);
  const currentQuote = quote(active, { paymentMethod: "cod" });
  expect(() => assertCheckoutCanConfirm({ cart: cart(), quote: currentQuote, policy: active })).not.toThrow();

  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart(),
      quote: { ...currentQuote, zoneId: ZONE_B },
      policy: active,
    }),
    { code: "checkout_stale" },
  );
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart(),
      quote: currentQuote,
      policy: policy([], ZONE_A),
    }),
    { code: "payment_method_unavailable" },
  );
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart({ paymentMethod: "manual_wallet" }),
      quote: currentQuote,
      policy: policy(["cod", "manual_wallet"], ZONE_A),
    }),
    { code: "checkout_stale" },
  );
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart({ addressText: "Another address" }),
      quote: currentQuote,
      policy: active,
    }),
    { code: "checkout_stale" },
  );
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart({ customerName: null }),
      quote: currentQuote,
      policy: active,
    }),
    { code: "checkout_stale" },
  );
});

test("pins inventory tracking in the quote and rejects a mode change at confirmation", () => {
  const tracked = policy(["cod"], ZONE_A);
  const untracked = policy(["cod"], ZONE_A, { inventoryTrackingEnabled: false });
  expect(tracked.inventory.trackingEnabled).toBe(true);
  expect(untracked.inventory.trackingEnabled).toBe(false);

  const trackedQuote = quote(tracked);
  expect(trackedQuote.inventoryTracking).toBe(true);
  expect(() => assertCheckoutCanConfirm({
    cart: cart(),
    quote: trackedQuote,
    policy: tracked,
  })).not.toThrow();
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart(),
      quote: trackedQuote,
      policy: untracked,
    }),
    { code: "checkout_stale" },
  );

  const untrackedQuote = quote(untracked);
  expect(untrackedQuote.inventoryTracking).toBe(false);
  expect(() => assertCheckoutCanConfirm({
    cart: cart(),
    quote: untrackedQuote,
    policy: untracked,
  })).not.toThrow();
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart(),
      quote: untrackedQuote,
      policy: tracked,
    }),
    { code: "checkout_stale" },
  );
});

test("invalidates a delivery quote when the name rule changes", () => {
  const required = policy(["cod"], ZONE_A);
  const hidden = policy(["cod"], ZONE_A, {
    deliveryCustomerNameRequirement: "hidden",
  });
  const requiredQuote = quote(required);
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart(),
      quote: requiredQuote,
      policy: hidden,
    }),
    { code: "checkout_stale" },
  );

  const hiddenQuote = quote(hidden, { customerName: null });
  expect(() => assertCheckoutCanConfirm({
    cart: cart({ customerName: "Stale cart name" }),
    quote: hiddenQuote,
    policy: hidden,
  })).not.toThrow();
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart({ customerName: null }),
      quote: hiddenQuote,
      policy: required,
    }),
    { code: "checkout_stale" },
  );
});

test("invalidates a pickup quote when fulfillment, instructions or field rules change", () => {
  const pickup = pickupPolicy();
  const currentQuote = quote(pickup, {
    addressText: null,
    zoneId: null,
    customerName: null,
    paymentMethod: "manual_wallet",
  });
  const hiddenCart = cart({
    customerName: null,
    customerPhone: null,
    customerNameSkipped: true,
    customerPhoneSkipped: true,
    addressText: null,
    zoneId: null,
    paymentMethod: "manual_wallet",
  });
  expect(() => assertCheckoutCanConfirm({
    cart: hiddenCart,
    quote: { ...currentQuote, customerName: null, customerPhone: null },
    policy: pickupPolicy({
      pickupCustomerNameRequirement: "hidden",
      pickupCustomerPhoneRequirement: "hidden",
    }),
  })).toThrow();
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: hiddenCart,
      quote: currentQuote,
      policy: pickupPolicy({
        pickupInstructionsEn: "A new pickup window.",
      }),
    }),
    { code: "checkout_stale" },
  );
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart({ addressText: null, zoneId: null, paymentMethod: "manual_wallet" }),
      quote: currentQuote,
      policy: pickupPolicy({ quantitySelectionEnabled: false }),
    }),
    { code: "checkout_stale" },
  );
  expectAppError(
    () => assertCheckoutCanConfirm({
      cart: cart({ addressText: null, zoneId: null, paymentMethod: "manual_wallet" }),
      quote: currentQuote,
      policy: policy(["manual_wallet"], ZONE_A),
    }),
    { code: "checkout_stale" },
  );
});

test("rejects hidden values and quantities above the server limit", () => {
  const pickup = pickupPolicy({
    pickupCustomerNameRequirement: "hidden",
    pickupCustomerPhoneRequirement: "hidden",
  });
  expect(assertCheckoutCanQuote(cart({
    addressText: "Old delivery address",
    zoneId: ZONE_A,
    paymentMethod: "manual_wallet",
  }), pickup)).toMatchObject({
    customerName: null,
    customerPhone: null,
    addressText: null,
    zoneId: null,
  });
  expect(quantityLimitExceeded([{ skuId: "sku", quantity: 2 }], pickupPolicy({
    quantitySelectionEnabled: false,
  }))).toEqual({ skuId: "sku", quantity: 2, limit: 1 });
  expect(quantityLimitExceeded([{ skuId: "sku", quantity: 1 }], pickupPolicy({
    quantitySelectionEnabled: false,
  }))).toBeNull();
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
  expect(isDeliveryZoneAllowed(pickupPolicy(), { id: ZONE_A, enabled: true })).toBe(false);
});
