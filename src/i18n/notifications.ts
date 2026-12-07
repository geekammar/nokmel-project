import type { Locale } from "./locale";

export type NotificationsCopy = {
  title: string;
  description: string;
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
  statusOk: "الإشعارات تعمل. تُسلَّم إشعارات الطلبات والتحويلات إلى بوت الإشعارات.",
  statusAttention: "بعض عمليات التسليم لم تنجح. افتح تفاصيل المحاولات وأعد الإرسال عند الحاجة.",
  statusNoBot: "بوت الإشعارات غير مربوط. الإشعارات اختيارية ولا تعطّل الطلبات.",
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
  testFailed: "فشل إرسال رسالة الاختبار. تحقق من البوت ثم أعد المحاولة.",
  testUnknown: "نتيجة الإرسال غير معروفة. لا تُعاد المحاولة تلقائيًا.",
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
  statusOk: "Notifications are working. Order and transfer alerts are delivered to the notification bot.",
  statusAttention: "Some deliveries did not succeed. Open the attempt details and retry when needed.",
  statusNoBot: "The notification bot is not linked. Notifications are optional and do not block orders.",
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
  testFailed: "The test message failed. Check the bot and retry.",
  testUnknown: "The send result is unknown. It will not retry automatically.",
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
