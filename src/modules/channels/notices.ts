export const CHANNEL_PAGE_LIMIT = 5;
export const MAX_UPDATE_ATTEMPTS = 6;
export const DELIVERY_LEASE_MS = 120_000;

export const channelNotices = [
  "none",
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
  "checkout_invalid",
  "checkout_stale",
  "checkout_out_of_stock",
  "checkout_unavailable",
  "order_confirmed",
] as const;

export type ChannelNotice = (typeof channelNotices)[number];

export function isChannelNotice(value: unknown): value is ChannelNotice {
  return typeof value === "string" && (channelNotices as readonly string[]).includes(value);
}
