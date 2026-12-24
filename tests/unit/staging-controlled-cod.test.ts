import { describe, expect, test } from "vitest";
import {
  assertControlledItems, assertControlledQuote, type ControlledCodPermit,
} from "@/modules/controlled-cod";

describe("controlled COD commercial proof", () => {
  const p: ControlledCodPermit = {
    id: "test-permit", sku_id: "approved-sku", zone_id: "approved-zone", unit_price_minor: 1000,
    shipping_fee_minor: 200, bound_quote_id: null, notification_target_id: "target", target_generation: 1,
    merchant_bot_id: "bot", merchant_provider_id: "provider",
  };
  const line = { skuId: p.sku_id, quantity: 1, unitPriceMinor: 1000 };
  const q = { fulfillmentMethod: "delivery", paymentMethod: "cod", zoneId: p.zone_id,
    otherAreaSelected: false, inventoryTracking: true, subtotalMinor: 1000, shippingFeeMinor: 200,
    totalMinor: 1200, lines: [line] };
  test("accepts exactly the approved SKU, quantity and total", () => {
    expect(() => assertControlledItems(p, [line])).not.toThrow();
    expect(() => assertControlledQuote(p, q)).not.toThrow();
  });
  test("does not model the store as generally available for checkout", () => {
    for (const lines of [[], [line, line], [{ ...line, skuId: "other" }], [{ ...line, quantity: 2 }], [{ ...line, unitPriceMinor: 999 }]]) {
      expect(() => assertControlledItems(p, lines)).toThrow();
    }
    for (const fields of [{ paymentMethod: "manual_wallet" }, { fulfillmentMethod: "pickup" },
      { zoneId: "other" }, { zoneId: null, otherAreaSelected: true }, { inventoryTracking: false },
      { subtotalMinor: 1100 }, { shippingFeeMinor: 0 }, { totalMinor: 1000 }]) {
      expect(() => assertControlledQuote(p, { ...q, ...fields })).toThrow();
    }
  });
});
