import type { Locale } from "./locale";
import type { ErrorCode } from "@/shared/error-codes";

type StoreStatus = "draft" | "active" | "suspended";
type MemberRole = "owner" | "member";
type InvitationStatus = "pending" | "expired" | "used" | "revoked";

export type IdentityCopy = {
  common: {
    brand: string;
    language: string;
    signIn: string;
    signOut: string;
    adminConsole: string;
    merchantHome: string;
    loading: string;
    copy: string;
    copied: string;
    copyFailed: string;
  };
  login: {
    title: string;
    description: string;
    email: string;
    password: string;
    submit: string;
    submitting: string;
    invitationOnly: string;
  };
  app: {
    title: string;
    description: string;
    stores: string;
    emptyTitle: string;
    emptyBody: string;
    readOnly: string;
    role: string;
  };
  admin: {
    title: string;
    description: string;
    stores: string;
    emptyStores: string;
    createTitle: string;
    storeName: string;
    create: string;
    creating: string;
    view: string;
    next: string;
    previous: string;
    storeTitle: string;
    status: string;
    invitations: string;
    noInvitations: string;
    inviteTitle: string;
    inviteEmail: string;
    inviteRole: string;
    inviteTtl: string;
    sendInvite: string;
    sending: string;
    linkTitle: string;
    linkWarning: string;
    revoke: string;
    revoking: string;
    replace: string;
    replacing: string;
    confirmReplace: string;
    replaceReady: string;
    refresh: string;
    members: string;
    noMembers: string;
    disable: string;
    disabling: string;
    disabled: string;
    replayed: string;
    created: string;
    createdNotice: string;
    operations: string;
    owner: string;
    ownerLinked: string;
    ownerMissing: string;
    pendingInvitations: string;
    noPendingInvitations: string;
    storefrontBot: string;
    notificationBot: string;
    subscription: string;
    subscriptionUnavailable: string;
    subscriptionNote: string;
    nextStep: string;
    nextAwaitingAcceptance: string;
    nextInviteOwner: string;
    nextFinishSetup: string;
    nextConnectStoreBot: string;
    nextReady: string;
    nextSuspended: string;
    createdAt: string;
    loading: string;
    errorTitle: string;
    errorBody: string;
    retry: string;
    confirmRevoke: string;
    confirmDisable: string;
  };
  invite: {
    title: string;
    description: string;
    missingToken: string;
    checking: string;
    invalid: string;
    store: string;
    email: string;
    expires: string;
    newPassword: string;
    existingPassword: string;
    confirmPassword: string;
    accept: string;
    accepting: string;
    passwordMismatch: string;
  };
  labels: {
    storeStatus: Record<StoreStatus, string>;
    role: Record<MemberRole, string>;
    invitationStatus: Record<InvitationStatus, string>;
    membershipStatus: Record<"active" | "revoked", string>;
    storefrontBotStatus: Record<"active" | "linking" | "suspended" | "none", string>;
    notificationBotStatus: Record<"active" | "linking" | "revoked" | "none", string>;
    ttl: Record<"24" | "72" | "168", string>;
  };
  /** Server error codes plus the client-only `network` (no response received). */
  errors: Record<ErrorCode | "network", string>;
};

