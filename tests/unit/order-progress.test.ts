import { describe, expect, it } from "vitest";
import { renderOrderProgress } from "../../src/modules/channels/order-progress";

describe("buyer order progress", () => {
  it("distinguishes the current stage from completed and upcoming stages", () => {
    expect(renderOrderProgress({
      fulfillmentStatus: "preparing",
      shippedAt: null,
      deliveredAt: null,
    }, "en")).toEqual([
      "✓ Order received",
      "✓ Order accepted",
      "● Preparing",
      "○ Shipping",
      "○ Delivery",
    ]);
  });

  it("limits exception timelines to recorded milestones", () => {
    expect(renderOrderProgress({
      fulfillmentStatus: "delivery_failed",
      shippedAt: new Date("2026-11-30T10:00:00Z"),
      deliveredAt: null,
    }, "ar")).toEqual(["✓ تم استلام الطلب", "✓ الشحن"]);
  });

  it("uses pickup milestones for pickup orders", () => {
    expect(renderOrderProgress({
      fulfillmentStatus: "ready_for_pickup",
      shippedAt: null,
      deliveredAt: null,
      fulfillmentMethod: "pickup",
    }, "en")).toEqual([
      "✓ Order received",
      "✓ Order accepted",
      "✓ Preparing",
      "● Ready for pickup",
      "○ Collected",
    ]);
    expect(renderOrderProgress({
      fulfillmentStatus: "collected",
      shippedAt: null,
      deliveredAt: null,
      fulfillmentMethod: "pickup",
    }, "ar")).toEqual([
      "✓ تم استلام الطلب",
      "✓ تم قبول الطلب",
      "✓ التجهيز",
      "✓ جاهز للاستلام",
      "✓ تم الاستلام",
    ]);
  });
});
