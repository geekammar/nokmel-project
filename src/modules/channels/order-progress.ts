import type { BuyerOrder } from "../checkout";

const deliveryMilestones = [
  ["تم استلام الطلب", "Order received"],
  ["تم قبول الطلب", "Order accepted"],
  ["التجهيز", "Preparing"],
  ["الشحن", "Shipping"],
  ["التسليم", "Delivery"],
] as const;

const pickupMilestones = [
  ["تم استلام الطلب", "Order received"],
  ["تم قبول الطلب", "Order accepted"],
  ["التجهيز", "Preparing"],
  ["جاهز للاستلام", "Ready for pickup"],
  ["تم الاستلام", "Collected"],
] as const;

const deliveryActiveMilestone = {
  pending: 0,
  accepted: 1,
  preparing: 2,
  ready_for_pickup: null,
  shipped: 3,
  delivered: 4,
  collected: 4,
  delivery_failed: null,
  cancelled: null,
  returned: null,
} satisfies Record<BuyerOrder["fulfillmentStatus"], number | null>;

const pickupActiveMilestone = {
  pending: 0,
  accepted: 1,
  preparing: 2,
  ready_for_pickup: 3,
  shipped: null,
  delivered: null,
  collected: 4,
  delivery_failed: null,
  cancelled: null,
  returned: null,
} satisfies Record<BuyerOrder["fulfillmentStatus"], number | null>;

export function renderOrderProgress(
  order: Pick<BuyerOrder, "fulfillmentStatus" | "shippedAt" | "deliveredAt"> & {
    fulfillmentMethod?: BuyerOrder["fulfillmentMethod"];
  },
  locale: "ar" | "en",
): string[] {
  const language = locale === "ar" ? 0 : 1;
  const pickup = order.fulfillmentMethod === "pickup";
  const milestones = pickup ? pickupMilestones : deliveryMilestones;
  const current = (pickup ? pickupActiveMilestone : deliveryActiveMilestone)[order.fulfillmentStatus];
  if (current === null) {
    return [
      `✓ ${milestones[0][language]}`,
      ...(order.shippedAt ? [`✓ ${milestones[3][language]}`] : []),
      ...(order.deliveredAt ? [`✓ ${milestones[4][language]}`] : []),
    ];
  }
  return milestones.map(([ar, en], index) => {
    const symbol = index === 0 || index < current || (current === 4 && index === 4)
      ? "✓"
      : index === current ? "●" : "○";
    return `${symbol} ${locale === "ar" ? ar : en}`;
  });
}
