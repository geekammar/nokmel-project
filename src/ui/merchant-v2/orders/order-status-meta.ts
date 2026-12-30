import type { OrdersCopy } from "@/i18n/orders";
import type { MerchantIconName, StatusTone } from "../index";

export type OrderFulfillmentStatus = keyof OrdersCopy["labels"]["fulfillment"];
export type OrderPaymentStatus = keyof OrdersCopy["labels"]["payment"];

export const fulfillmentMeta: Record<OrderFulfillmentStatus, { tone: StatusTone; icon: MerchantIconName }> = {
  pending: { tone: "info", icon: "clock" },
  accepted: { tone: "info", icon: "checkCircle" },
  preparing: { tone: "info", icon: "orders" },
  ready_for_pickup: { tone: "warning", icon: "inbox" },
  shipped: { tone: "info", icon: "orders" },
  delivered: { tone: "success", icon: "checkCircle" },
  collected: { tone: "success", icon: "checkCircle" },
  delivery_failed: { tone: "error", icon: "warning" },
  cancelled: { tone: "neutral", icon: "close" },
  returned: { tone: "neutral", icon: "refresh" },
};

export const paymentMeta: Record<OrderPaymentStatus, { tone: StatusTone; icon: MerchantIconName }> = {
  cod_pending: { tone: "warning", icon: "wallet" },
  cod_collected: { tone: "success", icon: "checkCircle" },
  cod_cancelled: { tone: "neutral", icon: "close" },
  wallet_awaiting_proof: { tone: "info", icon: "clock" },
  wallet_under_review: { tone: "warning", icon: "warning" },
  wallet_verified: { tone: "success", icon: "checkCircle" },
  wallet_rejected: { tone: "error", icon: "error" },
  wallet_expired: { tone: "neutral", icon: "clock" },
  wallet_cancelled: { tone: "neutral", icon: "close" },
  wallet_refund_due: { tone: "error", icon: "warning" },
};
