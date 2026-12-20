import { expect, test } from "vitest";
import { classifyShippingPricing } from "../../src/modules/stores/shipping-pricing";

test("unresolved, mismatched or disabled references cannot be advertised as a rate", () => {
  const zone = { id: "known", flatRate: true, feeMinor: 0, enabled: true };
  expect(classifyShippingPricing("missing", null)).toBeNull();
  expect(classifyShippingPricing("different", zone)).toBeNull();
  expect(classifyShippingPricing("known", { ...zone, enabled: false })).toBeNull();
  expect(classifyShippingPricing(null, null)).toBe("area");
});

test.each([0, 200])("single group versus flat rate at fee %i", feeMinor => {
  const zone = { id: "known", enabled: true, feeMinor, flatRate: false };
  expect(classifyShippingPricing("known", zone)).toBe("area");
  expect(classifyShippingPricing("known", { ...zone, flatRate: true })).toBe(feeMinor === 0 ? "free" : "fixed");
});
