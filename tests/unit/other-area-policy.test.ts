import { expect, test } from "vitest";
import {
  assertCheckoutCanConfirm,
  assertCheckoutCanQuote,
  firstMissingCheckoutField,
  isQuoteCurrent,
  resolveSalesFlowPolicy,
  type SalesFlowPolicy,
} from "../../src/modules/checkout";

const ZONE_A = "11111111-1111-4111-8111-111111111111";

type CartInput = {
  customerName: string | null;
  customerPhone: string | null;
  customerNameSkipped: boolean;
  customerPhoneSkipped: boolean;
  addressText: string | null;
  zoneId: string | null;
  otherAreaSelected: boolean;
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
    otherAreaSelected: false,
    paymentMethod: null,
    ...overrides,
  };
}

function policy(
  feeMinor: number | null,
  overrides: Partial<Parameters<typeof resolveSalesFlowPolicy>[0]> = {},
): SalesFlowPolicy {
  return resolveSalesFlowPolicy({
    defaultZoneId: null,
    paymentMethods: ["cod"],
    otherAreaShippingFeeMinor: feeMinor,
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
    otherAreaSelected?: boolean;
    shippingFeeMinor?: number;
    paymentMethod?: "cod" | "manual_wallet";
  } = {},
) {
  return {
    customerName: fields.customerName === undefined ? "Buyer One" : fields.customerName,
    customerPhone: fields.customerPhone === undefined ? "+201000000001" : fields.customerPhone,
    customerNameRequirement: current.customer.name,
    customerPhoneRequirement: current.customer.phone,
    addressText: fields.addressText === undefined ? "12 Nile Street, Cairo" : fields.addressText,
    zoneId: fields.zoneId === undefined ? null : fields.zoneId,
    otherAreaSelected: fields.otherAreaSelected ?? false,
    shippingFeeMinor: fields.shippingFeeMinor ?? 0,
    fulfillmentMethod: current.fulfillment.method,
    pickupInstructionsAr: current.fulfillment.pickupInstructionsAr,
    pickupInstructionsEn: current.fulfillment.pickupInstructionsEn,
    quantityLimit: current.quantity.maxPerSku,
    inventoryTracking: current.inventory.trackingEnabled,
    paymentMethod: fields.paymentMethod ?? current.payments.availableMethods[0],
  };
}

function expectAppError(action: () => unknown, expected: { code: string; field?: string }) {
  try {
    action();
  } catch (error) {
    expect(error).toMatchObject(expected);
    return;
  }
  throw new Error("Expected the sales policy to reject the checkout.");
}

test("B-policy: Other-area selection satisfies the zone requirement for shipping", () => {
  const current = policy(4_000);
  const empty = { customerName: null, customerPhone: null, addressText: null };
  const withOther = cart({ zoneId: null, otherAreaSelected: true, ...empty });
  // Address-first: after the area choice the delivery address is next.
  expect(firstMissingCheckoutField(withOther, current, { shippingZoneFirst: true })).toMatchObject({
    field: "addressText",
  });
  expect(firstMissingCheckoutField(cart({ zoneId: null, ...empty }), current, { shippingZoneFirst: true })).toMatchObject({
    field: "zoneId",
  });
});

test("R01-policy: a removed fee makes the stale Other-area selection require the zone chooser again", () => {
  const withFee = policy(4_000);
  const noFee = policy(null);
  const empty = { customerName: null, customerPhone: null, addressText: null };
  const selected = cart({ zoneId: null, otherAreaSelected: true, ...empty });
  // With the fee the selection satisfies the zone requirement and the
  // address-first flow moves to the delivery address.
  expect(firstMissingCheckoutField(selected, withFee, { shippingZoneFirst: true })).toMatchObject({
    field: "addressText",
  });
  // Without the fee the zone requirement is exposed again instead of hiding
  // behind an unpayable selection.
  expect(firstMissingCheckoutField(selected, noFee, { shippingZoneFirst: true })).toMatchObject({
    field: "zoneId",
  });
  // The hard quote gate keeps rejecting the missing fee independently.
  expectAppError(
    () => assertCheckoutCanQuote(cart({ zoneId: null, otherAreaSelected: true }), noFee),
    { code: "other_area_fee_missing" },
  );
});

test("B-policy: an authoritative configured fee quotes, and zero is explicit free shipping", () => {
  const current = policy(4_000);
  const fields = assertCheckoutCanQuote(cart({ zoneId: null, otherAreaSelected: true }), current);
  expect(fields.zoneId).toBeNull();

  const free = policy(0);
  expect(() => assertCheckoutCanQuote(cart({ zoneId: null, otherAreaSelected: true }), free)).not.toThrow();
});

test("B-policy: a missing fee can never produce a payable quote", () => {
  const current = policy(null);
  expectAppError(
    () => assertCheckoutCanQuote(cart({ zoneId: null, otherAreaSelected: true }), current),
    { code: "other_area_fee_missing" },
  );
});

test("B-policy: other-area is invalid for pickup and for store-default zones", () => {
  const pickup = resolveSalesFlowPolicy({
    defaultZoneId: null,
    paymentMethods: ["manual_wallet"],
    fulfillmentMethod: "pickup",
    walletReady: true,
    otherAreaShippingFeeMinor: 4_000,
  });
  expectAppError(
    () => assertCheckoutCanQuote(cart({ zoneId: null, otherAreaSelected: true }), pickup),
    { code: "checkout_field_unavailable" },
  );

  const storeDefault = resolveSalesFlowPolicy({
    defaultZoneId: ZONE_A,
    paymentMethods: ["cod"],
    otherAreaShippingFeeMinor: 4_000,
  });
  expectAppError(
    () => assertCheckoutCanQuote(cart({ zoneId: null, otherAreaSelected: true }), storeDefault),
    { code: "checkout_field_unavailable" },
  );
});

test("B-policy: other-area and a real zone are mutually exclusive", () => {
  const current = policy(4_000);
  expectAppError(
    () => assertCheckoutCanQuote(cart({ zoneId: ZONE_A, otherAreaSelected: true }), current),
    { code: "checkout_field_unavailable" },
  );
});

test("B-policy: other-area quotes stay current only while the authoritative fee matches", () => {
  const current = policy(4_000);
  const other = quote(current, { zoneId: null, otherAreaSelected: true, shippingFeeMinor: 4_000 });
  expect(isQuoteCurrent(other, current)).toBe(true);

  // Changed rate invalidates the quote.
  expect(isQuoteCurrent(other, policy(4_500))).toBe(false);
  // Removed coverage invalidates the quote.
  expect(isQuoteCurrent(other, policy(null))).toBe(false);
  // A zone ID on an other-area quote is invalid.
  expect(isQuoteCurrent(quote(current, {
    zoneId: ZONE_A, otherAreaSelected: true, shippingFeeMinor: 4_000,
  }), current)).toBe(false);
  // A regular zone quote is unaffected.
  const zoned = quote(current, { zoneId: ZONE_A, otherAreaSelected: false, shippingFeeMinor: 0 });
  expect(isQuoteCurrent(zoned, policy(2_000))).toBe(true);
});

test("B-policy: confirmation fences the other-area selection and its fee", () => {
  const current = policy(4_000);
  const other = quote(current, { zoneId: null, otherAreaSelected: true, shippingFeeMinor: 4_000 });
  expect(() => assertCheckoutCanConfirm({
    cart: cart({ zoneId: null, otherAreaSelected: true }),
    quote: other,
    policy: current,
  })).not.toThrow();

  expectAppError(() => assertCheckoutCanConfirm({
    cart: cart({ zoneId: null, otherAreaSelected: false }),
    quote: other,
    policy: current,
  }), { code: "checkout_stale" });

  expectAppError(() => assertCheckoutCanConfirm({
    cart: cart({ zoneId: null, otherAreaSelected: true }),
    quote: other,
    policy: policy(4_500),
  }), { code: "checkout_stale" });
});

test("B-policy: pickup quotes and carts are unaffected by the other-area setting", () => {
  const pickup = resolveSalesFlowPolicy({
    defaultZoneId: null,
    paymentMethods: ["manual_wallet"],
    fulfillmentMethod: "pickup",
    walletReady: true,
    otherAreaShippingFeeMinor: 4_000,
  });
  expect(pickup.delivery.otherArea).toEqual({ feeMinor: null });
  const pickupQuote = quote(pickup, { zoneId: null, addressText: null, shippingFeeMinor: 0 });
  expect(isQuoteCurrent(pickupQuote, pickup)).toBe(true);
});
