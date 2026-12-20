import type { Locale } from "./locale";

type ConversationStatus = "waiting_for_merchant" | "waiting_for_buyer" | "closed";
type DeliveryFailure =
  | "no_route"
  | "blocked"
  | "route_revoked"
  | "rejected"
  | "retry_exhausted"
  | "expired"
  | "ambiguous";
type EndpointStatus =
  | "ready"
  | "disabled"
  | "not_configured"
  | "inactive"
  | "revoked"
  | "stale"
  | "unpaired"
  | "untested"
  | "fallback_off"
  | "unavailable";

export type ConversationsCopy = {
  draftReadOnly: string;
  stagingDashboardOnly: string;
  viewerReadOnly: string;
  inbox: {
    title: string;
    description: string;
    waitingCount: string;
    waitingHint: string;
    listLabel: string;
    emptyTitle: string;
    emptyDetail: string;
    emptyPage: string;
    loading: string;
    loadError: string;
    retry: string;
    open: string;
    loadMore: string;
    firstPage: string;
    refresh: string;
    readOnly: string;
    disabledTitle: string;
    disabledDetail: string;
    sortNote: string;
    dashboardNotices: string;
    recentNote: string;
    filters: string;
    allThreads: string;
    waitingThreads: string;
    noWaiting: string;
    latestLabel: string;
    you: string;
    contextLabel: string;
    statusLabel: string;
    deliveryLabel: string;
    noRecipient: string;
  };
  detail: {
    back: string;
    buyer: string;
    context: string;
    status: string;
    lastActivity: string;
    options: string;
    historyTitle: string;
    historyHint: string;
    noMessages: string;
    loadOlder: string;
    olderLoading: string;
    refresh: string;
    refreshing: string;
    latest: string;
    channel: string;
    viewProduct: string;
    viewOrder: string;
    earlierReply: string;
    historyUpdated: string;
    olderLoaded: string;
    noOlder: string;
    refreshError: string;
    olderError: string;
    closed: string;
    readOnly: string;
  };
  status: Record<ConversationStatus, string>;
  context: {
    store: string;
    cart: string;
    product: string;
    order: string;
    cartCount: string;
    shipping: string;
  };
  delivery: {
    label: string;
    pending: string;
    sent: string;
    sentHint: string;
    failed: string;
    unknown: string;
    unknownHint: string;
    retryAction: string;
    retryUnavailable: string;
    retryUnconfirmed: string;
    toMerchant: string;
    toBuyer: string;
    failure: Record<DeliveryFailure, string>;
  };
  readiness: {
    title: string;
    description: string;
    primary: string;
    dashboard: string;
    notificationBot: string;
    storeBot: string;
    storeFallback: string;
    consent: string;
    tested: string;
    yes: string;
    no: string;
    status: Record<EndpointStatus, string>;
    buyerTitle: string;
    buyerReady: string;
    buyerUnavailable: string;
    deliveryHealth: string;
    pending: string;
    sent: string;
    failed: string;
    unknown: string;
    noRecipient: string;
    openSettings: string;
    setupHint: string;
    fallbackOffHint: string;
  };
  composer: {
    label: string;
    placeholder: string;
    send: string;
    sending: string;
    reply: string;
    replyTo: string;
    cancelReply: string;
    closedNotice: string;
    reopenToReply: string;
    limitHint: string;
    empty: string;
    saved: string;
    savedPending: string;
    savedFailed: string;
    savedUnknown: string;
    savedNoRoute: string;
  };
  actions: {
    close: string;
    closing: string;
    reopen: string;
    reopening: string;
    closedNotice: string;
    reopenedNotice: string;
  };
  errors: Record<string, string>;
};

