import type { Locale } from "./locale";

export type AssistantConnectionState =
  | "unconfigured"
  | "creating"
  | "awaiting_start"
  | "awaiting_confirm"
  | "connected_untested"
  | "ready"
  | "attention"
  | "revoked";

export type AssistantConnectionStage =
  | "unconfigured"
  | "creating"
  | "awaiting_start"
  | "awaiting_confirm"
  | "connected"
  | "attention"
  | "revoked";

export type AssistantOperationalStatus =
  | "unconfigured"
  | "linking"
  | "untested"
  | "ready"
  | "blocked"
  | "revoked";

export type NotificationsCopy = {
  title: string;
  description: string;
  assistantLabel: string;
  optionalNote: string;
  dashboardNote: string;
  states: Record<AssistantConnectionState, string>;
  stateHelp: Record<AssistantConnectionState, string>;
  connectionLabel: string;
  connectionStates: Record<AssistantConnectionStage, string>;
  operationalLabel: string;
  operationalStatuses: Record<AssistantOperationalStatus, string>;
  operationalRecipientUnverified: string;
  healthLabel: string;
  healthHealthy: string;
  healthDegraded: string;
  conversationsLabel: string;
  conversationsNotEnabled: string;
  conversationsPrimary: Record<"notification_bot" | "store_bot" | "dashboard", string>;
  conversationsEndpoint: Record<
    | "ready"
    | "disabled"
    | "not_configured"
    | "inactive"
    | "revoked"
    | "stale"
    | "unpaired"
    | "untested"
    | "fallback_off"
    | "unavailable",
    string
  >;
  conversationsFallbackOff: string;
  conversationsAssistantLabel: string;
  conversationsStoreBotLabel: string;
  recoverUnknownWarning: string;
  testResult: string;
  testResultNone: string;
  testResultCurrent: string;
  testResultStale: string;
  testResultFailed: string;
  testResultUnknown: string;
  testReadinessNote: string;
  verifyUnavailable: string;
  verifyUnavailableDetail: string;
  verifyChecking: string;
  verifyCheckingDetail: string;
  retry: string;
  retrying: string;
  disabledNotice: string;
  readOnly: string;
  setupTitle: string;
  tokenLabel: string;
  tokenHint: string;
  tokenRequired: string;
  create: string;
  creating: string;
  rotateTitle: string;
  rotateHint: string;
  rotate: string;
  rotating: string;
  active: string;
  statusOk: string;
  statusAttention: string;
  statusNoBot: string;
  statusNoTarget: string;
  revoked: string;
  linking: string;
  generation: string;
  botLabel: string;
  sellerLabel: string;
  sellerWithoutUsername: string;
  waiting: string;
  openTelegram: string;
  candidateTitle: string;
  candidateBody: string;
  candidateWithoutUsername: string;
  confirm: string;
  confirming: string;
  expires: string;
  expired: string;
  ambiguous: string;
  superseded: string;
  newAttempt: string;
  disconnect: string;
  disconnecting: string;
  test: string;
  testing: string;
  testSent: string;
  testFailed: string;
  testUnknown: string;
  lastTest: string;
  neverTested: string;
  deliveryTitle: string;
  deliveryDescription: string;
  detailsTitle: string;
  counts: {
    pending: string;
    processing: string;
    sent: string;
    unknown: string;
    failed: string;
    superseded: string;
    abandoned: string;
    intents: string;
  };
  eventsTitle: string;
  noEvents: string;
  recover: string;
  recovering: string;
  eventTypes: Record<string, string>;
  orderLabel: string;
  attemptsLabel: string;
  nextAttemptLabel: string;
  errorLabel: string;
  notAvailable: string;
  approvalNote: string;
};

