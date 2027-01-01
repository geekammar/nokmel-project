import type { Locale } from "./locale";

export type MerchantV2TelegramCopy = {
  hubLabel: string;
  hubIntro: string;
  storeBotRole: string;
  assistantRole: string;
  optionalTag: string;
  readOnlyTag: string;
  needsAttentionTag: string;
  verifiedLinkLabel: string;
  openStoreBotLink: string;
  shareStoreLink: string;
  copyLinkLabel: string;
  linkCopied: string;
  linkCopyFailed: string;
  activeWithoutLinkNotice: string;
  manageSection: string;
  stepCreate: string;
  stepStart: string;
  stepConfirm: string;
  managedFlowNote: string;
  recoveryTitle: string;
  recoveryIntro: string;
  recoveryAction: string;
  recoveryUsernamePlaceholder: string;
  recoveryPendingNote: string;
  recoveryExpiredHint: string;
  disconnectOpenStorefront: string;
  cancelAttemptStorefront: string;
  disconnectTitleStorefront: string;
  disconnectBodyStorefront: string;
  disconnectImpactStorefront: string;
  disconnectConfirmStorefront: string;
  disconnectOpenAssistant: string;
  disconnectTitleAssistant: string;
  disconnectBodyAssistant: string;
  disconnectImpactAssistant: string;
  disconnectConfirmAssistant: string;
  disconnectBlockedStage: string;
  rotateOpenAssistant: string;
  rotateCancel: string;
  keepConnected: string;
  closeLabel: string;
  uncertainActionHint: string;
  testEvidenceLabel: string;
  testEvidenceShort: Record<"none" | "current" | "stale" | "failed" | "unknown", string>;
  testReadinessTitle: string;
  openAssistantInTelegram: string;
  openPairingSettings: string;
  pairingSummaryTitle: string;
  pairingFallbackScope: string;
  pairingRevokeConfirmTitle: string;
  pairingRevokeConfirmBody: string;
  pairingRevokeConfirmAction: string;
  deliverySummaryTitle: string;
  deliveryCountsLabel: string;
  deliveryIntentsLabel: string;
  deliveryEligibleHint: string;
  deliveryNotRecoverable: string;
  recoverUnknownTitle: string;
  recoverUnknownBody: string;
  recoverUnknownConfirm: string;
  recoverCancel: string;
  recoverRetryLabel: string;
  directExperimentBadge: string;
  directOpenFallback: string;
  storeBotDisconnectedNote: string;
  assistantDisconnectedNote: string;
  checkStatusNow: string;
  checkingStatus: string;
  startNotReceivedHint: string;
  checkFailedRetry: string;
  offlineNotice: string;
  verificationStaleBadge: string;
  verificationCheckingBadge: string;
  checkStatusInSheet: string;
  checkingStatusInSheet: string;
  completedStorefrontDisconnected: string;
  completedAssistantDisconnected: string;
  completedRotateObserved: string;
  completedRecoverObserved: string;
  changedInSheetWarning: string;
  retrySameKeyNote: string;
  retryFreshDisconnectNote: string;
  definiteErrorHint: string;
  deliveryTargetInactiveHint: string;
  deliveryDegradedBadge: string;
  legacySetupUnavailableNote: string;
  resetTokenDraft: string;
  conversationPrimaryShort: Record<"notification_bot" | "store_bot" | "dashboard", string>;
};