const ar: ConversationsCopy = {
  stagingDashboardOnly: "بيئة اختبار. الردود تُحفظ هنا فقط ولا تُرسل عبر تيليجرام.",
  viewerReadOnly: "صلاحيتك للقراءة فقط. يمكنك مراجعة الرسائل دون الرد أو تغيير حالتها.",
  draftReadOnly: "متجرك قيد الإعداد. يمكنك قراءة المحادثات الآن، والرد عليها بعد تفعيل المتجر.",
  inbox: {
    title: "المحادثات",
    description: "أسئلة العملاء وردودك في مكان واحد. تظهر المحادثات التي تنتظر ردك أولًا.",
    waitingCount: "تحتاج إلى رد",
    waitingHint: "المحادثات التي تنتظر ردك في هذا المتجر.",
    listLabel: "قائمة المحادثات",
    emptyTitle: "لا توجد محادثات بعد.",
    emptyDetail: "ستظهر هنا أسئلة العملاء التي تصل عبر بوت المتجر، حتى لو لم يكن بوت الإشعارات مربوطًا.",
    emptyPage: "لا توجد محادثات أخرى في هذه الصفحة. ارجع إلى الأحدث لتحديث القائمة.",
    loading: "جارٍ التحميل…",
    loadError: "تعذّر تحميل المحادثات.",
    retry: "إعادة المحاولة",
    open: "فتح المحادثة",
    loadMore: "عرض محادثات أقدم",
    firstPage: "العودة إلى الأحدث",
    refresh: "تحديث",
    readOnly: "المتجر موقوف. يمكنك مراجعة المحادثات فقط، ولا يمكنك الرد أو تغيير الحالة.",
    disabledTitle: "المحادثات غير مفعّلة لهذا المتجر.",
    disabledDetail: "لم يفتح المشغّل هذه الميزة لهذا المتجر بعد. لا تظهر أي بيانات محادثات هنا.",
    dashboardNotices: "التنبيهات: داخل اللوحة فقط",
    recentNote: "الأحدث نشاطًا أولًا.",
    filters: "تصفية المحادثات",
    allThreads: "كل المحادثات",
    waitingThreads: "بانتظار ردك",
    noWaiting: "لا توجد محادثات تنتظر ردك الآن.",
    sortNote: "الترتيب: ما ينتظر ردك أولًا، ثم الأحدث نشاطًا.",
    latestLabel: "آخر رسالة",
    you: "أنت",
    contextLabel: "السياق",
    statusLabel: "حالة المحادثة",
    deliveryLabel: "التسليم",
    noRecipient: "لا يوجد مسار إشعار للتاجر. المحادثة محفوظة هنا ويمكنك الرد من لوحة التحكم.",
  },
  detail: {
    back: "العودة إلى المحادثات",
    buyer: "العميل",
    context: "السياق",
    status: "حالة المحادثة",
    lastActivity: "آخر نشاط",
    options: "خيارات المحادثة",
    historyTitle: "سجل المحادثة",
    historyHint: "يُعرض أحدث جزء أولًا، ويمكنك تحميل الرسائل الأقدم دون فقدان الترتيب.",
    noMessages: "لا توجد رسائل في هذه المحادثة.",
    loadOlder: "تحميل رسائل أقدم",
    olderLoading: "جارٍ التحميل…",
    refresh: "تحديث المحادثة",
    refreshing: "جارٍ التحديث…",
    latest: "أحدث الرسائل",
    channel: "بوت المتجر على تيليجرام",
    viewProduct: "عرض المنتج",
    viewOrder: "عرض الطلب",
    earlierReply: "رد على رسالة سابقة",
    historyUpdated: "تم تحديث المحادثة.",
    olderLoaded: "تم تحميل الرسائل الأقدم.",
    noOlder: "لا توجد رسائل أقدم",
    refreshError: "تعذّر تحديث المحادثة.",
    olderError: "تعذّر تحميل الرسائل الأقدم.",
    closed: "المحادثة مغلقة. أعد فتحها قبل إرسال رد جديد.",
    readOnly: "المتجر موقوف. العرض فقط، ولا يمكن الرد أو تغيير الحالة.",
  },
  status: {
    waiting_for_merchant: "تحتاج إلى رد",
    waiting_for_buyer: "بانتظار العميل",
    closed: "مغلقة",
  },
  context: {
    store: "استفسار عام عن المتجر",
    cart: "سلة المشتري",
    product: "منتج",
    order: "طلب",
    cartCount: "سلة المشتري · {{count}} منتج",
    shipping: "استفسار توصيل · سلة المشتري · {{count}} منتج",
  },
  delivery: {
    label: "حالة التسليم",
    pending: "في قائمة الإرسال",
    sent: "أُرسلت إلى تيليجرام",
    sentHint: "يعني أن تيليجرام أكد استلام الإرسال، وليس أن الشخص قرأ الرسالة.",
    failed: "لم تُسلَّم",
    unknown: "نتيجة التسليم غير معروفة",
    unknownHint: "قد يكون تيليجرام قد سلّم الرسالة رغم عدم وصول تأكيد. راجع المحادثة قبل إعادة الإرسال يدويًا.",
    retryAction: "إعادة محاولة التسليم",
    retryUnavailable: "لا يمكن إعادة محاولة تسليم هذا الرد الآن. حدّث المحادثة وراجع حالة التسليم.",
    retryUnconfirmed: "لم يصل تأكيد طلب إعادة المحاولة. حدّث المحادثة أولًا؛ إعادة هذا الطلب لا تنشئ ردًا جديدًا.",
    toMerchant: "إلى التاجر",
    toBuyer: "إلى العميل",
    failure: {
      no_route: "لا يوجد مسار تسليم متاح",
      blocked: "حظر المستلم البوت",
      route_revoked: "أُلغيت الموافقة على المسار",
      rejected: "رفض تيليجرام الإرسال",
      retry_exhausted: "استنفدت محاولات الإرسال",
      expired: "انتهت مهلة الإرسال",
      ambiguous: "انتهت المحاولة دون نتيجة مؤكدة",
    },
  },
  readiness: {
    title: "جاهزية مسار المحادثات",
    description: "أين ستصل إشعارات العملاء، وهل يمكن إرسال رد العميل من لوحة التحكم الآن. لا تعني «أُرسلت» أن العميل قرأ.",
    primary: "المسار الأساسي",
    dashboard: "لوحة التحكم فقط",
    notificationBot: "بوت الإشعارات",
    storeBot: "بوت المتجر (احتياطي)",
    storeFallback: "السماح ببوت المتجر كاحتياطي",
    consent: "الموافقة المسجّلة",
    tested: "اختبار المسار",
    yes: "نعم",
    no: "لا",
    status: {
      ready: "جاهز",
      disabled: "غير مفعّل",
      not_configured: "غير مُعدّ",
      inactive: "غير نشط",
      revoked: "أُلغيت الموافقة",
      stale: "تفعيل قديم",
      unpaired: "بانتظار الاقتران",
      untested: "بانتظار اختبار ناجح",
      fallback_off: "الاحتياطي غير مسموح",
      unavailable: "غير متاح",
    },
    buyerTitle: "مسار رد العميل",
    buyerReady: "جاهز عبر بوت المتجر الحالي.",
    buyerUnavailable: "غير جاهز. سيُحفظ الرد في السجل مع حالة تسليم فاشلة بدل ادعاء الإرسال.",
    deliveryHealth: "صحة التسليم في هذا المتجر",
    pending: "قيد الانتظار",
    sent: "مُرسل",
    failed: "فشل",
    unknown: "غير معروف",
    noRecipient: "لا يوجد مسار إشعار للتاجر الآن. المحادثات تبقى محفوظة، والرد من لوحة التحكم متاح ما دام مسار العميل جاهزًا.",
    openSettings: "فتح إعدادات تيليجرام",
    setupHint: "لاستقبال رسائل العملاء على تيليجرام، اربط أحد البوتين من إعدادات تيليجرام.",
    fallbackOffHint: "بوت المتجر لن يُستخدم كاحتياطي حتى تُسجّل الموافقة وتُفعّل سياسة الاحتياطي من إعدادات تيليجرام.",
  },
  composer: {
    label: "رد على العميل",
    placeholder: "اكتب ردك النصي هنا…",
    send: "إرسال الرد",
    sending: "جارٍ الإرسال…",
    reply: "الرد على هذه الرسالة",
    replyTo: "الرد على الرسالة",
    cancelReply: "إلغاء الرد على هذه الرسالة",
    closedNotice: "المحادثة مغلقة. أعد فتحها لإرسال رد.",
    reopenToReply: "إعادة فتح المحادثة",
    limitHint: "حتى 1500 حرف. يُحفظ النص كما هو ويُعرض كنص عادي.",
    empty: "اكتب نص الرد أولًا.",
    saved: "تم حفظ الرد.",
    savedPending: "تم حفظ الرد، وهو في انتظار اكتمال التسليم.",
    savedFailed: "تم حفظ الرد، لكن تعذّر تسليمه. راجع حالة التسليم.",
    savedUnknown: "تم حفظ الرد، لكن نتيجة التسليم غير معروفة. لا تُعد الإرسال دون مراجعة.",
    savedNoRoute: "تم حفظ الرد، ولا يوجد مسار تسليم للعميل الآن.",
  },
  actions: {
    close: "إغلاق المحادثة",
    closing: "جارٍ الإغلاق…",
    reopen: "إعادة فتح المحادثة",
    reopening: "جارٍ إعادة الفتح…",
    closedNotice: "تم إغلاق المحادثة.",
    reopenedNotice: "تمت إعادة فتح المحادثة.",
  },
  errors: {
    forbidden: "لا تملك صلاحية الوصول إلى هذه المحادثة.",
    not_found: "المحادثة غير موجودة أو غير متاحة لهذا المتجر.",
    invalid_input: "البيانات غير صالحة. راجع النص وحاول مرة أخرى.",
    stale_revision: "تغيّرت المحادثة منذ فتحها. حدّث الصفحة قبل المحاولة مرة أخرى.",
    conflict: "تعارضت العملية مع تغيير آخر. حدّث المحادثة وتحقق من الحالة.",
    rate_limited: "تم إرسال رسائل كثيرة خلال دقيقة. انتظر قليلًا ثم أعد المحاولة.",
    store_suspended: "المتجر موقوف، لذلك لا يمكن حفظ رد أو تغيير الحالة.",
    store_inactive: "المتجر غير نشط بعد، ولا يمكن تغيير المحادثة.",
    offline_before_send: "أنت غير متصل. لم يُرسل التغيير. يمكنك إرساله عند عودة الاتصال.",
    network: "تعذّر الوصول إلى الخادم. بقي نصك محفوظًا في النموذج؛ أعد المحاولة.",
    text_required: "اكتب نص الرد أولًا.",
    csrf_rejected: "انتهت صلاحية الجلسة الأمنية. حدّث الصفحة وسجّل الدخول مرة أخرى.",
    origin_rejected: "رُفض الطلب من مصدر غير موثوق.",
    internal: "حدث خطأ غير متوقع. حاول مرة أخرى.",
  },
};

