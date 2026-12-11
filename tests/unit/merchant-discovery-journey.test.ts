import { expect, test } from "vitest";
import { isCompletedOrderSale, rollingFourWeekWindow } from "../../src/modules/merchant-discovery/journey";

test("isCompletedOrderSale distinguishes created, uncollected, cancelled, returned, and completed sales", () => {
  expect(isCompletedOrderSale({
    fulfillmentMethod: "delivery", paymentMethod: "cod", fulfillmentStatus: "collected", paymentStatus: "cod_collected",
  })).toBe(true);
  expect(isCompletedOrderSale({
    fulfillmentMethod: "delivery", paymentMethod: "manual_wallet", fulfillmentStatus: "delivered", paymentStatus: "wallet_verified",
  })).toBe(true);
  expect(isCompletedOrderSale({
    fulfillmentMethod: "delivery", paymentMethod: "manual_wallet", fulfillmentStatus: "collected", paymentStatus: "wallet_verified",
  })).toBe(true);
  expect(isCompletedOrderSale({
    fulfillmentMethod: "pickup", paymentMethod: "manual_wallet", fulfillmentStatus: "collected", paymentStatus: "wallet_verified",
  })).toBe(true);

  const incomplete = [
    { fulfillmentMethod: "delivery", paymentMethod: "cod", fulfillmentStatus: "pending", paymentStatus: "cod_pending" },
    { fulfillmentMethod: "delivery", paymentMethod: "cod", fulfillmentStatus: "delivered", paymentStatus: "cod_pending" },
    { fulfillmentMethod: "delivery", paymentMethod: "cod", fulfillmentStatus: "cancelled", paymentStatus: "cod_cancelled" },
    { fulfillmentMethod: "delivery", paymentMethod: "cod", fulfillmentStatus: "returned", paymentStatus: "cod_cancelled" },
    { fulfillmentMethod: "delivery", paymentMethod: "manual_wallet", fulfillmentStatus: "delivered", paymentStatus: "wallet_awaiting_proof" },
    { fulfillmentMethod: "delivery", paymentMethod: "manual_wallet", fulfillmentStatus: "delivered", paymentStatus: "wallet_under_review" },
    { fulfillmentMethod: "delivery", paymentMethod: "manual_wallet", fulfillmentStatus: "delivered", paymentStatus: "wallet_refund_due" },
    { fulfillmentMethod: "delivery", paymentMethod: "manual_wallet", fulfillmentStatus: "shipped", paymentStatus: "wallet_verified" },
    { fulfillmentMethod: "delivery", paymentMethod: "manual_wallet", fulfillmentStatus: "returned", paymentStatus: "wallet_verified" },
    { fulfillmentMethod: "pickup", paymentMethod: "manual_wallet", fulfillmentStatus: "ready_for_pickup", paymentStatus: "wallet_verified" },
    { fulfillmentMethod: "pickup", paymentMethod: "cod", fulfillmentStatus: "collected", paymentStatus: "cod_collected" },
  ] as const;
  for (const order of incomplete) {
    expect(isCompletedOrderSale(order)).toBe(false);
  }
});

test("rollingFourWeekWindow returns an exact 28-day window ending at now", () => {
  const now = new Date("2025-01-10T12:34:56.789Z");
  const window = rollingFourWeekWindow(now);
  expect(window.startsAt).toBe("2024-12-13T12:34:56.789Z");
  expect(window.endsAt).toBe("2025-01-10T12:34:56.789Z");
  expect(now.getTime() - window.startsAtDate.getTime()).toBe(28 * 24 * 60 * 60 * 1000);
});
