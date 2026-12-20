import { afterEach, expect, test, vi } from "vitest";
import { isStagingOptionalDeliveryAreaEnabled } from "../../src/shared/staging-delivery";
import {
  assertCheckoutCanQuote,
  isDeliveryZoneAllowed,
  resolveSalesFlowPolicy,
} from "../../src/modules/checkout/sales-policy";

afterEach(() => vi.unstubAllEnvs());

test.each([
  [undefined, "true", "true", false],
  ["production", "true", "true", false],
  ["staging", "false", "true", false],
  ["staging", "true", undefined, false],
  ["staging", "true", "TRUE", false],
  ["staging", "true", "true", true],
])("staging delivery gate: %s / %s / %s → %s", (deployment, basicGate, feature, allowed) => {
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", deployment);
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", basicGate);
  vi.stubEnv("NOKMEL_STAGING_OPTIONAL_DELIVERY_AREA", feature);
  expect(isStagingOptionalDeliveryAreaEnabled()).toBe(allowed);
});

test("only staged flat delivery forces a zone; suggestions never make a flat area selectable", () => {
  const regular = { id: "regular", flatRate: false, enabled: true };
  const other = { id: "other", flatRate: false, enabled: true };
  const synthetic = { id: "synthetic", flatRate: true, enabled: true };
  const pay = ["cod"] as const;
  const resolve = (stagingDeliveryPricing: "area" | "fixed" | "free" | null | undefined,
    defaultZoneId: string | null) => resolveSalesFlowPolicy({
    defaultZoneId, paymentMethods: pay, stagingDeliveryPricing,
  });
  const area = resolve("area", regular.id);
  expect(area.delivery).toMatchObject({
    zoneSelection: "buyer_selection", defaultZoneId: null, suggestedZoneId: regular.id,
  });
  expect(isDeliveryZoneAllowed(area, regular)).toBe(true);
  expect(isDeliveryZoneAllowed(area, other)).toBe(true);
  expect(isDeliveryZoneAllowed(area, synthetic)).toBe(false);
  expect(isDeliveryZoneAllowed(area, { ...regular, enabled: false })).toBe(false);
  expect(resolve("area", null).delivery.suggestedZoneId).toBeNull();
  for (const pricing of ["free", "fixed"] as const) {
    const flat = resolve(pricing, synthetic.id);
    expect(isDeliveryZoneAllowed(flat, synthetic)).toBe(true);
    expect(isDeliveryZoneAllowed(flat, regular)).toBe(false);
  }
  const invalid = resolve(null, regular.id);
  expect(isDeliveryZoneAllowed(invalid, other)).toBe(false);
  expect(() => assertCheckoutCanQuote({
    zoneId: other.id, addressText: "12 QA avenue", customerName: "QA buyer",
    customerPhone: "+201000000007", paymentMethod: "cod",
  }, invalid)).toThrow("zone_unavailable");
  const legacy = resolve(undefined, regular.id);
  expect(legacy.delivery.suggestedZoneId).toBeNull();
  expect(isDeliveryZoneAllowed(legacy, regular)).toBe(true);
  expect(isDeliveryZoneAllowed(legacy, other)).toBe(false);
  const pickup = resolveSalesFlowPolicy({
    defaultZoneId: regular.id, paymentMethods: ["cod", "manual_wallet"],
    stagingDeliveryPricing: "area", fulfillmentMethod: "pickup",
  });
  expect(pickup.delivery).toMatchObject({
    zoneSelection: "none", defaultZoneId: null, suggestedZoneId: null, address: "hidden",
  });
});