const ar: MerchantV2TelegramCopy = {
  hubLabel: "دور كل بوت",
  hubIntro: "بوت المتجر مخصّص للمشترين، بينما مساعد التاجر اختياري لاستلام تنبيهات الطلبات والمحادثات.",
  storeBotRole: "للمشترين",
  assistantRole: "اختياري للتاجر",
  optionalTag: "اختياري",
  readOnlyTag: "للقراءة فقط",
  needsAttentionTag: "يحتاج مراجعة",
  verifiedLinkLabel: "رابط المتجر الموثّق",
  openStoreBotLink: "فتح بوت المتجر في تيليجرام",
  shareStoreLink: "مشاركة رابط المتجر",
  copyLinkLabel: "نسخ رابط المتجر",
  linkCopied: "تم نسخ رابط المتجر",
  linkCopyFailed: "تعذر النسخ. حدد الرابط وانسخه يدويًا.",
  activeWithoutLinkNotice: "البوت نشط لكن لا يوجد رابط موثّق للمشترين حاليًا. لن يتم إنشاء رابط افتراضي قبل تحقق الخادم.",
  manageSection: "الانتقال إلى القسم",
  stepCreate: "ابدأ الربط",
  stepStart: "افتح Telegram واضغط بدء",
  stepConfirm: "عد هنا وأكد الربط",
  managedFlowNote: "لا نطلب رمز BotFather في الربط المُدار. تظل المحاولة نفسها قابلة للاستئناف عند العودة.",
  recoveryTitle: "أنشأت البوت ولم يظهر؟",
  recoveryIntro: "أدخل اسم المستخدم الحالي للبوت لاستكمال ربط نفس المحاولة دون إنشاء بوت بديل.",
  recoveryAction: "استعادة البوت",
  recoveryUsernamePlaceholder: "@my_bot",
  recoveryPendingNote: "جدّد توكن هذا البوت فقط في BotFather، ثم عد هنا. لا تشارك التوكن مع أي شخص.",
  recoveryExpiredHint: "أنشأت البوت بالفعل؟ استعده من الخيار أدناه.",
  disconnectOpenStorefront: "فصل بوت المتجر",
  cancelAttemptStorefront: "إلغاء محاولة الربط",
  disconnectTitleStorefront: "تأكيد فصل بوت المتجر",
  disconnectBodyStorefront: "سيُفصل هذا البوت عن المتجر في نكمل فقط. سيظل البوت موجودًا داخل تيليجرام ولن يُحذف.",
  disconnectImpactStorefront: "سيتوقف رابط المتجر للمشترين عبر هذا البوت حتى تعيد ربطه. لن تُحذف المنتجات أو الطلبات أو سجل المتجر.",
  disconnectConfirmStorefront: "نعم، فصل البوت",
  disconnectOpenAssistant: "فصل البوت",
  disconnectTitleAssistant: "تأكيد فصل مساعد التاجر",
  disconnectBodyAssistant: "سيُفصل مساعد التاجر عن هذا المتجر في نكمل. سيظل البوت موجودًا في تيليجرام.",
  disconnectImpactAssistant: "تتوقف تنبيهات تيليجرام واستقبال المحادثات عبر المساعد فقط. متجرك والطلبات ولوحة التحكم تبقى تعمل طبيعيًا.",
  disconnectConfirmAssistant: "نعم، فصل المساعد",
  disconnectBlockedStage: "الفصل غير متاح من هذه الواجهة ضمن سياسة البيئة المُدارة الحالية.",
  rotateOpenAssistant: "تدوير بوت الإشعارات",
  rotateCancel: "إلغاء",
  keepConnected: "إبقاء الربط",
  closeLabel: "إغلاق",
  uncertainActionHint: "تعذّر تأكيد نتيجة الطلب من الخادم. تحقّق من الحالة أولًا قبل إعادة المحاولة.",
  testEvidenceLabel: "آخر اختبار",
  testEvidenceShort: {
    none: "لم يُختبر",
    current: "تم الإرسال",
    stale: "اختبار قديم",
    failed: "فشل آخر اختبار",
    unknown: "نتيجة غير معروفة",
  },
  testReadinessTitle: "الاختبار والجاهزية",
  openAssistantInTelegram: "فتح مساعدي في تيليجرام",
  openPairingSettings: "إعداد استقبال رسائل العملاء",
  pairingSummaryTitle: "وجهة محادثات العملاء",
  pairingFallbackScope: "بعد حفظ اختيارك، وافق على الاستقبال لكل بوت تختاره. البوت الاحتياطي ينقل رسائل العملاء فقط.",
  pairingRevokeConfirmTitle: "إيقاف استقبال الرسائل",
  pairingRevokeConfirmBody: "سيُوقف استقبال رسائل العملاء على هذا البوت. يمكنك دائمًا متابعة المحادثات من لوحة التحكم.",
  pairingRevokeConfirmAction: "تأكيد الإيقاف",
  deliverySummaryTitle: "ملخص صحة التسليم",
  deliveryCountsLabel: "عدادات الأحداث الفعلية من الخادم",
  deliveryIntentsLabel: "إيصالات المشتري",
  deliveryEligibleHint: "تظهر إعادة الإرسال فقط للأحداث المؤهلة من الخادم.",
  deliveryNotRecoverable: "غير مؤهل لإعادة الإرسال",
  recoverUnknownTitle: "تأكيد إعادة إرسال حدث غير معروف",
  recoverUnknownBody: "نتيجة هذا الإرسال غير معروفة — قد يكون تيليجرام قد أوصل الرسالة بالفعل. إعادة الإرسال قد تؤدي إلى وصول نسخة مكررة.",
  recoverUnknownConfirm: "أفهم، أعد الإرسال",
  recoverCancel: "إلغاء",
  recoverRetryLabel: "إعادة الإرسال",
  directExperimentBadge: "تجربة TG-01 مغلقة",
  directOpenFallback: "لم يفتح Telegram تلقائيًا؟",
  storeBotDisconnectedNote: "تم فصل البوت عن المتجر.",
  assistantDisconnectedNote: "تم فصل المساعد عن المتجر.",
  checkStatusNow: "تحقق من الربط الآن",
  checkingStatus: "جارٍ التحقق…",
  startNotReceivedHint: "لم يصل بدء المحادثة بعد. افتح البوت من هذا الزر واضغط «بدء»، ثم أعد التحقق.",
  checkFailedRetry: "تعذّر التحقق الآن. حاول مرة أخرى.",
  offlineNotice: "أنت غير متصل بالإنترنت. تم إيقاف إجراءات الربط والتأكيد والفصل والاستعادة مؤقتًا حتى يعود الاتصال.",
  verificationStaleBadge: "تعذّر التحقق الحالي",
  verificationCheckingBadge: "جارٍ التحقق…",
  checkStatusInSheet: "التحقق من الحالة الآن",
  checkingStatusInSheet: "جارٍ التحقق…",
  completedStorefrontDisconnected: "تأكّد من الخادم أن بوت المتجر مفصول بالفعل. لا حاجة لإعادة الإرسال.",
  completedAssistantDisconnected: "تأكّد من الخادم أن مساعد التاجر مفصول بالفعل. لا حاجة لإعادة الإرسال.",
  completedRotateObserved: "تغيّرت نسخة البوت أو محاولة الربط على الخادم. راجع الحالة الجديدة قبل أي إجراء آخر.",
  completedRecoverObserved: "تغيّرت حالة الحدث بالفعل على الخادم (أصبح بالانتظار أو قيد الإرسال أو مُرسلًا). لا حاجة لإعادة المحاولة.",
  changedInSheetWarning: "تغيّرت بيانات البوت أو الوجهة أو الحدث بالتزامن على الخادم. أُوقف تنفيذ القرار القديم — أغلق النافذة وراجع الحالة الحالية.",
  retrySameKeyNote: "ما زالت الحالة مطابقة لطلبك السابق. عند إعادة المحاولة سيُستخدم نفس مفتاح العملية دون تكرار غير مقصود.",
  retryFreshDisconnectNote: "ما زال البوت نفسه متصلًا وتسمح السياسة بطلب فصل جديد صريح. لا يحمل عقد فصل بوت المتجر مفتاح تكرار؛ اضغط للتأكيد إذا كنت متأكدًا.",
  definiteErrorHint: "رفض الخادم هذا الطلب صراحةً ولا ينبغي إعادة المحاولة بشكل آلي.",
  deliveryTargetInactiveHint: "لا توجد وجهة إشعارات نشطة حاليًا لإعادة الإرسال.",
  deliveryDegradedBadge: "إشعارات متعثرة",
  legacySetupUnavailableNote: "الإعداد اليدوي وتدوير التوكن غير متاحين في هذه البيئة.",
  resetTokenDraft: "مسح المسودة والبدء من جديد",
  conversationPrimaryShort: {
    notification_bot: "المحادثات: المساعد",
    store_bot: "المحادثات: احتياطي البوت",
    dashboard: "المحادثات: لوحة التحكم",
  },
};

