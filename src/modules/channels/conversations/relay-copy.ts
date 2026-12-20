import { conversationInboxHref } from "@/shared/conversation-path";
import { displaySnapshotName } from "@/shared/product-name-snapshot";
import type { ContextSnapshot, SenderRole } from "@/modules/conversations";
import { boldTitle, screenTitle, semanticSeparator } from "../message-format";
import type { TelegramKeyboard } from "../telegram-provider";
import { assertAppOrigin, isUuid } from "../validation";

// Also lets ingress recognize bot-authored prompts/deliveries whose Telegram
// outcome was unknown, without treating their contents as authorization.
export const conversationTitlePrefix = "💬 ";
export function isConversationCard(text: string) {
  return text.startsWith(conversationTitlePrefix) || text.startsWith("【 💬 ") ||
    Object.values(relayCopy).some((copy) =>
      [copy.firstSent, copy.saved, copy.followUpSent, copy.merchantSent, copy.merchantFailed, copy.merchantPending].some((message) => message === text));
}

export const relayCopy = {
  ar: {
    customer: "العميل", seller: "البائع", inquiry: "استفسار جديد من عميل", followUp: "رسالة جديدة من العميل",
    history: "سجل المحادثة", replyBuyer: "↩ رد على البائع", replyMerchant: "↩ الرد على العميل",
    historyButton: "عرض المحادثة", openDashboard: "فتح في لوحة التاجر", latest: "أحدث الرسائل", older: "رسائل أقدم", cancel: "إلغاء",
    continue: "متابعة التسوق", viewProduct: "عرض المنتج", retry: "إعادة المحاولة", ask: "اسأل البائع",
    productQuestion: "ما الذي تريد معرفته عن هذا المنتج؟", orderQuestion: "كيف يمكن للبائع مساعدتك بخصوص طلبك؟",
    generalQuestion: "كيف يمكننا مساعدتك؟", hint: "اكتب سؤالك وسنرسله إلى البائع.",
    shippingQuestion: "أدخل عنوانك الكامل (المحافظة، المدينة أو المركز، الشارع، ورقم المبنى). سيرسل استفسارك إلى البائع للتحقق من مدى توفر التوصيل وسعره. لن يتم إنشاء طلب.",
    firstSent: "✅ تم إرسال رسالتك بنجاح.\n\nسيصلك رد البائع هنا في أقرب وقت ممكن.\n\nيمكنك متابعة التسوق أثناء انتظار الرد.",
    saved: "✅ تم تسجيل رسالتك لدى المتجر. سيصلك الرد هنا بمجرد أن يرد البائع.",
    followUpSent: "✓ تم إرسال رسالتك.", prompt: "💬 اكتب ردك على البائع.",
    merchantPrompt: "💬 اكتب ردك على العميل.", cancelled: "تم إلغاء كتابة الرسالة.",
    expired: "يمكنك الضغط على «اسأل البائع» لكتابة سؤالك من جديد.",
    expiredReply: "اضغط زر الرد مجددًا لكتابة رسالتك.",
    saveFailed: "تعذّر إرسال رسالتك. يرجى المحاولة مرة أخرى.",
    empty: "اكتب سؤالك حتى نتمكن من إرساله إلى البائع.", attachment: "يرجى كتابة رسالتك نصيًا في الوقت الحالي.",
    closed: "يمكنك التواصل مع البائع مجددًا في أي وقت.",
    assistantHelp: "للرد على عميل، استخدم الرد على رسالته أو اضغط زر الرد على العميل.\n\nلإدارة المتجر، افتح لوحة التحكم.",
    merchantSent: "✓ تم إرسال ردك إلى العميل.", merchantFailed: "تعذّر توصيل ردك إلى العميل.",
    merchantPending: "تم حفظ ردك. لم يتأكد إرساله إلى العميل بعد.",
    invalid: "تعذّر استخدام هذا الرد. استخدم زر الرد في المحادثة مجددًا.",
    explicitInput: "استخدم «رد» على هذه الرسالة حتى يبقى إدخال التسوق الحالي كما هو.",
    cancelReturn: { product: "↩ إلغاء والعودة للمنتج", cart: "↩ إلغاء والعودة للسلة", order: "↩ إلغاء والعودة للطلب", store: "↩ إلغاء والعودة للتسوق", shipping: "↩ إلغاء والعودة لإتمام الطلب" },
    store: "استفسار عام", cart: "استفسار عن السلة", order: "الطلب", shipping: "استفسار توصيل",
  },
  en: {
    customer: "Customer", seller: "Seller", inquiry: "New customer inquiry", followUp: "New message from the customer",
    history: "Conversation history", replyBuyer: "↩ Reply to seller", replyMerchant: "↩ Reply to customer",
    historyButton: "View conversation", openDashboard: "Open in merchant dashboard", latest: "Latest messages", older: "Older messages", cancel: "Cancel",
    continue: "Continue shopping", viewProduct: "View product", retry: "Retry", ask: "Ask the seller",
    productQuestion: "What would you like to know about this product?", orderQuestion: "How can the seller help with your order?",
    generalQuestion: "How can we help?", hint: "Write your question and we'll send it to the seller.",
    shippingQuestion: "Enter your full address (governorate, city or district, street and building number). We will ask the merchant whether delivery is available to your area and at what price. No order will be placed.",
    firstSent: "✅ Message sent.\n\nThe seller will reply here as soon as possible.\n\nFeel free to keep shopping while you wait.",
    saved: "✅ Your message has been saved for the store. You'll receive the seller's reply here.",
    followUpSent: "✓ Message sent.", prompt: "💬 Write your reply to the seller.",
    merchantPrompt: "💬 Write your reply to the customer.", cancelled: "Message cancelled.",
    expired: "Tap Ask the seller to start again.", expiredReply: "Tap Reply again to write your message.",
    saveFailed: "Couldn't send your message. Please try again.",
    empty: "Please write a question to send to the seller.", attachment: "Please send a text message for now.",
    closed: "You can contact the seller again at any time.",
    assistantHelp: "To reply to a customer, reply to their message or use the customer reply button.\n\nOpen your dashboard to manage your store.",
    merchantSent: "✓ Reply sent to the customer.", merchantFailed: "Couldn't deliver your reply to the customer.",
    merchantPending: "Your reply was saved. Delivery to the customer hasn't been confirmed yet.",
    invalid: "This reply could not be used. Try the conversation’s Reply button again.",
    explicitInput: "Use Telegram Reply on this message to keep your current shopping input.",
    cancelReturn: { product: "↩ Cancel and return to product", cart: "↩ Cancel and return to cart", order: "↩ Cancel and return to order", store: "↩ Cancel and return to shopping", shipping: "↩ Cancel and return to checkout" },
    store: "General inquiry", cart: "Cart inquiry", order: "Order", shipping: "Shipping inquiry",
  },
} as const;

