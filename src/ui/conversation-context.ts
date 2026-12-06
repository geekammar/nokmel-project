import type { ConversationsCopy } from "@/i18n/conversations";
import type { ConversationContext } from "@/ui/conversation-types";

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
    case "product":
      return `${copy.context.product}: ${locale === "ar" ? context.nameAr : context.nameEn}`;
    case "order":
      return `${copy.context.order} #${context.number}`;
  }
}