const en: MerchantV2TelegramCopy = {
  hubLabel: "Bot roles",
  hubIntro: "The Store Bot serves buyers, while the Merchant Assistant is optional for order alerts and customer messages.",
  storeBotRole: "For buyers",
  assistantRole: "Optional for merchant",
  optionalTag: "Optional",
  readOnlyTag: "Read only",
  needsAttentionTag: "Needs attention",
  verifiedLinkLabel: "Verified store link",
  openStoreBotLink: "Open store bot in Telegram",
  shareStoreLink: "Share store link",
  copyLinkLabel: "Copy store link",
  linkCopied: "Store link copied",
  linkCopyFailed: "Couldn't copy. Select the link and copy it manually.",
  activeWithoutLinkNotice: "The bot is active but no verified buyer link is available yet. A link is never synthesized before server verification.",
  manageSection: "Jump to section",
  stepCreate: "Start linking",
  stepStart: "Open Telegram and tap Start",
  stepConfirm: "Return and verify",
  managedFlowNote: "No BotFather token is needed for managed linking. The same attempt stays resumable when you return.",
  recoveryTitle: "Already created the bot?",
  recoveryIntro: "Enter the current bot username to resume this same attempt without creating a replacement bot.",
  recoveryAction: "Recover bot",
  recoveryUsernamePlaceholder: "@my_bot",
  recoveryPendingNote: "Regenerate only this bot’s token in BotFather, then return here. Never share the token.",
  recoveryExpiredHint: "Already created the bot? Recover it below.",
  disconnectOpenStorefront: "Disconnect store bot",
  cancelAttemptStorefront: "Cancel linking attempt",
  disconnectTitleStorefront: "Disconnect store bot?",
  disconnectBodyStorefront: "This disconnects the bot from your store in Nokmel only. The bot stays in Telegram and is not deleted.",
  disconnectImpactStorefront: "The buyer store link stops working through this bot until you reconnect. Products, orders, and store history are kept.",
  disconnectConfirmStorefront: "Yes, disconnect bot",
  disconnectOpenAssistant: "Disconnect bot",
  disconnectTitleAssistant: "Disconnect Merchant Assistant?",
  disconnectBodyAssistant: "This disconnects the Merchant Assistant from this store in Nokmel. The bot stays in Telegram.",
  disconnectImpactAssistant: "Only Telegram alerts and assistant message delivery stop. Your store, orders, and Dashboard keep working normally.",
  disconnectConfirmAssistant: "Yes, disconnect assistant",
  disconnectBlockedStage: "Disconnecting is unavailable here under the current managed environment policy.",
  rotateOpenAssistant: "Rotate notification bot",
  rotateCancel: "Cancel",
  keepConnected: "Keep connected",
  closeLabel: "Close",
  uncertainActionHint: "The server outcome could not be confirmed. Check status first before trying again.",
  testEvidenceLabel: "Test evidence",
  testEvidenceShort: {
    none: "Not tested",
    current: "Current test accepted",
    stale: "Stale test",
    failed: "Last test failed",
    unknown: "Unknown outcome",
  },
  testReadinessTitle: "Test and readiness",
  openAssistantInTelegram: "Open my assistant in Telegram",
  openPairingSettings: "Configure customer message delivery",
  pairingSummaryTitle: "Customer conversations destination",
  pairingFallbackScope: "After saving, approve delivery for each bot you select. The backup only relays customer messages.",
  pairingRevokeConfirmTitle: "Stop receiving messages?",
  pairingRevokeConfirmBody: "Customer messages will stop forwarding to this bot. You can always manage conversations from the Dashboard.",
  pairingRevokeConfirmAction: "Stop receiving",
  deliverySummaryTitle: "Delivery health summary",
  deliveryCountsLabel: "Actual event counts from the server",
  deliveryIntentsLabel: "Buyer receipts",
  deliveryEligibleHint: "Retry is shown only for server-eligible events.",
  deliveryNotRecoverable: "Not eligible for retry",
  recoverUnknownTitle: "Retry unknown delivery?",
  recoverUnknownBody: "The previous outcome is unknown — Telegram may have already delivered it. Retrying may send a duplicate message.",
  recoverUnknownConfirm: "I understand, retry",
  recoverCancel: "Cancel",
  recoverRetryLabel: "Retry delivery",
  directExperimentBadge: "Closed TG-01 experiment",
  directOpenFallback: "Telegram did not open?",
  storeBotDisconnectedNote: "The store bot has been disconnected.",
  assistantDisconnectedNote: "The Merchant Assistant has been disconnected.",
  checkStatusNow: "Check linking status",
  checkingStatus: "Checking…",
  startNotReceivedHint: "We haven't received Start yet. Open the bot with this button, tap Start, and check again.",
  checkFailedRetry: "Couldn't check right now. Try again.",
  offlineNotice: "You are offline. Linking, confirmation, disconnect, rotation, testing, and recovery actions are paused until connection returns.",
  verificationStaleBadge: "Verification unavailable",
  verificationCheckingBadge: "Checking…",
  checkStatusInSheet: "Check status now",
  checkingStatusInSheet: "Checking…",
  completedStorefrontDisconnected: "The server confirms the Store Bot is already disconnected. No retry needed.",
  completedAssistantDisconnected: "The server confirms the Merchant Assistant is already disconnected. No retry needed.",
  completedRotateObserved: "The bot generation or linking attempt changed on the server. Review the updated state before taking another action.",
  completedRecoverObserved: "This event has already moved on the server (pending, processing, or sent). No retry needed.",
  changedInSheetWarning: "The bot, target, or event changed concurrently on the server. Retrying the old decision is blocked — close this sheet and review the current state.",
  retrySameKeyNote: "The server state still matches your previous request. Retrying reuses the exact same operation key.",
  retryFreshDisconnectNote: "The same bot is still connected and policy permits a fresh explicit disconnect request. This endpoint does not accept an operation key; confirm only if you want to disconnect now.",
  definiteErrorHint: "The server explicitly rejected this request. Do not retry blindly.",
  deliveryTargetInactiveHint: "No active notification target is currently available to retry delivery.",
  deliveryDegradedBadge: "Delivery degraded",
  legacySetupUnavailableNote: "Manual token setup and rotation are unavailable in this environment.",
  resetTokenDraft: "Clear draft and start over",
  conversationPrimaryShort: {
    notification_bot: "Messages: Assistant",
    store_bot: "Messages: Store Bot fallback",
    dashboard: "Messages: Dashboard only",
  },
};

export const merchantV2TelegramCopy: Record<Locale, MerchantV2TelegramCopy> = { ar, en };
