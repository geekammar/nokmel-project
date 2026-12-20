import { displaySnapshotName } from "@/shared/product-name-snapshot";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { ConversationContext, ConversationDto } from "@/ui/conversation-types";

export function conversationBuyerLabel(conversation: ConversationDto, copy: ConversationsCopy) {
  return conversation.buyerDisplayName?.trim() || `${copy.detail.buyer} #${conversation.buyerId.slice(0, 8)}`;
}

export function conversationInboxQuery(cursor?: string, waitingOnly = false) {
  const query = new URLSearchParams();
  if (waitingOnly) query.set("view", "waiting");
  if (cursor) query.set("cursor", cursor);
  return query;
}

export function conversationInboxHref(locale: "ar" | "en", storeId: string, cursor?: string, waitingOnly = false) {
  const base = `/${locale}/app/stores/${storeId}/conversations`;
  const query = conversationInboxQuery(cursor, waitingOnly);
  return query.size ? `${base}?${query}` : base;
}

export function formatConversationTime(value: string, locale: "ar" | "en") {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Cairo",
  }).format(new Date(value));
}

export function conversationContextLabel(
  context: ConversationContext,
  copy: ConversationsCopy,
  locale: "ar" | "en",
): string {
  switch (context.kind) {
    case "store":
      return copy.context.store;
    case "cart":
      return copy.context.cartCount.replace("{{count}}", String(context.itemCount));
    case "shipping":
      return copy.context.shipping.replace("{{count}}", String(context.itemCount));
    case "product":
      return `${copy.context.product}: ${displaySnapshotName(context, locale)}`;
    case "order":
      return `${copy.context.order} #${context.number}`;
  }
}
