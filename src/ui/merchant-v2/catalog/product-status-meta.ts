import type { MerchantIconName, StatusTone } from "../index";

export type ProductPublishStatus = "draft" | "published" | "archived";

export type ProductAvailabilityKey =
  | "available"
  | "listed"
  | "notPublished"
  | "notForSale"
  | "categoryDisabled"
  | "outOfStock"
  | "fullyReserved"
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

export type StockSnapshot = {
  trackingEnabled: boolean;
  onHand: number;
  /**
   * Net units remaining after subtracting active reservations (from
   * `sumActiveReservations`). Pass `null` when the read model does not provide
   * reservation counts so the UI never claims live order readiness falsely.
   */
  availableQuantity: number | null;
  reservedQuantity?: number | null;
};

/**
 * Pure presentation classifier separating publish state, category state,
 * sale toggle, total on-hand stock, and net available quantity after active
 * reservations.
 */
export function productAvailabilityOf(
  product: {
    status: ProductPublishStatus;
    categoryEnabled: boolean;
    saleEnabled: boolean;
    onHand: number;
    availableQuantity?: number | null;
    reservedQuantity?: number | null;
  },
  trackingEnabled: boolean,
): ProductAvailabilityKey {
  if (product.status === "archived") return "archived";
  if (product.status === "draft") return "notPublished";
  if (!product.categoryEnabled) return "categoryDisabled";
  if (!product.saleEnabled) return "notForSale";
  if (!trackingEnabled) return "available";
  if (product.onHand <= 0) return "outOfStock";
  if (typeof product.availableQuantity === "number") {
    return product.availableQuantity > 0 ? "available" : "fullyReserved";
  }
  // When active reservations were not loaded in this read view, never claim
  // live order readiness from total onHand alone.
  return "listed";
}

export type SavedBuyerFacts = {
  visibleInCatalog: boolean;
  orderReadiness: "ready" | "not_ready" | "unverified";
  availability: ProductAvailabilityKey;
};

export function evaluateSavedBuyerFacts(input: {
  status: ProductPublishStatus;
  categoryEnabled: boolean;
  saleEnabled: boolean;
  storeStatus: "draft" | "active" | "paused" | "suspended";
  trackingEnabled: boolean;
  onHand: number;
  availableQuantity: number | null;
  reservedQuantity?: number | null;
}): SavedBuyerFacts {
  const availability = productAvailabilityOf(input, input.trackingEnabled);
  const visibleInCatalog = input.status === "published" && input.categoryEnabled;

  if (!visibleInCatalog || !input.saleEnabled || input.storeStatus !== "active") {
    return { visibleInCatalog, orderReadiness: "not_ready", availability };
  }
  if (!input.trackingEnabled) {
    return { visibleInCatalog, orderReadiness: "ready", availability };
  }
  if (input.onHand <= 0) {
    return { visibleInCatalog, orderReadiness: "not_ready", availability: "outOfStock" };
  }
  if (input.availableQuantity === null) {
    return { visibleInCatalog, orderReadiness: "unverified", availability: "listed" };
  }
  return {
    visibleInCatalog,
    orderReadiness: input.availableQuantity > 0 ? "ready" : "not_ready",
    availability: input.availableQuantity > 0 ? "available" : "fullyReserved",
  };
}

export function productAvailabilityMeta(availability: ProductAvailabilityKey): {
  tone: StatusTone;
  icon: MerchantIconName;
} {
  switch (availability) {
    case "available":
      return { tone: "success", icon: "checkCircle" };
    case "listed":
      return { tone: "info", icon: "info" };
    case "notForSale":
    case "outOfStock":
    case "fullyReserved":
      return { tone: "error", icon: "warning" };
    case "categoryDisabled":
      return { tone: "warning", icon: "warning" };
    case "notPublished":
      return { tone: "info", icon: "info" };
    case "archived":
      return { tone: "neutral", icon: "archive" };
  }
}

export type PublishDisabledReason =
  | "readOnly"
  | "pending"
  | "recovery"
  | "offline"
  | "dirty"
  | "galleryBlocked"
  | "categoryDisabled";

export function evaluatePublishEligibility(input: {
  status: ProductPublishStatus;
  readOnly: boolean;
  online: boolean;
  pending: boolean;
  hasRecovery: boolean;
  dirty: boolean;
  galleryBlocked: boolean;
  categoryEnabled: boolean;
}): {
  canShow: boolean;
  disabled: boolean;
  reason: PublishDisabledReason | null;
  isRepublish: boolean;
} {
  const canShow = input.status !== "published" && !input.readOnly;
  const isRepublish = input.status === "archived";
  if (!canShow) {
    return { canShow: false, disabled: true, reason: input.readOnly ? "readOnly" : null, isRepublish };
  }
  if (input.pending) return { canShow: true, disabled: true, reason: "pending", isRepublish };
  if (input.hasRecovery) return { canShow: true, disabled: true, reason: "recovery", isRepublish };
  if (!input.online) return { canShow: true, disabled: true, reason: "offline", isRepublish };
  if (input.dirty) return { canShow: true, disabled: true, reason: "dirty", isRepublish };
  if (input.galleryBlocked) return { canShow: true, disabled: true, reason: "galleryBlocked", isRepublish };
  if (!input.categoryEnabled) return { canShow: true, disabled: true, reason: "categoryDisabled", isRepublish };
  return { canShow: true, disabled: false, reason: null, isRepublish };
}
