import type { ContextSnapshot, SenderRole } from "@/modules/conversations";

// Also lets ingress recognize bot-authored prompts/deliveries whose Telegram
// outcome was unknown, without treating their contents as authorization.
export const conversationTitlePrefix = "💬 Nokmel · ";

export const relayCopy = {
  ar: {
    customer: "العميل", seller: "البائع", inquiry: "محادثة مع عميل", history: "سجل المحادثة",
    replyBuyer: "↩️ رد على البائع", replyMerchant: "↩️ الرد على العميل",
    historyButton: "عرض المحادثة", older: "رسائل أقدم", cancel: "إلغاء",
    continue: "متابعة التسوق", saved: "تم حفظ رسالتك. يمكنك متابعة التسوق.",
    merchantSaved: "تم حفظ ردك.", invalid: "تعذّر استخدام هذا الرد. استخدم زر الرد في المحادثة مجددًا.",
    prompt: "اكتب رسالتك كردّ على هذه الرسالة فقط.",
    cancelPrompt: "يمكنك إلغاء هذا الطلب أو العودة إلى التسوق.",
    store: "استفسار عام", cart: "استفسار عن السلة", order: "الطلب",
  },
  en: {
    customer: "Customer", seller: "Seller", inquiry: "Customer conversation", history: "Conversation history",
    replyBuyer: "↩️ Reply to seller", replyMerchant: "↩️ Reply to customer",
    historyButton: "View conversation", older: "Older messages", cancel: "Cancel",
    continue: "Continue shopping", saved: "Your message was saved. You can keep shopping.",
    merchantSaved: "Your reply was saved.", invalid: "This reply could not be used. Try the conversation’s Reply button again.",
    prompt: "Write your message as a reply to this prompt only.",
    cancelPrompt: "You can cancel this prompt or return to shopping.",
    store: "General inquiry", cart: "Cart inquiry", order: "Order",
  },
} as const;

export type RelayLocale = keyof typeof relayCopy;

export function conversationEntry(scope: "store" | "cart" | "order", revision: number) {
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

export function conversationKeyboard(locale: RelayLocale, viewer: SenderRole, before?: number) {
  const copy = relayCopy[locale];
  return [
    [{ text: viewer === "buyer" ? copy.replyBuyer : copy.replyMerchant, callbackData: "cv:r" }, {
      text: before ? copy.older : copy.historyButton,
      callbackData: before ? `cv:h:${before}` : "cv:h",
    }],
    ...(viewer === "buyer" ? [[{ text: copy.continue, callbackData: "cv:s" }]] : []),
  ];
}