const ar: IdentityCopy = {
  common: {
    brand: "نكمل",
    language: "English",
    signIn: "تسجيل الدخول",
    signOut: "تسجيل الخروج",
    adminConsole: "لوحة المنصة",
    merchantHome: "لوحة التاجر",
    loading: "جارٍ التحميل…",
    copy: "نسخ",
    copied: "تم النسخ",
    copyFailed: "تعذر النسخ",
  },
  login: {
    title: "دخول الفريق",
    description: "الدخول متاح للفريق المدعو فقط. لا يوجد تسجيل عام.",
    email: "البريد الإلكتروني",
    password: "كلمة المرور",
    submit: "تسجيل الدخول",
    submitting: "جارٍ تسجيل الدخول…",
    invitationOnly: "لست مدعوًا؟ تواصل مع مدير المنصة.",
  },
  app: {
    title: "متاجرك",
    description: "هذه المساحة تعرض المتاجر المرتبطة بحسابك وصلاحياتك الحالية.",
    stores: "المتاجر",
    emptyTitle: "لا يوجد متجر مرتبط بعد",
    emptyBody: "سيظهر متجرك هنا بعد قبول الدعوة من مدير المنصة.",
    readOnly: "قراءة فقط",
    role: "الدور",
  },
  admin: {
    title: "لوحة المنصة",
    description: "إنشاء مسودة متجر وإدارة دعوات التاجر.",
    stores: "المتاجر",
    emptyStores: "لا توجد متاجر بعد.",
    createTitle: "مسودة متجر جديدة",
    storeName: "اسم المتجر",
    create: "إنشاء مسودة",
    creating: "جارٍ الإنشاء…",
    view: "فتح",
    next: "التالي",
    previous: "السابق",
    storeTitle: "تفاصيل المتجر",
    status: "الحالة",
    invitations: "الدعوات",
    noInvitations: "لا توجد دعوات.",
    inviteTitle: "دعوة تاجر",
    inviteEmail: "بريد التاجر",
    inviteRole: "الدور",
    inviteTtl: "صلاحية الدعوة",
    sendInvite: "إنشاء دعوة",
    sending: "جارٍ إنشاء الدعوة…",
    linkTitle: "رابط الدعوة",
    linkWarning: "يظهر هذا الرابط مرة واحدة فقط. شاركه مع التاجر مباشرة. لإصدار رابط جديد استخدم «رابط بديل» ثم أنشئ الدعوة.",
    revoke: "إلغاء",
    revoking: "جارٍ الإلغاء…",
    replace: "رابط بديل",
    replacing: "جارٍ الإلغاء…",
    confirmReplace: "سيُلغى رابط الدعوة الحالي. بعد الإلغاء اضغط «إنشاء دعوة» للحصول على رابط جديد. هل تريد المتابعة؟",
    replaceReady: "أُلغي الرابط السابق. اضغط «إنشاء دعوة» لإصدار رابط جديد لهذا البريد.",
    refresh: "تحديث الحالة",
    members: "الأعضاء",
    noMembers: "لا يوجد أعضاء بعد.",
    disable: "تعطيل الحساب",
    disabling: "جارٍ التعطيل…",
    disabled: "معطّل",
    replayed: "سبق إنشاء هذه الدعوة. ألغِها ثم أنشئ دعوة جديدة للحصول على رابط.",
    created: "أُنشئت مسودة المتجر.",
    createdNotice: "أُنشئت المسودة. أضف بريد التاجر لإصدار أول دعوة.",
    operations: "حالة التشغيل",
    owner: "المالك",
    ownerLinked: "مرتبط",
    ownerMissing: "لا يوجد مالك بعد",
    pendingInvitations: "بانتظار القبول",
    noPendingInvitations: "لا توجد دعوات معلقة",
    storefrontBot: "بوت المتجر",
    notificationBot: "بوت الإشعارات",
    subscription: "الاشتراك",
    subscriptionUnavailable: "غير متاح في هذه المرحلة",
    subscriptionNote: "لا توجد دورة اشتراك أو بيانات فوترة في هذه المرحلة.",
    nextStep: "الخطوة التالية",
    nextAwaitingAcceptance: "الدعوة جاهزة. شارك الرابط وانتظر قبول التاجر.",
    nextInviteOwner: "ابدأ بدعوة مالك المتجر من النموذج.",
    nextFinishSetup: "انضم المالك. أكمل بيانات المتجر وانشر أول منتج من لوحة التاجر.",
    nextConnectStoreBot: "المتجر نشط. اطلب من التاجر ربط بوت المتجر من إعدادات تيليجرام.",
    nextReady: "المتجر نشط وبوت المتجر متصل.",
    nextSuspended: "المتجر موقوف. تتطلب إعادة التنشيط قرارًا إداريًا خارج هذه الشاشة.",
    createdAt: "أُنشئ في",
    loading: "جارٍ تحميل لوحة المنصة…",
    errorTitle: "تعذر تحميل لوحة المنصة",
    errorBody: "لم نتمكن من جلب بيانات المتاجر. أعد المحاولة.",
    retry: "إعادة المحاولة",
    confirmRevoke: "هل تريد إلغاء هذه الدعوة؟",
    confirmDisable: "هل تريد تعطيل هذا الحساب وإبطال جلساته؟",
  },
  invite: {
    title: "قبول الدعوة",
    description: "أنشئ حسابك أو استخدم كلمة المرور الحالية للانضمام إلى المتجر.",
    missingToken: "رابط الدعوة غير مكتمل. اطلب رابطًا جديدًا من مدير المنصة.",
    checking: "جارٍ التحقق من الدعوة…",
    invalid: "هذا الرابط غير صالح.",
    store: "المتجر",
    email: "البريد الإلكتروني",
    expires: "تنتهي الدعوة",
    newPassword: "كلمة مرور جديدة",
    existingPassword: "كلمة المرور الحالية",
    confirmPassword: "تأكيد كلمة المرور",
    accept: "قبول الدعوة",
    accepting: "جارٍ قبول الدعوة…",
    passwordMismatch: "كلمتا المرور غير متطابقتين.",
  },
  labels: {
    storeStatus: {
      draft: "مسودة",
      active: "نشط",
      suspended: "موقوف",
    },
    role: {
      owner: "مالك",
      member: "عضو",
    },
    invitationStatus: {
      pending: "بانتظار القبول",
      expired: "منتهية",
      used: "مقبولة",
      revoked: "ملغاة",
    },
    membershipStatus: {
      active: "نشط",
      revoked: "ملغى",
    },
    storefrontBotStatus: {
      active: "متصل",
      linking: "قيد الربط",
      suspended: "موقوف",
      none: "غير متصل",
    },
    notificationBotStatus: {
      active: "مفعّل",
      linking: "قيد الربط",
      revoked: "موقوف",
      none: "غير مربوط",
    },
    ttl: {
      "24": "24 ساعة",
      "72": "3 أيام",
      "168": "7 أيام",
    },
  },
  errors: {
    invalid_input: "بعض الحقول غير صالحة. راجعها ثم أعد المحاولة.",
    invalid_credentials: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
    account_disabled: "هذا الحساب معطّل.",
    forbidden: "ليست لديك صلاحية لهذا الإجراء.",
    csrf_rejected: "انتهت صلاحية النموذج. أعد تحميل الصفحة.",
    origin_rejected: "تعذر التحقق من مصدر الطلب. أعد تحميل الصفحة.",
    rate_limited: "محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.",
    invitation_invalid: "رابط الدعوة غير صالح.",
    invitation_expired: "انتهت صلاحية الدعوة. اطلب دعوة جديدة.",
    invitation_revoked: "أُلغيت هذه الدعوة.",
    invitation_used: "استُخدمت هذه الدعوة بالفعل.",
    membership_exists: "هذا الحساب عضو في المتجر بالفعل.",
    store_inactive: "المتجر غير نشط بعد.",
    store_suspended: "المتجر موقوف ويمكن القراءة فقط.",
    membership_revoked: "ألغيت صلاحيتك على هذا المتجر.",
    not_found: "العنصر المطلوب غير موجود.",
    admin_exists: "يوجد مدير منصة بالفعل.",
    email_taken: "هذا البريد مستخدم بالفعل.",
    last_admin: "لا يمكن تعطيل آخر مدير منصة.",
    cannot_disable_self: "لا يمكنك تعطيل حسابك بنفسك.",
    conflict: "حدث تعارض. أعد المحاولة.",
    stale_revision: "عُدّل هذا العنصر من مكان آخر. أعد تحميل الصفحة ثم أعد المحاولة.",
    slug_taken: "هذا الرابط مستخدم بالفعل في المتجر. اختر رابطًا آخر.",
    category_disabled: "لا يمكن نشر منتج داخل قسم معطّل.",
    product_archived: "هذا المنتج مؤرشف. أعد نشره قبل تعديله.",
    media_invalid: "الملف غير صالح. استخدم صورة PNG أو JPEG أو WebP بحجم مناسب.",
    upload_disabled: "رفع الصور غير مفعّل في هذه البيئة بعد.",
    channel_already_connected: "هذا المتجر مرتبط ببوت بالفعل.",
    channel_link_expired: "انتهت صلاحية محاولة ربط البوت. أنشئ محاولة جديدة.",
    channel_link_pending: "لم يبدأ حساب تيليجرام المحاولة بعد. افتح الرابط من تيليجرام ثم أعد المحاولة.",
    channel_link_ambiguous: "استُخدمت محاولة الربط من أكثر من حساب. أنشئ محاولة جديدة.",
    channel_bot_taken: "هذا البوت مرتبط بمتجر آخر بالفعل.",
    channel_webhook_conflict: "هذا البوت متصل بخدمة أخرى. اختر بوتًا مخصصًا لهذا المتجر.",
    channel_provider_error: "تعذر التحقق من البوت لدى تيليجرام. أعد المحاولة.",
    channel_provider_config: "ربط البوت غير مهيأ في هذه البيئة.",
    linking_disabled: "ربط البوت غير مفعّل في هذه البيئة بعد.",
    notification_bot_disabled: "إعداد بوت الإشعارات غير مفعّل في هذه البيئة بعد.",
    notification_scheduler_disabled: "جدولة الإشعارات غير مفعّلة في هذه البيئة بعد.",
    notification_bot_already_active: "بوت الإشعارات مفعّل بالفعل لهذا المتجر.",
    notification_bot_inactive: "بوت الإشعارات غير مفعّل. اربطه وأكده أولًا.",
    notification_bot_link_expired: "انتهت صلاحية محاولة ربط بوت الإشعارات. أنشئ محاولة جديدة.",
    notification_bot_link_pending: "لم يصل إثبات المحادثة الخاصة بعد. افتح الرابط من حساب التاجر ثم أعد المحاولة.",
    notification_bot_link_ambiguous: "استُخدمت محاولة بوت الإشعارات من أكثر من حساب. أنشئ محاولة جديدة.",
    notification_bot_taken: "بوت الإشعارات مستخدم بالفعل لمتجر أو قناة أخرى.",
    notification_webhook_conflict: "هذا البوت متصل بخدمة أخرى. اختر بوتًا مخصصًا للإشعارات.",
    notification_provider_error: "تعذر التحقق من بوت الإشعارات لدى تيليجرام. أعد المحاولة.",
    notification_already_sent: "تم إرسال هذا الإشعار بالفعل ولا يمكن إعادته.",
    notification_delivery_busy: "الإشعار قيد الإرسال الآن. أعد المحاولة بعد قليل.",
    notification_recovery_not_allowed: "لا يمكن إعادة هذا الإشعار في حالته الحالية.",
    notification_target_inactive: "قناة إشعارات المتجر غير مفعّلة. اربط بوت الإشعارات أولًا.",
    cart_empty: "السلة فارغة. أضف منتجًا قبل المتابعة.",
    cart_unavailable: "أحد منتجات السلة لم يعد متاحًا. راجع السلة.",
    checkout_incomplete: "أكمل بيانات الطلب أولًا.",
    checkout_stale: "تغيّر السعر أو الشحن أو الطلب. راجع الطلب من جديد.",
    out_of_stock: "الكمية المطلوبة لم تعد متوفرة.",
    zone_unavailable: "منطقة الشحن المختارة لم تعد متاحة.",
    order_state_invalid: "لا يمكن تنفيذ هذا الإجراء في حالة الطلب الحالية.",
    order_stock_conflict: "تعارض في حجز المخزون. أعد تحميل الطلب وراجعه.",
    order_return_not_allowed: "لا يمكن إعادة المخزون لهذا الطلب في حالته الحالية.",
    payment_verification_required: "يجب التحقق من التحويل قبل شحن الطلب.",
    payment_method_unavailable: "طريقة الدفع اليدوي غير متاحة لهذا المتجر.",
    payment_not_allowed: "لا يمكن تنفيذ خطوة الدفع لهذا الطلب الآن.",
    payment_sender_phone_required: "أرسل رقم هاتف المُرسل أولًا.",
    payment_already_submitted: "أُرسل إثبات التحويل بالفعل وينتظر المراجعة.",
    payment_already_verified: "تم التحقق من تحويل هذا الطلب بالفعل.",
    payment_already_reviewed: "تمت مراجعة إثبات التحويل بالفعل.",
    payment_not_reviewable: "لا يمكن مراجعة إثبات التحويل في حالة الطلب الحالية.",
    payment_review_required: "راجع إثبات التحويل أولًا؛ استخدم رفض التحويل لإلغاء الطلب.",
    payment_evidence_duplicate: "يوجد إثبات تحويل مكرر لهذا الطلب.",
    payment_verified_cancel_not_allowed: "لا يمكن إلغاء طلب تم التحقق من تحويله؛ يلزم مسار رد المبلغ.",
    payment_expired: "انتهت مهلة التحويل قبل التحقق. لا يمكن تأكيده من هذه الشاشة.",
    webhook_unauthorized: "طلب تيليجرام غير مصرح.",
    webhook_invalid: "طلب تيليجرام غير صالح.",
    internal: "حدث خطأ غير متوقع. أعد المحاولة لاحقًا.",
    network: "تعذّر الاتصال بالخادم. تحقّق من اتصالك بالإنترنت ثم أعد المحاولة؛ ما أدخلته محفوظ في النموذج.",
  },
};

