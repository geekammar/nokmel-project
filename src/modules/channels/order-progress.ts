import type { BuyerOrder } from "../checkout";

const milestones = [
  ["تم استلام الطلب", "Order received"],
  ["تم قبول الطلب", "Order accepted"],
  ["التجهيز", "Preparing"],
  ["الشحن", "Shipping"],
  ["التسليم", "Delivery"],
] as const;

const activeMilestone = {
  pending: 0,
  accepted: 1,
  preparing: 2,
  shipped: 3,
  delivered: 4,
  collected: 4,
  delivery_failed: null,
  cancelled: null,
  returned: null,
} satisfies Record<BuyerOrder["fulfillmentStatus"], number | null>;

export function renderOrderProgress(
  order: Pick<BuyerOrder, "fulfillmentStatus" | "shippedAt" | "deliveredAt">,
  locale: "ar" | "en",
): string[] {
  const language = locale === "ar" ? 0 : 1;
  const current = activeMilestone[order.fulfillmentStatus];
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
