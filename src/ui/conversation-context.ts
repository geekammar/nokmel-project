import { displaySnapshotName } from "@/shared/product-name-snapshot";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { ConversationContext, ConversationDto } from "@/ui/conversation-types";

export type ConversationBuyer = Pick<ConversationDto, "buyerDisplayName" | "buyerId">;

export function conversationBuyerLabel(conversation: ConversationBuyer, copy: ConversationsCopy) {
  return conversation.buyerDisplayName?.trim() || copy.detail.buyer;
}

export { conversationInboxHref, conversationInboxQuery } from "@/shared/conversation-path";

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
      return `${copy.context.order} \u2066#${context.number}\u2069`;
  }
}