const en: IdentityCopy = {
  common: {
    brand: "Nokmel",
    language: "العربية",
    signIn: "Sign in",
    signOut: "Sign out",
    adminConsole: "Admin console",
    merchantHome: "Merchant dashboard",
    loading: "Loading…",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Could not copy",
  },
  login: {
    title: "Team sign in",
    description: "Access is limited to invited team members. Public signup is closed.",
    email: "Email",
    password: "Password",
    submit: "Sign in",
    submitting: "Signing in…",
    invitationOnly: "Not invited? Contact the platform admin.",
  },
  app: {
    title: "Your stores",
    description: "This dashboard shows the stores linked to your account and your current access.",
    stores: "Stores",
    emptyTitle: "No store linked yet",
    emptyBody: "Your store will appear here after you accept the platform admin invitation.",
    readOnly: "Read only",
    role: "Role",
  },
  admin: {
    title: "Platform admin",
    description: "Create draft stores and manage merchant invitations.",
    stores: "Stores",
    emptyStores: "No stores yet.",
    createTitle: "New draft store",
    storeName: "Store name",
    create: "Create draft",
    creating: "Creating…",
    view: "Open",
    next: "Next",
    previous: "Previous",
    storeTitle: "Store details",
    status: "Status",
    invitations: "Invitations",
    noInvitations: "No invitations yet.",
    inviteTitle: "Invite a merchant",
    inviteEmail: "Merchant email",
    inviteRole: "Role",
    inviteTtl: "Invitation validity",
    sendInvite: "Create invitation",
    sending: "Creating invitation…",
    linkTitle: "Invitation link",
    linkWarning: "This link is shown once. Share it directly with the merchant. To issue a new link, use “Replace link” and create the invitation again.",
    revoke: "Revoke",
    revoking: "Revoking…",
    replace: "Replace link",
    replacing: "Revoking…",
    confirmReplace: "The current invitation link will be revoked. Then press “Create invitation” to issue a new link. Continue?",
    replaceReady: "The previous link was revoked. Press “Create invitation” to issue a new link for this email.",
    refresh: "Refresh status",
    members: "Members",
    noMembers: "No members yet.",
    disable: "Disable account",
    disabling: "Disabling…",
    disabled: "Disabled",
    replayed: "This invitation was created earlier. Revoke it and create a new invitation to get a fresh link.",
    created: "Draft store created.",
    createdNotice: "Draft store created. Add the merchant email to issue the first invitation.",
    operations: "Operations",
    owner: "Owner",
    ownerLinked: "Linked",
    ownerMissing: "No owner yet",
    pendingInvitations: "awaiting acceptance",
    noPendingInvitations: "No pending invitations",
    storefrontBot: "Storefront bot",
    notificationBot: "Notification bot",
    subscription: "Subscription",
    subscriptionUnavailable: "Not available in this phase",
    subscriptionNote: "No subscription lifecycle or billing data exists in this phase.",
    nextStep: "Next step",
    nextAwaitingAcceptance: "The invitation is ready. Share the link and wait for the merchant to accept.",
    nextInviteOwner: "Start by inviting the store owner from the form.",
    nextFinishSetup: "The owner joined. Finish the store setup and publish the first product from the merchant dashboard.",
    nextConnectStoreBot: "The store is active. Ask the merchant to connect the storefront bot from Telegram settings.",
    nextReady: "The store is active and the storefront bot is connected.",
    nextSuspended: "The store is suspended. Reactivation requires an admin decision outside this screen.",
    createdAt: "Created",
    loading: "Loading platform admin…",
    errorTitle: "Could not load the platform admin",
    errorBody: "Store data could not be loaded. Try again.",
    retry: "Try again",
    confirmRevoke: "Revoke this invitation?",
    confirmDisable: "Disable this account and revoke its sessions?",
  },
  invite: {
    title: "Accept invitation",
    description: "Create your account or use your existing password to join the store.",
    missingToken: "The invitation link is incomplete. Ask the platform admin for a new link.",
    checking: "Checking invitation…",
    invalid: "This link is not valid.",
    store: "Store",
    email: "Email",
    expires: "Invitation expires",
    newPassword: "New password",
    existingPassword: "Current password",
    confirmPassword: "Confirm password",
    accept: "Accept invitation",
    accepting: "Accepting invitation…",
    passwordMismatch: "Passwords do not match.",
  },
  labels: {
    storeStatus: {
      draft: "Draft",
      active: "Active",
      suspended: "Suspended",
    },
    role: {
      owner: "Owner",
      member: "Member",
    },
    invitationStatus: {
      pending: "Awaiting acceptance",
      expired: "Expired",
      used: "Accepted",
      revoked: "Revoked",
    },
    membershipStatus: {
      active: "Active",
      revoked: "Revoked",
    },
    storefrontBotStatus: {
      active: "Connected",
      linking: "Linking",
      suspended: "Suspended",
      none: "Not connected",
    },
    notificationBotStatus: {
      active: "Active",
      linking: "Linking",
      revoked: "Suspended",
      none: "Not connected",
    },
    ttl: {
      "24": "24 hours",
      "72": "3 days",
      "168": "7 days",
    },
  },
  errors: {
    invalid_input: "Some fields are invalid. Review them and try again.",
    invalid_credentials: "The email or password is incorrect.",
    account_disabled: "This account is disabled.",
    forbidden: "You do not have permission for this action.",
    csrf_rejected: "The form expired. Reload the page.",
    origin_rejected: "The request origin could not be verified. Reload the page.",
    rate_limited: "Too many attempts. Wait a moment and try again.",
    invitation_invalid: "This invitation link is not valid.",
    invitation_expired: "This invitation expired. Ask for a new invitation.",
    invitation_revoked: "This invitation was revoked.",
    invitation_used: "This invitation was already used.",
    membership_exists: "This account already belongs to the store.",
    store_inactive: "The store is not active yet.",
    store_suspended: "The store is suspended and read only.",
    membership_revoked: "Your access to this store was revoked.",
    not_found: "The requested item was not found.",
    admin_exists: "A platform admin already exists.",
    email_taken: "This email is already in use.",
    last_admin: "The last platform admin cannot be disabled.",
    cannot_disable_self: "You cannot disable your own account.",
    conflict: "A conflict occurred. Try again.",
    stale_revision: "This item was changed elsewhere. Reload the page and try again.",
    slug_taken: "This link is already used in the store. Choose another.",
    category_disabled: "A product cannot be published in a disabled category.",
    product_archived: "This product is archived. Publish it again before editing.",
    media_invalid: "The file is invalid. Use a PNG, JPEG or WebP image within the size limit.",
    upload_disabled: "Image uploads are not enabled in this environment yet.",
    channel_already_connected: "This store already has a connected bot.",
    channel_link_expired: "The bot link attempt expired. Start a new attempt.",
    channel_link_pending: "The Telegram account has not started the attempt yet. Open the link in Telegram and try again.",
    channel_link_ambiguous: "More than one Telegram account used this link attempt. Start a new attempt.",
    channel_bot_taken: "This bot is already connected to another store.",
    channel_webhook_conflict: "This bot is connected to another service. Choose a bot dedicated to this store.",
    channel_provider_error: "Telegram could not verify the bot. Try again.",
    channel_provider_config: "Bot linking is not configured in this environment.",
    linking_disabled: "Bot linking is not enabled in this environment yet.",
    notification_bot_disabled: "Notification bot setup is not enabled in this environment yet.",
    notification_scheduler_disabled: "Notification scheduling is not enabled in this environment yet.",
    notification_bot_already_active: "The notification bot is already active for this store.",
    notification_bot_inactive: "The notification bot is not active. Connect and confirm it first.",
    notification_bot_link_expired: "The notification bot link attempt expired. Start a new attempt.",
    notification_bot_link_pending: "The private-chat proof has not arrived yet. Open the link from the merchant account and try again.",
    notification_bot_link_ambiguous: "More than one account used the notification bot attempt. Start a new attempt.",
    notification_bot_taken: "The notification bot is already used by another store or channel.",
    notification_webhook_conflict: "This bot is connected to another service. Choose a bot dedicated to notifications.",
    notification_provider_error: "Telegram could not verify the notification bot. Try again.",
    notification_already_sent: "This notification was already sent and cannot be retried.",
    notification_delivery_busy: "The notification is being delivered now. Try again shortly.",
    notification_recovery_not_allowed: "This notification cannot be retried in its current state.",
    notification_target_inactive: "The store notification target is inactive. Connect the notification bot first.",
    cart_empty: "Your cart is empty. Add a product before continuing.",
    cart_unavailable: "A cart product is no longer available. Review your cart.",
    checkout_incomplete: "Complete the order details first.",
    checkout_stale: "The price, shipping or order changed. Review the order again.",
    out_of_stock: "The requested quantity is no longer available.",
    zone_unavailable: "The selected shipping zone is no longer available.",
    order_state_invalid: "This action is not allowed in the current order state.",
    order_stock_conflict: "The stock reservation conflicted. Reload the order and review it.",
    order_return_not_allowed: "Stock cannot be returned for this order in its current state.",
    payment_verification_required: "Verify the transfer before shipping this order.",
    payment_method_unavailable: "The manual payment method is not available for this store.",
    payment_not_allowed: "The payment step is not allowed for this order now.",
    payment_sender_phone_required: "Send the sender phone number first.",
    payment_already_submitted: "Transfer proof was already submitted and is waiting for review.",
    payment_already_verified: "The transfer for this order is already verified.",
    payment_already_reviewed: "The transfer proof was already reviewed.",
    payment_not_reviewable: "The transfer proof cannot be reviewed in the current order state.",
    payment_review_required: "Review the transfer proof first; use transfer rejection to cancel the order.",
    payment_evidence_duplicate: "Duplicate transfer proof exists for this order.",
    payment_verified_cancel_not_allowed: "A verified transfer order cannot be cancelled; a refund path is required.",
    payment_expired: "The transfer deadline passed before verification. It cannot be verified from this screen.",
    webhook_unauthorized: "The Telegram request was not authorized.",
    webhook_invalid: "The Telegram request was invalid.",
    internal: "An unexpected error occurred. Try again later.",
    network: "Couldn't reach the server. Check your internet connection and try again; what you entered is still in the form.",
  },
};

export const identityCopy: Record<Locale, IdentityCopy> = { ar, en };
