import type { Locale } from "./locale";
import type { ErrorCode } from "@/shared/error-codes";

type StoreStatus = "draft" | "active" | "suspended";
type MemberRole = "owner" | "member" | "viewer";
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
  founderLogin: {
    title: string;
    description: string;
  };
  app: {
    title: string;
    description: string;
    stores: string;
    emptyTitle: string;
    emptyBody: string;
    readOnly: string;
    viewerNotice: string;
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
    inviteAction: string;
    reissue: string;
    reissueWarning: string;
    prepareRecipient: string;
    prepareRecipientHelp: string;
    verificationCode: string;
    verificationHelp: string;
    inviteEmail: string;
    inviteRole: string;
    inviteTtl: string;
    sendInvite: string;
    sending: string;
    linkTitle: string;
    linkWarning: string;
    revoke: string;
    revoking: string;
    members: string;
    noMembers: string;
    disable: string;
    disabling: string;
    disabled: string;
    replayed: string;
    created: string;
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
    verificationCode: string;
    verificationHelp: string;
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
    ttl: Record<"24" | "48" | "72" | "168", string>;
  };
  /** Server errors plus distinct client outcomes: not sent offline vs no response. */
  errors: Record<ErrorCode | "network" | "offline_before_send", string>;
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
  founderLogin: {
    title: "دخول المؤسس",
    description: "هذا الدخول مخصص لمؤسس نكمل، ويفتح لوحة المنصة بعد التحقق بكلمة المرور ورمز تطبيق المصادقة.",
  },
  app: {
    title: "متاجرك",
    description: "هذه المساحة تعرض المتاجر المرتبطة بحسابك وصلاحياتك الحالية.",
    stores: "المتاجر",
    emptyTitle: "لا يوجد متجر مرتبط بعد",
    emptyBody: "سيظهر متجرك هنا بعد قبول الدعوة من مدير المنصة.",
    readOnly: "قراءة فقط",
    viewerNotice: "صلاحيتك في هذا المتجر للقراءة فقط. يمكنك عرض البيانات دون تعديلها.",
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
    inviteAction: "إجراء الدعوة",
    reissue: "استبدال الدعوة",
    reissueWarning: "سيُلغى الرابط والرمز السابقان فور إنشاء البديل.",
    prepareRecipient: "إنشاء رمز لدعوة قديمة",
    prepareRecipientHelp: "سيبقى الرابط الحالي وتاريخ انتهاء صلاحيته كما هما.",
    verificationCode: "رمز التحقق",
    verificationHelp: "أرسل هذا الرمز يدويًا في رسالة منفصلة إلى البريد الإلكتروني المقصود. يظهر مرة واحدة فقط:",
    inviteEmail: "بريد التاجر",
    inviteRole: "الدور",
    inviteTtl: "صلاحية الدعوة",
    sendInvite: "إنشاء دعوة",
    sending: "جارٍ إنشاء الدعوة…",
    linkTitle: "رابط الدعوة",
    linkWarning: "يظهر هذا الرابط مرة واحدة فقط. شاركه مع التاجر دون إرفاق رمز التحقق.",
    revoke: "إلغاء",
    revoking: "جارٍ الإلغاء…",
    members: "الأعضاء",
    noMembers: "لا يوجد أعضاء بعد.",
    disable: "تعطيل الحساب",
    disabling: "جارٍ التعطيل…",
    disabled: "معطّل",
    replayed: "سبق إنشاء هذه الدعوة. استبدلها إذا كنت بحاجة إلى رابط ورمز جديدين.",
    created: "أُنشئت مسودة المتجر.",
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
    verificationCode: "رمز التحقق",
    verificationHelp: "أدخل الرمز الذي يرسله مسؤول المنصة بشكل منفصل إلى بريد الدعوة.",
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
      viewer: "للقراءة فقط",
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
    ttl: {
      "48": "يومان",
      "24": "24 ساعة",
      "72": "3 أيام",
      "168": "7 أيام",
    },
  },
  errors: {
    invalid_input: "بعض الحقول غير صالحة. راجعها ثم أعد المحاولة.",
    invalid_credentials: "البريد الإلكتروني أو كلمة المرور غير صحيحة.",
    mfa_invalid: "الرمز غير صالح أو استُخدم بالفعل. انتظر رمزاً جديداً أو تحقق من رمز الاسترداد.",
    mfa_expired: "انتهت صلاحية التحقق. ابدأ تسجيل الدخول من جديد.",
    mfa_activation_expired: "انتهت صلاحية رمز التفعيل. اطلب رمزاً جديداً من المشغّل المعتمد ثم حاول مجدداً.",
    mfa_step_up_required: "أكد رمز تطبيق المصادقة أدناه، ثم أعد الإجراء.",
    mfa_enrollment_required: "يلزم إعداد المصادقة مع المشغّل المعتمد.",
    account_disabled: "هذا الحساب معطّل.",
    forbidden: "ليست لديك صلاحية لهذا الإجراء.",
    csrf_rejected: "انتهت صلاحية النموذج. أعد تحميل الصفحة.",
    origin_rejected: "تعذر التحقق من مصدر الطلب. أعد تحميل الصفحة.",
    rate_limited: "محاولات كثيرة. انتظر قليلًا ثم أعد المحاولة.",
    invitation_invalid: "رابط الدعوة غير صالح.",
    invitation_expired: "انتهت صلاحية الدعوة. اطلب دعوة جديدة.",
    invitation_revoked: "أُلغيت هذه الدعوة.",
    invitation_used: "استُخدمت هذه الدعوة بالفعل.",
    invitation_pending: "توجد دعوة معلّقة لهذا البريد في هذا المتجر. استبدلها أو ألغِها.",
    invitation_proof_invalid: "أدخل رمز التحقق الصحيح لهذه الدعوة.",
    invitation_proof_unavailable: "لا يمكن استخدام رمز التحقق لهذه الدعوة. اطلب من مسؤول المنصة استبدالها.",
    membership_exists: "هذا الحساب عضو في المتجر بالفعل.",
    starter_store_limit: "باقة Starter تسمح بمتجر واحد لكل حساب. هذا الحساب مرتبط بالفعل بمتجر آخر.",
    store_inactive: "المتجر غير نشط بعد.",
    store_not_ready: "أكمل بيانات واجهة المتجر وانشر منتجًا واربط بوت المتجر قبل التفعيل.",
    store_orders_paused: "المتجر لا يستقبل طلبات جديدة مؤقتًا. يمكنك متابعة التصفح أو تعديل سلتك.",
    store_suspended: "المتجر موقوف ويمكن القراءة فقط.",
    membership_revoked: "ألغيت صلاحيتك على هذا المتجر.",
    not_found: "العنصر المطلوب غير موجود.",
    admin_exists: "يوجد مدير منصة بالفعل.",
    email_taken: "هذا البريد مستخدم بالفعل.",
    identity_mismatch: "هوية الحساب المتوقعة غير مطابقة. راجع السجل المعتمد ثم أعد المحاولة.",
    founder_singleton: "قيود حساب المؤسس غير مستوفاة لهذه العملية.",
    wrong_database_target: "قاعدة البيانات المستهدفة غير معتمدة لهذه العملية.",
    operator_role_mismatch: "دور المشغّل غير معتمد لهذه العملية.",
    last_admin: "لا يمكن تعطيل آخر مدير منصة.",
    cannot_disable_self: "لا يمكنك تعطيل حسابك بنفسك.",
    conflict: "حدث تعارض. أعد المحاولة.",
    stale_revision: "عُدّل هذا العنصر من مكان آخر. أعد تحميل الصفحة ثم أعد المحاولة.",
    slug_taken: "هذا الرابط مستخدم بالفعل في المتجر. اختر رابطًا آخر.",
    category_disabled: "لا يمكن نشر منتج داخل قسم معطّل.",
    product_archived: "هذا المنتج مؤرشف. أعد نشره قبل تعديله.",
    media_invalid: "الملف غير صالح. استخدم صورة PNG أو JPEG أو WebP بحجم مناسب.",
    upload_disabled: "رفع الصور غير مفعّل في هذه البيئة بعد.",
    media_quota_reached: "وصل المتجر للحد الأقصى لصور الاختبار.",
    channel_already_connected: "هذا المتجر مرتبط ببوت بالفعل.",
    channel_link_expired: "انتهت صلاحية محاولة ربط البوت. أنشئ محاولة جديدة.",
    channel_link_pending: "لم يبدأ حساب تيليجرام المحاولة بعد. افتح رابط البوت من حساب التاجر المقصود واضغط «بدء»، ثم أعد التحقق. لا تبدأ محاولة أخرى ما دامت الحالية صالحة.",
    channel_link_ambiguous: "استُخدمت محاولة الربط من أكثر من حساب. أنشئ محاولة جديدة.",
    channel_bot_taken: "هذا البوت محجوز لمتجر أو قناة أخرى ولا يمكن نقله تلقائيًا. استخدم بوتًا جديدًا مخصصًا لهذا المتجر أو اطلب مراجعة المشغّل.",
    channel_webhook_conflict: "هذا البوت يملك Webhook لخدمة أخرى. لم نغيّر الإعداد؛ استخدم بوتًا مخصصًا أو اطلب مراجعة المشغّل.",
    channel_provider_error: "تعذر التحقق من البوت أو إكمال طلب Telegram. لم نعتبر الربط ناجحًا. أعد التحقق من الحالة ثم استأنف المحاولة نفسها؛ لا تنشئ بوتًا بديلًا قبل مراجعة الحالة.",
    channel_provider_config: "إعداد ربط Telegram غير مكتمل أو غير صالح. لم يُفعّل البوت؛ اطلب من مشغّل Staging مراجعة إعداد البيئة.",
    linking_disabled: "ربط Telegram غير معتمد لهذا المتجر أو غير مفعّل في هذه البيئة. لا يمكن بدء الربط حتى يعتمد المشغّل المتجر والمالك صراحةً.",
    notification_bot_disabled: "إعداد بوت الإشعارات غير مفعّل في هذه البيئة بعد.",
    notification_scheduler_disabled: "جدولة الإشعارات غير مفعّلة في هذه البيئة بعد.",
    notification_bot_already_active: "بوت الإشعارات مفعّل بالفعل لهذا المتجر.",
    notification_bot_inactive: "بوت الإشعارات غير مفعّل. اربطه وأكده أولًا.",
    notification_bot_link_expired: "انتهت صلاحية محاولة ربط بوت الإشعارات. أنشئ محاولة جديدة.",
    notification_bot_link_pending: "لم يصل إثبات المحادثة الخاصة بعد. افتح رابط مساعد التاجر من حساب التاجر المعتمد واضغط «بدء»، ثم أعد التحقق. لا تبدأ محاولة أخرى ما دامت الحالية صالحة.",
    notification_bot_link_ambiguous: "استُخدمت محاولة بوت الإشعارات من أكثر من حساب. أنشئ محاولة جديدة.",
    notification_bot_taken: "بوت مساعد التاجر محجوز لمتجر أو قناة أخرى ولا يمكن نقله تلقائيًا. استخدم بوتًا جديدًا مخصصًا أو اطلب مراجعة المشغّل.",
    notification_webhook_conflict: "هذا البوت يملك Webhook لخدمة أخرى. لم نغيّر الإعداد؛ استخدم بوتًا مخصصًا للإشعارات أو اطلب مراجعة المشغّل.",
    notification_provider_error: "تعذر التحقق من مساعد التاجر أو إكمال طلب Telegram. لم نعتبر الربط ناجحًا. أعد التحقق من الحالة ثم استأنف المحاولة نفسها؛ لا تنشئ بوتًا بديلًا قبل مراجعة الحالة.",
    notification_already_sent: "تم إرسال هذا الإشعار بالفعل ولا يمكن إعادته.",
    notification_delivery_busy: "الإشعار قيد الإرسال الآن. أعد المحاولة بعد قليل.",
    notification_recovery_not_allowed: "لا يمكن إعادة هذا الإشعار في حالته الحالية.",
    notification_target_inactive: "قناة إشعارات المتجر غير مفعّلة. اربط بوت الإشعارات أولًا.",
    cart_empty: "السلة فارغة. أضف منتجًا قبل المتابعة.",
    cart_unavailable: "أحد منتجات السلة لم يعد متاحًا. راجع السلة.",
    checkout_incomplete: "أكمل بيانات الطلب أولًا.",
    checkout_stale: "تغيّر السعر أو الشحن أو الطلب. راجع الطلب من جديد.",
    checkout_field_unavailable: "هذا الحقل غير مستخدم في طريقة البيع الحالية.",
    pickup_payment_unavailable: "الاستلام من المتجر يحتاج محفظة يدوية مفعّلة ومكتملة البيانات.",
    inventory_review_required: "راجع الرصيد الفعلي والحجوزات القائمة وأكّد المراجعة قبل إعادة تفعيل تتبّع المخزون.",
    quantity_limit_exceeded: "الكمية المسموحة لكل صنف وحدة واحدة. عدّل الكمية للمتابعة.",
    out_of_stock: "الكمية المطلوبة لم تعد متوفرة.",
    zone_unavailable: "منطقة الشحن المختارة لم تعد متاحة.",
    other_area_fee_missing: "المتجر لم يحدد رسومًا للمناطق الأخرى بعد.",
    shipping_destination_conflict: "الوجهة مكررة في مجموعة شحن مفعّلة أخرى. عدّل إحدى المجموعتين أو عطّل واحدة منها.",
    stale_shipping_mutation: "انتقلت إعدادات الشحن إلى صفحة «الشحن والتنفيذ». حدّث الصفحة واحفظ من المكان الجديد.",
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
    offline_before_send: "أنت غير متصل. لم يُرسل التغيير. يمكنك إرساله عند عودة الاتصال.",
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
  founderLogin: {
    title: "Founder sign in",
    description: "This sign-in is reserved for the Nokmel founder and opens the admin console after password and authenticator verification.",
  },
  app: {
    title: "Your stores",
    description: "This dashboard shows the stores linked to your account and your current access.",
    stores: "Stores",
    emptyTitle: "No store linked yet",
    emptyBody: "Your store will appear here after you accept the platform admin invitation.",
    readOnly: "Read only",
    viewerNotice: "Your access to this store is read only. You can view data but cannot make changes.",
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
    inviteAction: "Invitation action",
    reissue: "Replace invitation",
    reissueWarning: "Creating the replacement immediately invalidates the previous link and code.",
    prepareRecipient: "Create a code for an older invitation",
    prepareRecipientHelp: "The existing link and expiry stay the same.",
    verificationCode: "Verification code",
    verificationHelp: "Manually send this code in a separate message to the intended email address. It is shown only once:",
    inviteEmail: "Merchant email",
    inviteRole: "Role",
    inviteTtl: "Invitation validity",
    sendInvite: "Create invitation",
    sending: "Creating invitation…",
    linkTitle: "Invitation link",
    linkWarning: "This link is shown once. Share it with the merchant without the verification code.",
    revoke: "Revoke",
    revoking: "Revoking…",
    members: "Members",
    noMembers: "No members yet.",
    disable: "Disable account",
    disabling: "Disabling…",
    disabled: "Disabled",
    replayed: "This invitation was already created. Replace it if you need a new link and code.",
    created: "Draft store created.",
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
    verificationCode: "Verification code",
    verificationHelp: "Enter the code the platform admin sends separately to the invited email address.",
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
      viewer: "Read-only viewer",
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
    ttl: {
      "48": "2 days",
      "24": "24 hours",
      "72": "3 days",
      "168": "7 days",
    },
  },
  errors: {
    invalid_input: "Some fields are invalid. Review them and try again.",
    invalid_credentials: "The email or password is incorrect.",
    mfa_invalid: "The code is invalid or already used. Wait for a new code or check your recovery code.",
    mfa_expired: "Verification expired. Start sign-in again.",
    mfa_activation_expired: "The activation code expired. Ask the trusted operator for a new code, then try again.",
    mfa_step_up_required: "Confirm an authenticator code below, then retry the action.",
    mfa_enrollment_required: "An authorized operator must set up your authenticator.",
    account_disabled: "This account is disabled.",
    forbidden: "You do not have permission for this action.",
    csrf_rejected: "The form expired. Reload the page.",
    origin_rejected: "The request origin could not be verified. Reload the page.",
    rate_limited: "Too many attempts. Wait a moment and try again.",
    invitation_invalid: "This invitation link is not valid.",
    invitation_expired: "This invitation expired. Ask for a new invitation.",
    invitation_revoked: "This invitation was revoked.",
    invitation_used: "This invitation was already used.",
    invitation_pending: "This email already has a pending invitation for this store. Replace or revoke it.",
    invitation_proof_invalid: "Enter the correct verification code for this invitation.",
    invitation_proof_unavailable: "This invitation's verification code cannot be used. Ask the platform admin to replace the invitation.",
    membership_exists: "This account already belongs to the store.",
    starter_store_limit: "Starter allows one store per account. This account already belongs to another store.",
    store_inactive: "The store is not active yet.",
    store_not_ready: "Complete the storefront details, publish a product, and connect the store bot before activation.",
    store_orders_paused: "This store is temporarily not accepting new orders. You can still browse or edit your cart.",
    store_suspended: "The store is suspended and read only.",
    membership_revoked: "Your access to this store was revoked.",
    not_found: "The requested item was not found.",
    admin_exists: "A platform admin already exists.",
    email_taken: "This email is already in use.",
    identity_mismatch: "The expected account identity does not match. Review the approved record and retry.",
    founder_singleton: "The founder account constraint is not satisfied for this operation.",
    wrong_database_target: "The target database is not approved for this operation.",
    operator_role_mismatch: "The operator role is not approved for this operation.",
    last_admin: "The last platform admin cannot be disabled.",
    cannot_disable_self: "You cannot disable your own account.",
    conflict: "A conflict occurred. Try again.",
    stale_revision: "This item was changed elsewhere. Reload the page and try again.",
    slug_taken: "This link is already used in the store. Choose another.",
    category_disabled: "A product cannot be published in a disabled category.",
    product_archived: "This product is archived. Publish it again before editing.",
    media_invalid: "The file is invalid. Use a PNG, JPEG or WebP image within the size limit.",
    upload_disabled: "Image uploads are not enabled in this environment yet.",
    media_quota_reached: "This store has reached its Staging image limit.",
    channel_already_connected: "This store already has a connected bot.",
    channel_link_expired: "The bot link attempt expired. Start a new attempt.",
    channel_link_pending: "The Telegram account has not started this attempt yet. Open the bot link from the intended merchant account, tap Start, then check again. Do not create another attempt while this one is valid.",
    channel_link_ambiguous: "More than one Telegram account used this link attempt. Start a new attempt.",
    channel_bot_taken: "This bot is claimed by another store or channel and cannot be moved automatically. Use a new bot dedicated to this store or ask the operator to review it.",
    channel_webhook_conflict: "This bot has a webhook owned by another service. We did not change it. Use a dedicated bot or ask the operator to review it.",
    channel_provider_error: "Telegram could not verify the bot or complete the request. The link was not marked successful. Check the current status, then resume the same attempt; do not create a replacement bot before reviewing its state.",
    channel_provider_config: "Telegram linking configuration is incomplete or invalid. The bot was not activated; ask the Staging operator to check the environment settings.",
    linking_disabled: "Telegram linking is not approved for this store or is disabled in this environment. The operator must explicitly approve the store and owner before linking can start.",
    notification_bot_disabled: "Notification bot setup is not enabled in this environment yet.",
    notification_scheduler_disabled: "Notification scheduling is not enabled in this environment yet.",
    notification_bot_already_active: "The notification bot is already active for this store.",
    notification_bot_inactive: "The notification bot is not active. Connect and confirm it first.",
    notification_bot_link_expired: "The notification bot link attempt expired. Start a new attempt.",
    notification_bot_link_pending: "The private-chat proof has not arrived yet. Open the Merchant Assistant link from the approved merchant account, tap Start, then check again. Do not create another attempt while this one is valid.",
    notification_bot_link_ambiguous: "More than one account used the notification bot attempt. Start a new attempt.",
    notification_bot_taken: "This Merchant Assistant bot is claimed by another store or channel and cannot be moved automatically. Use a new dedicated bot or ask the operator to review it.",
    notification_webhook_conflict: "This bot has a webhook owned by another service. We did not change it. Use a dedicated notification bot or ask the operator to review it.",
    notification_provider_error: "Telegram could not verify the Merchant Assistant or complete the request. The link was not marked successful. Check the current status, then resume the same attempt; do not create a replacement bot before reviewing its state.",
    notification_already_sent: "This notification was already sent and cannot be retried.",
    notification_delivery_busy: "The notification is being delivered now. Try again shortly.",
    notification_recovery_not_allowed: "This notification cannot be retried in its current state.",
    notification_target_inactive: "The store notification target is inactive. Connect the notification bot first.",
    cart_empty: "Your cart is empty. Add a product before continuing.",
    cart_unavailable: "A cart product is no longer available. Review your cart.",
    checkout_incomplete: "Complete the order details first.",
    checkout_stale: "The price, shipping or order changed. Review the order again.",
    checkout_field_unavailable: "This field is not used by the current sales process.",
    pickup_payment_unavailable: "Store pickup requires an enabled manual wallet with complete recipient details.",
    inventory_review_required: "Review on-hand stock and active reservations and confirm the review before re-enabling inventory tracking.",
    quantity_limit_exceeded: "Only one unit is allowed per SKU. Adjust the quantity to continue.",
    out_of_stock: "The requested quantity is no longer available.",
    zone_unavailable: "The selected shipping zone is no longer available.",
    other_area_fee_missing: "The store has not configured a fee for other areas yet.",
    shipping_destination_conflict: "The destination is already covered by another active shipping group. Edit or disable one of the groups.",
    stale_shipping_mutation: "Shipping settings have moved to the Shipping & Fulfillment page. Refresh the page and save from there.",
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
    offline_before_send: "You’re offline. No change was sent. Try again when connected.",
    network: "Couldn't reach the server. Check your internet connection and try again; what you entered is still in the form.",
  },
};

export const identityCopy: Record<Locale, IdentityCopy> = { ar, en };
