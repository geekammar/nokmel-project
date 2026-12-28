import type { Locale } from "./locale";

export type MerchantV2ConversationsCopy = {
  scopeNote: string;
  readinessDetailsToggle: string;
  supportSettingsLink: string;
  supportSettingsHint: string;
  noNewChatHint: string;
  snapshotPriceNote: string;
  noAttachmentHint: string;
  orderConversationBoundary: string;
  replySavedNotDelivered: string;
  unknownDeliveryNote: string;
  closedHistoryNote: string;
  featureDisabledHint: string;
  offlineComposerHint: string;
  buyerOnlyRefHint: string;
};

export const merchantV2ConversationsCopy: Record<Locale, MerchantV2ConversationsCopy> = {
  ar: {
    scopeNote: "هذه الجاهزية لمسار محادثات العملاء فقط، ولا تؤكد جاهزية إشعارات الطلبات والتحويلات. راجع مساعد متجرك في إعدادات تيليجرام.",
    readinessDetailsToggle: "تفاصيل جاهزية المسار",
    supportSettingsLink: "إعداد رقم دعم المتجر",
    supportSettingsHint: "يُدار رقم هاتف الدعم من إعدادات واجهة المتجر الحالية (معلومات الدعم أحادية الاتجاه منفصلة عن المحادثات).",
    noNewChatHint: "تظهر المحادثات هنا تلقائيًا عندما يبدأ العميل التواصل عبر متجرك.",
    snapshotPriceNote: "بيانات المنتج أو الطلب المعروضة هنا مأخوذة من سياق المحادثة؛ الرد النصي لا يغيّر السعر أو المخزون.",
    noAttachmentHint: "الردود نصية فقط حاليًا (حتى 1500 حرف).",
    orderConversationBoundary: "لإدارة حالة الطلب أو التحويل استخدم صفحة الطلب، وليس نص المحادثة.",
    replySavedNotDelivered: "تم حفظ ردك على الخادم، لكن لم يتأكد تسليمه للعميل بعد.",
    unknownDeliveryNote: "نتيجة التسليم غير مؤكدة. لا تُعِد الإرسال تلقائيًا لتجنب تكرار الرسالة لدى العميل.",
    closedHistoryNote: "تظل جميع الرسائل السابقة محفوظة للقراءة. الإغلاق لا يحذف المحادثة.",
    featureDisabledHint: "ميزة المحادثات غير مفعلة لهذا المتجر حاليًا.",
    offlineComposerHint: "أنت غير متصل بالإنترنت. سيبقى ردك محفوظًا كمسودة محلية في الجلسة حتى يعود الاتصال.",
    buyerOnlyRefHint: "معرّف مختصر داخل متجرك لتمييز العملاء، وليس هوية تيليجرام.",
  },
  en: {
    scopeNote: "This readiness covers customer conversations only and does not confirm order or transfer notification delivery. Review the Merchant Assistant in Telegram settings.",
    readinessDetailsToggle: "Route readiness details",
    supportSettingsLink: "Manage store support phone",
    supportSettingsHint: "Support phone is managed in storefront settings (legacy one-way inquiry alerts remain separate from two-way conversations).",
    noNewChatHint: "Conversations appear automatically when a buyer reaches out through your store.",
    snapshotPriceNote: "Product or order details shown here come from the conversation context; text replies never change prices or stock.",
    noAttachmentHint: "Replies are text-only right now (up to 1,500 characters).",
    orderConversationBoundary: "To update order or payment status, open the order page rather than replying in chat.",
    replySavedNotDelivered: "Your reply was saved on the server, but delivery to the customer is not confirmed yet.",
    unknownDeliveryNote: "Delivery outcome is unconfirmed. Do not automatically resend to avoid duplicate buyer messages.",
    closedHistoryNote: "All previous messages remain preserved for reading. Closing never deletes a conversation.",
    featureDisabledHint: "Conversations are not enabled for this store right now.",
    offlineComposerHint: "You are offline. Your draft stays preserved in this session until your connection returns.",
    buyerOnlyRefHint: "Short store-scoped buyer reference used to distinguish customers — never a Telegram identity.",
  },
};