const ar: NotificationsCopy = {
  title: "إشعارات المتجر",
  description: "بوت تيليجرام مستقل لإشعارات التاجر فقط. لا يستقبل طلبات ولا يعدّل المتجر.",
  assistantLabel: "مساعد متجرك",
  optionalNote: "إشعارات تيليجرام اختيارية. تبقى لوحة التحكم متاحة دائمًا للطلبات والتحويلات ومحادثات العملاء.",
  dashboardNote: "ربط البوت أو اختبار سابق لا يؤكد وحده جاهزية تسليم الإشعارات. يعرض هذا القسم ما يثبته رد الخادم فقط.",
  states: {
    unconfigured: "غير مُعدّ (اختياري)",
    creating: "جارٍ تجهيز المساعد",
    awaiting_start: "بانتظار تيليجرام",
    awaiting_confirm: "جاهز للتأكيد",
    connected_untested: "متصل — يلزم اختبار",
    ready: "متصل — أدلة حديثة",
    attention: "يحتاج إلى مراجعة",
    revoked: "مفصول",
  },
  stateHelp: {
    unconfigured: "أنشئ مساعد متجرك فقط إذا أردت تنبيهات تيليجرام. تبقى لوحة التحكم هي المسار المتاح دائمًا.",
    creating: "جارٍ تجهيز المساعد عبر بوت المدير. إعادة التحميل أو فتح تبويب آخر تستأنف نفس المحاولة.",
    awaiting_start: "افتح بوت المدير، واحتفظ باسم المستخدم المقترح، ثم ارجع إلى هنا. لا تبدأ هذه الصفحة محاولة ثانية عند إعادة التحميل.",
    awaiting_confirm: "شغّل المساعد من حساب تيليجرام نفسه، ثم أكد الحساب المعروض. اسم المستخدم وحده ليس إثباتًا.",
    connected_untested: "المساعد متصل، لكن لا يوجد اختبار ناجح مسجّل لهذا الربط. أرسل اختبارًا واحدًا قبل الاعتماد على تسليم تيليجرام.",
    ready: "تحقق الخادم من وجود مستلم إشعارات مؤهل ونشط مطابق لهذا الربط واختبار مقبول له بعد التفعيل. هذه أدلة مسجلة فقط ولا تضمن التسليم لاحقًا — يعيد الخادم التحقق من سلسلة التصريح الكاملة قبل كل إرسال.",
    attention: "المساعد متصل، لكن جاهزية التسليم غير مؤكدة. راجع أهلية المستلم ونتيجة آخر اختبار والمحاولات الأخيرة أدناه.",
    revoked: "تم فصل المساعد. تبقى لوحة التحكم متاحة للطلبات والمحادثات؛ أعد الربط لاستئناف تنبيهات تيليجرام.",
  },
  connectionLabel: "حالة الاتصال",
  connectionStates: {
    unconfigured: "غير مُعدّ",
    creating: "جارٍ التجهيز",
    awaiting_start: "بانتظار تيليجرام",
    awaiting_confirm: "بانتظار التأكيد",
    connected: "متصل",
    attention: "يحتاج إلى مراجعة",
    revoked: "مفصول",
  },
  operationalLabel: "مستلم الإشعارات",
  operationalStatuses: {
    unconfigured: "غير مُعدّ",
    linking: "قيد الربط",
    untested: "يلزم اختبار حالي",
    ready: "مؤهل (عند آخر فحص)",
    blocked: "غير مؤهل",
    revoked: "مفصول",
  },
  operationalRecipientUnverified: "المساعد متصل، لكن تعذّر على الخادم التحقق من مستلم إشعارات مؤهل ونشط لهذا الربط.",
  healthLabel: "صحة التسليم",
  healthHealthy: "لا توجد إخفاقات أو نتائج غير معروفة",
  healthDegraded: "توجد عمليات فاشلة أو غير معروفة",
  conversationsLabel: "محادثات العملاء",
  conversationsNotEnabled: "غير مفعّلة لهذا المتجر (منفصلة عن التنبيهات)",
  conversationsPrimary: {
    notification_bot: "مساعد متجرك",
    store_bot: "بوت المتجر (احتياطي)",
    dashboard: "لوحة التحكم فقط",
  },
  conversationsEndpoint: {
    ready: "جاهز",
    disabled: "معطّل",
    not_configured: "غير مُعدّ",
    inactive: "غير نشط",
    revoked: "أُلغيت الموافقة",
    stale: "تفعيل قديم",
    unpaired: "غير مقترن",
    untested: "يلزم اختبار",
    fallback_off: "الاحتياطي متوقف",
    unavailable: "غير متاح",
  },
  conversationsFallbackOff: "الاحتياطي متوقف",
  conversationsAssistantLabel: "المساعد",
  conversationsStoreBotLabel: "بوت المتجر",
  recoverUnknownWarning: "النتيجة غير معروفة — قد يكون تيليجرام قد أوصلها؛ إعادة المحاولة قد تكرر الإرسال.",
  testResult: "نتيجة الاختبار",
  testResultNone: "لم يُسجّل اختبار",
  testResultCurrent: "قبل تيليجرام الاختبار لهذا الربط",
  testResultStale: "آخر اختبار ناجح أقدم من هذا الربط",
  testResultFailed: "فشل آخر اختبار",
  testResultUnknown: "نتيجة آخر اختبار غير معروفة",
  testReadinessNote: "نتيجة الاختبار دليل وليست ضمانًا. النتيجة غير المعروفة أو القديمة لا تجعل التسليم جاهزًا.",
  verifyUnavailable: "تعذّر التحقق من الحالة الحالية.",
  verifyUnavailableDetail: "لم يصل آخر فحص إلى الخادم. الأرقام أدناه هي آخر حالة تحقّقنا منها وقد تكون قديمة؛ وتتوقف الإجراءات المعتمدة عليها حتى ينجح فحص جديد.",
  verifyChecking: "جارٍ التحقق من الحالة الحالية…",
  verifyCheckingDetail: "تعيد هذه الصفحة قراءة أدلة الخادم. تبقى الإجراءات متوقفة حتى ينجح الفحص.",
  retry: "أعد التحقق",
  retrying: "جارٍ التحقق…",
  disabledNotice: "إعداد بوت الإشعارات غير مفعّل في هذه البيئة. يلزم اعتماد بيئة الاختبار أولًا.",
  readOnly: "المتجر موقوف. لا يمكن تغيير بوت الإشعارات الآن.",
  setupTitle: "ربط بوت إشعارات جديد",
  tokenLabel: "رمز بوت تيليجرام",
  tokenHint: "أدخل رمز بوت مخصص للإشعارات من BotFather. يُشفَّر الرمز ولا يظهر مرة أخرى.",
  tokenRequired: "أدخل رمز البوت أولًا لتفعيل الربط.",
  create: "إنشاء رابط إثبات",
  creating: "جارٍ التحقق من البوت…",
  rotateTitle: "تدوير بوت الإشعارات",
  rotateHint: "أدخل رمز البوت الجديد. يبقى البوت القديم متوقفًا حتى تأكيد المحادثة الجديدة.",
  rotate: "بدء التدوير",
  rotating: "جارٍ بدء التدوير…",
  active: "بوت الإشعارات مفعّل",
  statusOk: "مساعد متجرك متصل. هذا وحده لا يؤكد جاهزية تسليم الإشعارات.",
  statusAttention: "بعض عمليات التسليم لم تنجح. راجع تفاصيل المحاولات وأعد المحاولة عند الحاجة.",
  statusNoBot: "مساعد متجرك غير مُعدّ. الإشعارات اختيارية ولا تعطّل الطلبات.",
  statusNoTarget: "المساعد متصل، لكن لا يوجد مستلم إشعارات نشط لهذا الربط. جاهزية التسليم غير مؤكدة.",
  revoked: "بوت الإشعارات مفصول",
  linking: "قيد الربط",
  generation: "نسخة البوت",
  botLabel: "البوت",
  sellerLabel: "حساب تيليجرام للتاجر",
  sellerWithoutUsername: "بدون اسم مستخدم",
  waiting: "افتح الرابط في تيليجرام وأرسل بدء المحادثة من حساب التاجر، ثم أكد هنا.",
  openTelegram: "فتح بوت الإشعارات في تيليجرام",
  candidateTitle: "حساب جاهز للتأكيد",
  candidateBody: "تم استلام إثبات المحادثة الخاصة. راجع الحساب ثم أكد مرة واحدة.",
  candidateWithoutUsername: "بدون اسم مستخدم",
  confirm: "تأكيد قناة الإشعارات",
  confirming: "جارٍ التأكيد…",
  expires: "تنتهي المحاولة",
  expired: "انتهت صلاحية المحاولة. أنشئ محاولة جديدة.",
  ambiguous: "استُخدمت المحاولة من أكثر من حساب. أنشئ محاولة جديدة.",
  superseded: "استُبدلت المحاولة بمحاولة أحدث.",
  newAttempt: "محاولة جديدة",
  disconnect: "فصل البوت",
  disconnecting: "جارٍ الفصل…",
  test: "إرسال رسالة اختبار",
  testing: "جارٍ الإرسال…",
  testSent: "تم إرسال رسالة الاختبار.",
  testFailed: "فشل إرسال رسالة الاختبار. جاهزية التسليم غير مؤكدة. تحقق من البوت ثم أرسل اختبارًا جديدًا.",
  testUnknown: "نتيجة الاختبار غير معروفة. جاهزية التسليم غير مؤكدة، ولن تُعاد المحاولة تلقائيًا.",
  lastTest: "آخر اختبار",
  neverTested: "لم يُختبر بعد",
  deliveryTitle: "حالة تسليم الإشعارات",
  deliveryDescription: "مؤشرات مختصرة. لا تُعرض تفاصيل إثبات الدفع أو بيانات العميل هنا.",
  detailsTitle: "تفاصيل محاولات التسليم",
  counts: {
    pending: "بالانتظار",
    processing: "قيد الإرسال",
    sent: "تم الإرسال",
    unknown: "غير معروف",
    failed: "فشل",
    superseded: "مستبدل",
    abandoned: "متوقف",
    intents: "إيصالات المشتري",
  },
  eventsTitle: "أحدث أحداث الإشعارات",
  noEvents: "لا توجد أحداث إشعارات بعد.",
  recover: "إعادة الإرسال",
  recovering: "جارٍ الإعادة…",
  eventTypes: {
    "order.placed": "طلب جديد",
    "order.ready_for_pickup": "طلب جاهز للاستلام",
    "order.collected": "تم استلام الطلب",
    "payment.transfer_review": "تحويل بانتظار المراجعة",
    "payment.verified": "تم التحقق من التحويل",
  },
  orderLabel: "الطلب",
  attemptsLabel: "المحاولات",
  nextAttemptLabel: "المحاولة التالية",
  errorLabel: "آخر خطأ",
  notAvailable: "غير متاح",
  approvalNote: "لا تُرسل رسائل حقيقية في هذه البيئة حتى اعتماد بيئة الاختبار.",
};

