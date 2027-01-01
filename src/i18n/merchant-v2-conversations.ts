import type { Locale } from "./locale";

export type MerchantV2ConversationsCopy = {
  scopeNote: string;
  readinessDetailsToggle: string;
  supportSettingsLink: string;
  supportSettingsHint: string;
  noNewChatHint: string;
  productDetails: string;
  availableStock: string;
  insertPrice: string;
  catalogHint: string;
  snapshotPriceNote: string;
  noAttachmentHint: string;
  orderConversationBoundary: string;
  replySavedNotDelivered: string;
  unknownDeliveryNote: string;
  closedHistoryNote: string;
  featureDisabledHint: string;
  offlineComposerHint: string;
  buyerOnlyRefHint: string;
  uncertainSaveTitle: string;
  uncertainSaveBody: string;
  uncertainSaveRetryNote: string;
  uncertainSaveRetryAction: string;
  uncertainSaveRefreshAction: string;
  uncertainSaveAbandonAction: string;
  uncertainSaveAbandonConfirmTitle: string;
  uncertainSaveAbandonConfirmBody: string;
  uncertainSaveAbandonConfirmAction: string;
  uncertainSaveAbandonCancelAction: string;
  uncertainSaveLockedInputHint: string;
  uncertainSaveBlockedEditNotice: string;
  uncertainSaveBlockedParentNotice: string;
  uncertainSaveUnavailableNotice: string;
  uncertainSaveDismissAction: string;
  uncertainSaveOriginalLabel: string;
  pinnedParentHint: string;
  switchToLatestAction: string;
  contextDetailsToggle: string;
  composerActionsLabel: string;
};

