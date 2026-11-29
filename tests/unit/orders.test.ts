import { expect, test } from "vitest";
import {
  assertCarrier,
  assertOperationSource,
  assertOrderNote,
  assertOrderReason,
  assertOrderRevision,
  assertTrackingNumber,
  availableOrderCommands,
  decodeMerchantOrderCursor,
  encodeMerchantOrderCursor,
  nextOrderAction,
  orderCommandTransitions,
  parseMerchantOrderLimit,
  parseNeedsAttentionLimit,
} from "../../src/modules/orders";

test("validates typed merchant order command fields and bounded limits", () => {
  expect(assertOrderRevision(0)).toBe(0);
  expect(assertOrderRevision("3")).toBe(3);
  expect(() => assertOrderRevision(-1)).toThrow();
  expect(() => assertOrderRevision(1.5)).toThrow();
  expect(assertCarrier(undefined)).toBeNull();
  expect(assertCarrier("  ")).toBeNull();
  expect(assertCarrier("  Aramex  ")).toBe("Aramex");
  expect(() => assertCarrier("x".repeat(81))).toThrow();
  expect(assertTrackingNumber("")).toBeNull();
  expect(assertTrackingNumber(" TRACK-1 ")).toBe("TRACK-1");
  expect(() => assertTrackingNumber("x".repeat(121))).toThrow();
  expect(assertOrderReason("  Buyer asked  to cancel ")).toBe("Buyer asked to cancel");
  expect(() => assertOrderReason("no")).toThrow();
  expect(() => assertOrderReason("bad\u0000reason")).toThrow();
  expect(assertOrderNote(undefined)).toBeNull();
  expect(assertOrderNote(" Returned\nparcel ")).toBe("Returned\nparcel");
  expect(parseMerchantOrderLimit(0)).toBe(20);
  expect(parseMerchantOrderLimit(2)).toBe(2);
  expect(parseMerchantOrderLimit(500)).toBe(50);
  expect(parseNeedsAttentionLimit(0)).toBe(10);
  expect(parseNeedsAttentionLimit(50)).toBe(20);
  expect(assertOperationSource("merchant_dashboard")).toBe("merchant_dashboard");
  expect(assertOperationSource("merchant_tool")).toBe("merchant_tool");
  expect(() => assertOperationSource("telegram")).toThrow();
});

test("round-trips bounded merchant order cursors", () => {
  const cursor = {
    createdAt: new Date("2026-11-29T10:00:00.000Z"),
    id: "11111111-1111-4111-8111-111111111111",
  };
  expect(decodeMerchantOrderCursor(encodeMerchantOrderCursor(cursor))).toEqual(cursor);
  expect(decodeMerchantOrderCursor(undefined)).toBeUndefined();
  expect(() => decodeMerchantOrderCursor("not-a-cursor")).toThrow();
  expect(() => decodeMerchantOrderCursor("x".repeat(257))).toThrow();
});

test("central next actions and command availability match the fulfillment lifecycle", () => {
  expect(nextOrderAction("pending")).toEqual({
    action: "accept",
    reason: "awaiting_acceptance",
    needsAttention: true,
  });
  expect(nextOrderAction("accepted")).toMatchObject({ action: "prepare", needsAttention: false });
  expect(nextOrderAction("preparing")).toMatchObject({ action: "ship", needsAttention: false });
  expect(nextOrderAction("shipped")).toMatchObject({ action: "deliver", needsAttention: false });
  expect(nextOrderAction("delivery_failed")).toMatchObject({
    action: "retry_delivery",
    needsAttention: true,
  });
  expect(nextOrderAction("delivered")).toMatchObject({ action: "collect", needsAttention: true });
  expect(nextOrderAction("collected")).toMatchObject({ action: null, reason: "completed" });
  expect(nextOrderAction("cancelled")).toMatchObject({ action: null, reason: "cancelled" });
  expect(nextOrderAction("returned")).toMatchObject({ action: null, reason: "returned" });

  expect(availableOrderCommands("pending").sort()).toEqual(
    ["accept", "cancel", "correct_address"].sort(),
  );
  expect(availableOrderCommands("preparing").sort()).toEqual(
    ["cancel", "correct_address", "ship"].sort(),
  );
  expect(availableOrderCommands("shipped").sort()).toEqual(
    ["deliver", "fail_delivery", "return_stock"].sort(),
  );
  expect(availableOrderCommands("delivery_failed").sort()).toEqual(
    ["cod_follow_up", "return_stock", "ship"].sort(),
  );
  expect(availableOrderCommands("delivered").sort()).toEqual(
    ["cod_follow_up", "collect", "return_stock"].sort(),
  );
  expect(availableOrderCommands("collected")).toEqual([]);
  expect(availableOrderCommands("cancelled")).toEqual([]);
  expect(availableOrderCommands("returned")).toEqual([]);
  expect(orderCommandTransitions.cancel.from).toEqual(["pending", "accepted", "preparing"]);
  expect(orderCommandTransitions.return_stock.to).toBe("returned");
});
