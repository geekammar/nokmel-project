export const CHANNEL_PAGE_LIMIT = 5;
export const CART_PAGE_SIZE = 4;
export const ORDERS_PAGE_SIZE = 5;
export const MAX_UPDATE_ATTEMPTS = 6;
export const DELIVERY_LEASE_MS = 120_000;

export const channelNotices = [
  "none",
  "classic_recovery",
  "conversation_storefront_recovery",
  "link_waiting",
  "link_expired",
  "link_ambiguous",
  "store_unavailable",
  "stale_menu",
  "search_prompt",
  "seller_prompt",
  "ask_seller_delivery",
  "invalid_input",
  "product_unavailable",
  "product_details",
  "quantity_stale",
  "checkout_invalid",
  "checkout_stale",
  "store_orders_paused",
  "checkout_out_of_stock",
  "checkout_unavailable",
  "checkout_other_area_unavailable",
  "checkout_payment_unavailable",
  "checkout_pickup_payment_unavailable",
  "checkout_quantity_limit",
  "order_confirmed",
  "payment_instructions",
  "payment_proof_prompt",
  "payment_evidence_submitted",
  "payment_proof_media",
  "payment_sender_phone_invalid",
  "payment_sender_phone_required",
  "payment_proof_invalid",
  "payment_already_submitted",
  "payment_already_verified",
  "payment_unavailable",
] as const;

export type ChannelNotice = (typeof channelNotices)[number];

export function isChannelNotice(value: unknown): value is ChannelNotice {
  return typeof value === "string" && (channelNotices as readonly string[]).includes(value);
}

export const CATEGORY_PAGE_SIZE = 8;