export const merchantV2ConversationsCopy: Record<Locale, MerchantV2ConversationsCopy> = {
  ar: {
    scopeNote: "هذه الجاهزية لمسار محادثات العملاء فقط، ولا تؤكد جاهزية إشعارات الطلبات والتحويلات. راجع مساعد متجرك في إعدادات تيليجرام.",
    readinessDetailsToggle: "تفاصيل جاهزية المسار",
    supportSettingsLink: "إعداد رقم دعم المتجر",
    supportSettingsHint: "يُدار رقم هاتف الدعم من إعدادات واجهة المتجر الحالية (معلومات الدعم أحادية الاتجاه منفصلة عن المحادثات).",
    noNewChatHint: "تظهر المحادثات هنا تلقائيًا عندما يبدأ العميل التواصل عبر متجرك.",
    snapshotPriceNote: "اسم المنتج من وقت الاستفسار. السعر والمخزون من الكتالوج عند فتح الصفحة.",
    productDetails: "تفاصيل المنتج",
    availableStock: "المتاح",
    insertPrice: "إدراج السعر في الرد",
    catalogHint: "السعر والمخزون عند فتح الصفحة. حدّث الصفحة للتحقق من أي تغيير.",
    noAttachmentHint: "الردود نصية فقط حاليًا (حتى 1500 حرف).",
    orderConversationBoundary: "لإدارة حالة الطلب أو التحويل استخدم صفحة الطلب، وليس نص المحادثة.",
    replySavedNotDelivered: "تم حفظ ردك على الخادم، لكن لم يتأكد تسليمه للعميل بعد.",
    unknownDeliveryNote: "نتيجة التسليم غير مؤكدة. لا تُعِد الإرسال تلقائيًا لتجنب تكرار الرسالة لدى العميل.",
    closedHistoryNote: "تظل جميع الرسائل السابقة محفوظة للقراءة. الإغلاق لا يحذف المحادثة.",
    featureDisabledHint: "ميزة المحادثات غير مفعلة لهذا المتجر حاليًا.",
    offlineComposerHint: "أنت غير متصل بالإنترنت. سيبقى ردك محفوظًا كمسودة محلية في الجلسة حتى يعود الاتصال.",
    buyerOnlyRefHint: "معرّف مختصر داخل متجرك لتمييز العملاء، وليس هوية تيليجرام.",
    uncertainSaveTitle: "لم يتأكد حفظ ردك — ربما حُفظ بالفعل",
    uncertainSaveBody: "بقي نصك محفوظًا مع مفتاح العملية والرسالة المرتبطة. حدّث المحادثة أولًا للتحقق مما وصل للخادم؛ التطابق النصي وحده لا يثبت نجاح المحاولة نفسها.",
    uncertainSaveRetryNote: "إعادة المحاولة ليست قراءة فقط: تعيد إرسال نفس الطلب بنفس المفتاح ونفس الرسالة المرتبطة. إذا لم تصل المحاولة الأولى، فستُحفظ الرسالة الآن؛ وإذا كانت قد حُفظت، فسيعيد الخادم نفس النتيجة دون تكرار.",
    uncertainSaveRetryAction: "إعادة إرسال نفس الطلب",
    uncertainSaveRefreshAction: "تحديث للتحقق",
    uncertainSaveAbandonAction: "التخلي عن المحاولة وكتابة رد جديد",
    uncertainSaveAbandonConfirmTitle: "هل أنت متأكد من التخلي عن هذه المحاولة؟",
    uncertainSaveAbandonConfirmBody: "ربما تكون رسالتك السابقة قد حُفظت بالفعل على الخادم. التخلي عن مفتاح العملية قد يؤدي إلى إرسال رد جديد مكرر إذا كتبت ردًا آخر.",
    uncertainSaveAbandonConfirmAction: "نعم، تخلَّ وافتح ردًا جديدًا",
    uncertainSaveAbandonCancelAction: "العودة للاسترداد",
    uncertainSaveLockedInputHint: "التعديل وتغيير الرسالة المرتبطة موقوفان مؤقتًا حتى تعيد المحاولة أو تتخلى عنها صراحةً.",
    uncertainSaveBlockedEditNotice: "لا يمكن تعديل النص أثناء وجود محاولة حفظ غير مؤكدة. أعد إرسال نفس الطلب أو تخلَّ عن المحاولة صراحةً أولًا.",
    uncertainSaveBlockedParentNotice: "لا يمكن تغيير الرسالة المرتبطة أثناء وجود محاولة حفظ غير مؤكدة حتى لا يضيع سياق المحاولة السابقة.",
    uncertainSaveUnavailableNotice: "كان لديك رد لم يتأكد حفظه قبل تغيّر حالة المحادثة أو الصلاحية؛ ربما يكون قد حُفظ بالفعل. لا يمكنك إعادة الإرسال الآن.",
    uncertainSaveDismissAction: "إخفاء تنبيه المحاولة السابقة",
    uncertainSaveOriginalLabel: "المحاولة غير المؤكدة",
    pinnedParentHint: "مسودتك مرتبطة بالرسالة التي بدأت الرد عليها ولم تتغير بوصول رسائل جديدة.",
    switchToLatestAction: "التبديل إلى أحدث رسالة",
    contextDetailsToggle: "ملاحظة السياق",
    composerActionsLabel: "أدوات الرد",
  },
  en: {
    scopeNote: "This readiness covers customer conversations only and does not confirm order or transfer notification delivery. Review the Merchant Assistant in Telegram settings.",
    readinessDetailsToggle: "Route readiness details",
    supportSettingsLink: "Manage store support phone",
    supportSettingsHint: "Support phone is managed in storefront settings (legacy one-way inquiry alerts remain separate from two-way conversations).",
    noNewChatHint: "Conversations appear automatically when a buyer reaches out through your store.",
    snapshotPriceNote: "The name reflects the original inquiry. Price and stock are from the catalog at page load.",
    productDetails: "Product details",
    availableStock: "Available",
    insertPrice: "Insert price in reply",
    catalogHint: "Price and stock at page load. Reload the page to check for changes.",
    noAttachmentHint: "Replies are text-only right now (up to 1,500 characters).",
    orderConversationBoundary: "To update order or payment status, open the order page rather than replying in chat.",
    replySavedNotDelivered: "Your reply was saved on the server, but delivery to the customer is not confirmed yet.",
    unknownDeliveryNote: "Delivery outcome is unconfirmed. Do not automatically resend to avoid duplicate buyer messages.",
    closedHistoryNote: "All previous messages remain preserved for reading. Closing never deletes a conversation.",
    featureDisabledHint: "Conversations are not enabled for this store right now.",
    offlineComposerHint: "You are offline. Your draft stays preserved in this session until your connection returns.",
    buyerOnlyRefHint: "Short store-scoped buyer reference used to distinguish customers — never a Telegram identity.",
    uncertainSaveTitle: "Reply save wasn’t confirmed — it may already be saved",
    uncertainSaveBody: "Your text, operation key, and target message are preserved. Refresh first to inspect the thread; matching message text alone does not prove this attempt succeeded.",
    uncertainSaveRetryNote: "Retrying is not read-only: it re-sends the exact same POST with the same key and target message. If the first attempt never arrived, it saves the reply now; if it already committed, the server replays it without creating a duplicate.",
    uncertainSaveRetryAction: "Retry original request",
    uncertainSaveRefreshAction: "Refresh to check",
    uncertainSaveAbandonAction: "Abandon attempt & write new reply",
    uncertainSaveAbandonConfirmTitle: "Abandon this unconfirmed attempt?",
    uncertainSaveAbandonConfirmBody: "Your previous reply may already have been saved on the server. Clearing its key lets you draft a new reply, which could result in a second reply.",
    uncertainSaveAbandonConfirmAction: "Yes, abandon & start new draft",
    uncertainSaveAbandonCancelAction: "Keep recovering",
    uncertainSaveLockedInputHint: "Editing and changing the target message are paused until you retry or explicitly abandon this attempt.",
    uncertainSaveBlockedEditNotice: "You cannot edit the text while a save outcome is unconfirmed. Retry the original request or explicitly abandon it first.",
    uncertainSaveBlockedParentNotice: "You cannot change the reply target while a save outcome is unconfirmed so the original context stays intact.",
    uncertainSaveUnavailableNotice: "A previous reply attempt was unconfirmed before access changed or the conversation closed; it may already have been saved. Retrying is blocked now.",
    uncertainSaveDismissAction: "Dismiss previous attempt notice",
    uncertainSaveOriginalLabel: "Unconfirmed attempt",
    pinnedParentHint: "Your draft remains pinned to the message you started replying to even though newer messages arrived.",
    switchToLatestAction: "Switch to latest message",
    contextDetailsToggle: "Context note",
    composerActionsLabel: "Reply actions",
  },
};
