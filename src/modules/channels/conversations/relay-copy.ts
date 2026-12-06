import type { ContextSnapshot, SenderRole } from "@/modules/conversations";
import type { TelegramKeyboard } from "../telegram-provider";

// Also lets ingress recognize bot-authored prompts/deliveries whose Telegram
// outcome was unknown, without treating their contents as authorization.
export const conversationTitlePrefix = "💬 ";

export const relayCopy = {
  ar: {
    customer: "العميل", seller: "البائع", inquiry: "محادثة مع عميل", history: "سجل المحادثة",
    replyBuyer: "↩️ رد على البائع", replyMerchant: "↩️ الرد على العميل",
    historyButton: "عرض المحادثة", latest: "أحدث الرسائل", older: "رسائل أقدم", cancel: "إلغاء",
    continue: "متابعة التسوق", saved: "تم حفظ رسالتك في صندوق وارد المتجر.",
    merchantSaved: "تم حفظ ردك.", invalid: "تعذّر استخدام هذا الرد. استخدم زر الرد في المحادثة مجددًا.",
    prompt: "اكتب رسالتك كردّ على هذه الرسالة فقط.",
    cancelPrompt: "يمكنك إلغاء هذا الطلب أو العودة إلى التسوق.",
    store: "استفسار عام", cart: "استفسار عن السلة", order: "الطلب",
  },
  en: {
    customer: "Customer", seller: "Seller", inquiry: "Customer conversation", history: "Conversation history",
    replyBuyer: "↩️ Reply to seller", replyMerchant: "↩️ Reply to customer",
    historyButton: "View conversation", latest: "Latest messages", older: "Older messages", cancel: "Cancel",
    continue: "Continue shopping", saved: "Your message was saved in the store inbox.",
    merchantSaved: "Your reply was saved.", invalid: "This reply could not be used. Try the conversation’s Reply button again.",
    prompt: "Write your message as a reply to this prompt only.",
    cancelPrompt: "You can cancel this prompt or return to shopping.",
    store: "General inquiry", cart: "Cart inquiry", order: "Order",
  },
} as const;

export type RelayLocale = keyof typeof relayCopy;

export function conversationEntry(scope: "cart" | "order", revision: number) {
  return `cv:e:${scope}:${revision}`;
}

export function contextLabel(context: ContextSnapshot, locale: RelayLocale) {
  const copy = relayCopy[locale];
  switch (context.kind) {
    case "store": return copy.store;
    case "cart": return `${copy.cart} (${context.itemCount})`;
    case "product": return locale === "ar" ? context.nameAr : context.nameEn;
    case "order": return `${copy.order} ${context.number}`;
  }
}

export function conversationKeyboard(
  locale: RelayLocale, viewer: SenderRole,
  history?: { olderPage: boolean; nextCursor?: number },
) {
  const copy = relayCopy[locale];
  const actions: TelegramKeyboard[number] = [{ text: viewer === "buyer" ? copy.replyBuyer : copy.replyMerchant, callbackData: "cv:r" }];
  if (!history || history.olderPage) {
    actions.push({ text: history ? copy.latest : copy.historyButton, callbackData: "cv:h" });
  }
  if (history?.nextCursor) {
    actions.push({ text: copy.older, callbackData: `cv:h:${history.nextCursor}` });
  }
  return [
    actions,
    ...(viewer === "buyer" ? [[{ text: copy.continue, callbackData: "cv:s" }]] : []),
  ];
}