const en: ConversationsCopy = {
  stagingDashboardOnly: "Staging test. Replies are saved here only and are not sent on Telegram.",
  viewerReadOnly: "Your access is read only. You can review messages but cannot reply or change their status.",
  draftReadOnly: "Your store is being set up. You can read conversations now and reply once the store is active.",
  inbox: {
    title: "Conversations",
    description: "Customer questions and your replies in one place. Threads waiting for you come first.",
    waitingCount: "Needs reply",
    waitingHint: "Threads waiting for your reply across this store.",
    listLabel: "Conversation list",
    emptyTitle: "No conversations yet.",
    emptyDetail: "Customer questions from the store bot appear here, even when no merchant notification bot is connected.",
    emptyPage: "There are no more conversations on this page. Return to the newest page for an updated list.",
    loading: "Loading…",
    loadError: "Couldn’t load conversations.",
    retry: "Try again",
    open: "Open conversation",
    loadMore: "Load older conversations",
    firstPage: "Back to newest",
    refresh: "Refresh",
    readOnly: "The store is suspended. You can review conversations, but cannot reply or change status.",
    disabledTitle: "Conversations are not enabled for this store.",
    disabledDetail: "The operator has not enabled this feature for this store yet. No conversation data is shown here.",
    dashboardNotices: "Notifications: dashboard only",
    recentNote: "Most recently active first.",
    filters: "Conversation filters",
    allThreads: "All conversations",
    waitingThreads: "Waiting for your reply",
    noWaiting: "No conversations are waiting for your reply.",
    sortNote: "Order: waiting for you first, then most recent activity.",
    latestLabel: "Last message",
    you: "You",
    contextLabel: "Context",
    statusLabel: "Conversation status",
    deliveryLabel: "Delivery",
    noRecipient: "No merchant notification route is available. The conversation stays here and you can still reply from the dashboard.",
  },
  detail: {
    back: "Back to conversations",
    buyer: "Customer",
    context: "Context",
    status: "Conversation status",
    lastActivity: "Last activity",
    options: "Conversation options",
    historyTitle: "Conversation history",
    historyHint: "The newest page loads first. Older messages can be loaded without losing chronological order.",
    noMessages: "This conversation has no messages.",
    loadOlder: "Load older messages",
    olderLoading: "Loading…",
    refresh: "Refresh conversation",
    refreshing: "Refreshing…",
    latest: "Latest messages",
    channel: "Telegram store bot",
    viewProduct: "View product",
    viewOrder: "View order",
    earlierReply: "Reply to an earlier message",
    historyUpdated: "Conversation refreshed.",
    olderLoaded: "Older messages loaded.",
    noOlder: "No older messages",
    refreshError: "Couldn’t refresh the conversation.",
    olderError: "Couldn’t load older messages.",
    closed: "This conversation is closed. Reopen it before sending a new reply.",
    readOnly: "The store is suspended. Review only; replies and status changes are disabled.",
  },
  status: {
    waiting_for_merchant: "Needs reply",
    waiting_for_buyer: "Waiting for customer",
    closed: "Closed",
  },
  context: {
    store: "General store inquiry",
    cart: "Customer cart",
    product: "Product",
    order: "Order",
    cartCount: "Customer cart · {{count}} item(s)",
    shipping: "Shipping inquiry · Customer cart · {{count}} item(s)",
  },
  delivery: {
    label: "Delivery status",
    pending: "Queued",
    sent: "Sent to Telegram",
    sentHint: "Telegram accepted the send. This does not mean the person read it.",
    failed: "Not delivered",
    unknown: "Delivery result unknown",
    unknownHint: "Telegram may have delivered this even though no confirmation arrived. Review before manually resending.",
    retryAction: "Retry delivery",
    retryUnavailable: "This reply cannot be retried now. Refresh the conversation to check its delivery.",
    retryUnconfirmed: "The retry request wasn’t confirmed. Refresh this conversation first; repeating the same request won’t create a new reply.",
    toMerchant: "To merchant",
    toBuyer: "To customer",
    failure: {
      no_route: "No delivery route is available",
      blocked: "The recipient blocked the bot",
      route_revoked: "The route consent was revoked",
      rejected: "Telegram rejected the send",
      retry_exhausted: "Delivery attempts were exhausted",
      expired: "The delivery window expired",
      ambiguous: "The attempt ended without a confirmed result",
    },
  },
  readiness: {
    title: "Conversation route readiness",
    description: "Where customer alerts would go, and whether a customer reply can be sent from the dashboard now. Sent does not mean read.",
    primary: "Primary route",
    dashboard: "Dashboard only",
    notificationBot: "Notification bot",
    storeBot: "Store bot (fallback)",
    storeFallback: "Store bot fallback consent",
    consent: "Recorded consent",
    tested: "Route test",
    yes: "Yes",
    no: "No",
    status: {
      ready: "Ready",
      disabled: "Disabled",
      not_configured: "Not configured",
      inactive: "Inactive",
      revoked: "Consent revoked",
      stale: "Old activation",
      unpaired: "Waiting for pairing",
      untested: "Waiting for a successful test",
      fallback_off: "Fallback not allowed",
      unavailable: "Unavailable",
    },
    buyerTitle: "Customer reply route",
    buyerReady: "Ready through the current store bot.",
    buyerUnavailable: "Not ready. A reply is saved in the transcript with a visible failed delivery instead of claiming a send.",
    deliveryHealth: "Delivery health in this store",
    pending: "Pending",
    sent: "Sent",
    failed: "Failed",
    unknown: "Unknown",
    noRecipient: "No merchant notification route is available right now. Conversations remain saved, and dashboard replies work while the customer route is ready.",
    openSettings: "Open Telegram settings",
    setupHint: "To receive customer messages in Telegram, pair a bot in Telegram settings.",
    fallbackOffHint: "The store bot will not be used as fallback until consent and the fallback policy are recorded in Telegram settings.",
  },
  composer: {
    label: "Reply to customer",
    placeholder: "Write your text reply here…",
    send: "Send reply",
    sending: "Sending…",
    reply: "Reply to this message",
    replyTo: "Replying to message",
    cancelReply: "Cancel reply to this message",
    closedNotice: "This conversation is closed. Reopen it to send a reply.",
    reopenToReply: "Reopen conversation",
    limitHint: "Up to 1,500 characters. Text is stored as-is and rendered as plain text.",
    empty: "Write a reply first.",
    saved: "Reply saved.",
    savedPending: "Reply saved and waiting for delivery.",
    savedFailed: "Reply saved, but delivery failed. Check delivery status.",
    savedUnknown: "Reply saved, but the delivery result is unknown. Do not resend without reviewing.",
    savedNoRoute: "Reply saved, but there is no customer delivery route right now.",
  },
  actions: {
    close: "Close conversation",
    closing: "Closing…",
    reopen: "Reopen conversation",
    reopening: "Reopening…",
    closedNotice: "Conversation closed.",
    reopenedNotice: "Conversation reopened.",
  },
  errors: {
    forbidden: "You do not have access to this conversation.",
    not_found: "This conversation does not exist or is not available to this store.",
    invalid_input: "The request is invalid. Check the text and try again.",
    stale_revision: "The conversation changed after you opened it. Refresh before trying again.",
    conflict: "The action conflicted with another change. Refresh and check the conversation state.",
    rate_limited: "Too many messages in one minute. Wait a moment and try again.",
    store_suspended: "The store is suspended, so replies and status changes cannot be saved.",
    store_inactive: "The store is not active yet, so the conversation cannot be changed.",
    offline_before_send: "You’re offline. No change was sent. Try again when connected.",
    network: "The server could not be reached. Your draft remains in the form; try again.",
    text_required: "Write a reply first.",
    csrf_rejected: "The security session expired. Refresh and sign in again.",
    origin_rejected: "The request came from an untrusted origin.",
    internal: "Something went wrong. Try again.",
  },
};

export const conversationsCopy: Record<Locale, ConversationsCopy> = { ar, en };