export type RelayLocale = keyof typeof relayCopy;

export function conversationEntry(scope: "store" | "cart" | "order" | "shipping", revision: number) {
  return `cv:e:${scope}:${revision}`;
}

export function contextLabel(context: ContextSnapshot, locale: RelayLocale) {
  const copy = relayCopy[locale];
  switch (context.kind) {
    case "store": return copy.store;
    case "cart": return `${copy.cart} (${context.itemCount})`;
    case "shipping": return `${copy.shipping} · ${copy.cart} (${context.itemCount})`;
    case "product": return displaySnapshotName(context, locale);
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

export function conversationPrompt(
  locale: RelayLocale,
  viewer: SenderRole,
  kind?: ContextSnapshot["kind"],
  label?: string,
  explicit = false,
  askSellerLabel: string = relayCopy[locale].ask,
) {
  const copy = relayCopy[locale];
  const keyboard: TelegramKeyboard = [[{ text: kind ? copy.cancelReturn[kind] : copy.cancel, callbackData: "cv:c" }]];
  if (!kind) return {
    text: [viewer === "buyer" ? copy.prompt : copy.merchantPrompt, ...(explicit ? [copy.explicitInput] : [])].join("\n"),
    keyboard,
  };
  const title = screenTitle("💬", askSellerLabel);
  const question = kind === "product" ? copy.productQuestion : kind === "order" ? copy.orderQuestion
    : kind === "shipping" ? copy.shippingQuestion : copy.generalQuestion;
  return {
    text: [title, label, semanticSeparator, `${question}${kind === "shipping" ? "" : `\n${copy.hint}`}`].filter(Boolean).join("\n\n"),
    keyboard,
    entities: boldTitle(title),
  };
}

export function continueShoppingKeyboard(locale: RelayLocale): TelegramKeyboard {
  return [[{ text: `🛍️ ${relayCopy[locale].continue}`, callbackData: "cv:s", style: "success" }]];
}

/** A plain authenticated dashboard destination, never a sign-in or delivery credential. */
export function merchantConversationDashboardUrl(
  appOrigin: string | undefined, locale: RelayLocale, storeId: string, conversationId: string,
): string | undefined {
  if (!isUuid(storeId) || !isUuid(conversationId)) return undefined;
  let origin: string;
  try {
    origin = assertAppOrigin(appOrigin);
  } catch {
    // An unavailable dashboard must not interrupt the existing Telegram delivery.
    return undefined;
  }
  if (!origin.startsWith("https://") || (appOrigin !== origin && appOrigin !== `${origin}/`)) return undefined;
  const path = `${conversationInboxHref(locale, storeId.toLowerCase())}/${conversationId.toLowerCase()}`;
  return new URL(path, origin).href;
}

export function deliveredConversationKeyboard(
  locale: RelayLocale, viewer: SenderRole, productUrl?: string, dashboardUrl?: string,
) {
  const copy = relayCopy[locale];
  const productButton = productUrl ? [{ text: copy.viewProduct, url: productUrl }] : [];
  const keyboard: TelegramKeyboard = [[{
    text: viewer === "buyer" ? copy.replyBuyer : copy.replyMerchant, callbackData: "cv:r", style: "success",
  }]];
  if (viewer === "merchant") {
    keyboard.push([{ text: copy.historyButton, callbackData: "cv:h" }, ...productButton]);
    if (dashboardUrl) keyboard.push([{ text: copy.openDashboard, url: dashboardUrl }]);
  } else {
    keyboard.push([...productButton, { text: copy.continue, callbackData: "cv:s" }]);
  }
  return keyboard;
}