const en: NotificationsCopy = {
  title: "Store notifications",
  description: "A separate Telegram bot for merchant notifications only. It does not accept orders or change the store.",
  assistantLabel: "Merchant Assistant",
  optionalNote: "Telegram notifications are optional. The Dashboard always remains available for orders, transfers and customer conversations.",
  dashboardNote: "A connected bot or a past test does not by itself confirm notification delivery. This panel reports only the evidence returned by the server.",
  states: {
    unconfigured: "Not set up (optional)",
    creating: "Preparing assistant",
    awaiting_start: "Waiting for Telegram",
    awaiting_confirm: "Ready to confirm",
    connected_untested: "Connected — test required",
    ready: "Connected — current evidence",
    attention: "Needs attention",
    revoked: "Disconnected",
  },
  stateHelp: {
    unconfigured: "Create the Merchant Assistant only if you want Telegram alerts. The Dashboard remains the fallback.",
    creating: "The merchant manager is preparing the assistant. Reloading or opening another tab resumes this same attempt.",
    awaiting_start: "Open the manager bot, keep the suggested username, then return here. This page never starts a second attempt on reload.",
    awaiting_confirm: "Start the assistant from the same Telegram account, then confirm the displayed account. A username alone is not proof.",
    connected_untested: "The assistant is connected, but no successful test is recorded for this connection. Send one test before relying on Telegram delivery.",
    ready: "The server verified an eligible operational recipient and a test accepted for this connection at read time. This is recorded evidence only — it does not guarantee delivery, because the server re-checks the full authorization chain before every send.",
    attention: "The assistant is connected, but delivery readiness is not confirmed. Review recipient eligibility, the last test outcome, and recent attempts below.",
    revoked: "The assistant is disconnected. The Dashboard still handles orders and conversations; reconnect to resume Telegram alerts.",
  },
  connectionLabel: "Connection",
  connectionStates: {
    unconfigured: "Not set up",
    creating: "Preparing",
    awaiting_start: "Waiting for Telegram",
    awaiting_confirm: "Ready to confirm",
    connected: "Connected",
    attention: "Needs attention",
    revoked: "Disconnected",
  },
  operationalLabel: "Operational recipient",
  operationalStatuses: {
    unconfigured: "Not set up",
    linking: "Linking",
    untested: "Test required",
    ready: "Eligible (as of check)",
    blocked: "Ineligible",
    revoked: "Disconnected",
  },
  operationalRecipientUnverified: "The assistant is connected, but the server could not verify an eligible active owner recipient for this connection.",
  healthLabel: "Delivery health",
  healthHealthy: "No failed or unknown deliveries",
  healthDegraded: "Failed or unknown deliveries recorded",
  conversationsLabel: "Customer conversations",
  conversationsNotEnabled: "Not enabled for this store (separate from alerts)",
  conversationsPrimary: {
    notification_bot: "Merchant Assistant",
    store_bot: "Store Bot (fallback)",
    dashboard: "Dashboard only",
  },
  conversationsEndpoint: {
    ready: "Ready",
    disabled: "Disabled",
    not_configured: "Not configured",
    inactive: "Inactive",
    revoked: "Consent revoked",
    stale: "Old activation",
    unpaired: "Unpaired",
    untested: "Test required",
    fallback_off: "Fallback off",
    unavailable: "Unavailable",
  },
  conversationsFallbackOff: "Fallback off",
  conversationsAssistantLabel: "Assistant",
  conversationsStoreBotLabel: "Store Bot",
  recoverUnknownWarning: "Outcome unknown — Telegram may have delivered it; retrying may send a duplicate.",
  testResult: "Test result",
  testResultNone: "No test recorded",
  testResultCurrent: "Telegram accepted the test for this connection",
  testResultStale: "The last successful test is older than this connection",
  testResultFailed: "The last test failed",
  testResultUnknown: "The last test outcome is unknown",
  testReadinessNote: "A test result is evidence, not a guarantee. Unknown or stale results never mark delivery as ready.",
  verifyUnavailable: "Current verification is unavailable.",
  verifyUnavailableDetail: "The latest check did not reach the server. The figures below are the last verified state and may be outdated; actions based on them stay paused until a check succeeds.",
  verifyChecking: "Checking the current state…",
  verifyCheckingDetail: "The panel is re-reading the server evidence. Actions stay paused until the check succeeds.",
  retry: "Check again",
  retrying: "Checking…",
  disabledNotice: "Notification bot setup is disabled in this environment. Staging approval is required first.",
  readOnly: "The store is suspended. The notification bot cannot change now.",
  setupTitle: "Connect a notification bot",
  tokenLabel: "Telegram bot token",
  tokenHint: "Enter a bot token dedicated to notifications from BotFather. The token is encrypted and never shown again.",
  tokenRequired: "Enter the bot token first to start linking.",
  create: "Create proof link",
  creating: "Verifying the bot…",
  rotateTitle: "Rotate notification bot",
  rotateHint: "Enter the new bot token. The old bot stays paused until the new private chat is confirmed.",
  rotate: "Start rotation",
  rotating: "Starting rotation…",
  active: "Notification bot active",
  statusOk: "Merchant Assistant connected. This does not by itself confirm notification delivery readiness.",
  statusAttention: "Some deliveries did not succeed. Review the attempt details and retry when needed.",
  statusNoBot: "The Merchant Assistant is not set up. Notifications are optional and do not block orders.",
  statusNoTarget: "The assistant is connected, but no active notification recipient matches this connection. Delivery readiness is not confirmed.",
  revoked: "Notification bot disconnected",
  linking: "Linking",
  generation: "Bot generation",
  botLabel: "Bot",
  sellerLabel: "Merchant Telegram account",
  sellerWithoutUsername: "no username",
  waiting: "Open the link in Telegram and start the chat from the merchant account, then confirm here.",
  openTelegram: "Open the notification bot in Telegram",
  candidateTitle: "Account ready to confirm",
  candidateBody: "The private-chat proof was received. Review the account, then confirm once.",
  candidateWithoutUsername: "no username",
  confirm: "Confirm notification channel",
  confirming: "Confirming…",
  expires: "Attempt expires",
  expired: "The attempt expired. Start a new attempt.",
  ambiguous: "More than one account used this attempt. Start a new attempt.",
  superseded: "A newer attempt replaced this one.",
  newAttempt: "New attempt",
  disconnect: "Disconnect bot",
  disconnecting: "Disconnecting…",
  test: "Send test message",
  testing: "Sending…",
  testSent: "The test message was sent.",
  testFailed: "The test message failed. Delivery readiness is not confirmed. Check the bot, then send a new test.",
  testUnknown: "The test outcome is unknown. Delivery readiness is not confirmed; it will not retry automatically.",
  lastTest: "Last test",
  neverTested: "Not tested yet",
  deliveryTitle: "Notification delivery",
  deliveryDescription: "Bounded operational counts. Payment proof details and customer data are not shown here.",
  detailsTitle: "Delivery attempt details",
  counts: {
    pending: "Pending",
    processing: "Sending",
    sent: "Sent",
    unknown: "Unknown",
    failed: "Failed",
    superseded: "Superseded",
    abandoned: "Abandoned",
    intents: "Buyer receipts",
  },
  eventsTitle: "Recent notification events",
  noEvents: "No notification events yet.",
  recover: "Retry delivery",
  recovering: "Retrying…",
  eventTypes: {
    "order.placed": "New order",
    "order.ready_for_pickup": "Order ready for pickup",
    "order.collected": "Order collected",
    "payment.transfer_review": "Transfer awaiting review",
    "payment.verified": "Transfer verified",
  },
  orderLabel: "Order",
  attemptsLabel: "Attempts",
  nextAttemptLabel: "Next attempt",
  errorLabel: "Last error",
  notAvailable: "Not available",
  approvalNote: "No live messages are sent in this environment until Staging approval.",
};

export const notificationsCopy: Record<Locale, NotificationsCopy> = { ar, en };
