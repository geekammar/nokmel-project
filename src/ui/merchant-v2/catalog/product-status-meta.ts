import type { MerchantIconName, StatusTone } from "../index";

export type ProductPublishStatus = "draft" | "published" | "archived";

export type ProductAvailabilityKey =
  | "available"
  | "notPublished"
  | "notForSale"
  | "categoryDisabled"
  | "outOfStock"
  | "archived";

export function productPublishStatusMeta(status: ProductPublishStatus): {
  tone: StatusTone;
  icon: MerchantIconName;
} {
  switch (status) {
    case "published":
      return { tone: "success", icon: "checkCircle" };
    case "draft":
      return { tone: "info", icon: "clock" };
    case "archived":
      return { tone: "neutral", icon: "archive" };
  }
}

export function productAvailabilityOf(
  product: {
    status: ProductPublishStatus;
    categoryEnabled: boolean;
    saleEnabled: boolean;
    onHand: number;
  },
  trackingEnabled: boolean,
): ProductAvailabilityKey {
  if (product.status === "archived") return "archived";
  if (product.status === "draft") return "notPublished";
  if (!product.categoryEnabled) return "categoryDisabled";
  if (!product.saleEnabled) return "notForSale";
  if (trackingEnabled && product.onHand <= 0) return "outOfStock";
  return "available";
}

export function productAvailabilityMeta(availability: ProductAvailabilityKey): {
  tone: StatusTone;
  icon: MerchantIconName;
} {
  switch (availability) {
    case "available":
      return { tone: "success", icon: "checkCircle" };
    case "notForSale":
    case "outOfStock":
      return { tone: "error", icon: "warning" };
    case "categoryDisabled":
      return { tone: "warning", icon: "warning" };
    case "notPublished":
      return { tone: "info", icon: "info" };
    case "archived":
      return { tone: "neutral", icon: "archive" };
  }
}
