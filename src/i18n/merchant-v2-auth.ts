import type { Locale } from "./locale";

export type MerchantV2AuthCopy = {
  shell: {
    skipToMain: string;
    appearanceLabel: string;
    appearanceChoices: {
      system: string;
      light: string;
      dark: string;
    };
    controlsLabel: string;
  };
  login: {
    title: string;
    description: string;
    invitationOnly: string;
    passwordShow: string;
    passwordHide: string;
    returnNoticeTitle: string;
    returnNoticeBody: string;
    offlineNotice: string;
    signInLink: string;
  };
  invite: {
    linkValidTitle: string;
    linkValidDiscoveryBody: string;
    linkValidLegacyBody: string;
    storeNameLabel: string;
    storeNameHint: string;
    emailDiscoveryHint: string;
    emailLockedHint: string;
    passwordHint: string;
    starterNote: string;
    emailNotVerifiedNote: string;
    backToLogin: string;
    invalidTitle: string;
    invalidGeneric: string;
    invalidRateLimited: string;
    invalidCsrf: string;
    invalidNetwork: string;
    invalidHelpNote: string;
    conflictTitle: string;
    conflictBody: string;
    conflictTryAnother: string;
    conflictSignIn: string;
    conflictSafeNote: string;
    uncertainTitle: string;
    uncertainBody: string;
    uncertainRecheck: string;
    uncertainChecking: string;
    uncertainSignIn: string;
    uncertainStillValid: string;
    uncertainUsed: string;
    uncertainFailedCheck: string;
    offlineNotice: string;
    passwordShow: string;
    passwordHide: string;
    confirmShow: string;
    confirmHide: string;
    uncertainOfflineNotice: string;
    uncertainReconnectedNotice: string;
    uncertainOfflineReason: string;
    summaryLabel: string;
    storeNameRequired: string;
    emailRequired: string;
    verificationCodeRequired: string;
    passwordRequired: string;
  };
  chooser: {
    shortcutOrdersTitle: string;
    shortcutConversationsTitle: string;
    shortcutDescription: string;
    singleStoreHint: string;
    accountActions: string;
    signingOut: string;
    noAccessTitle: string;
    noAccessBody: string;
    noAccessHint: string;
    noAccessSignInOther: string;
    openStore: string;
    readErrorTitle: string;
    readErrorBody: string;
    retry: string;
    offlineNotice: string;
    emailLabel: string;
  };
};

const ar: MerchantV2AuthCopy = {
  shell: {
    skipToMain: "انتقل إلى المحتوى الرئيسي",
    appearanceLabel: "المظهر",
    appearanceChoices: {
      system: "تلقائي (حسب الجهاز)",
      light: "فاتح",
      dark: "داكن",
    },
    controlsLabel: "إعدادات العرض واللغة",
  },
  login: {
    title: "مرحبًا بك في نكمل",
    description: "سجّل الدخول لإدارة متجرك.",
    invitationOnly: "ليس لديك حساب؟ اطلب دعوة من إدارة نكمل.",
    passwordShow: "إظهار الأحرف",
    passwordHide: "إخفاء الأحرف",
    returnNoticeTitle: "سجّل الدخول للمتابعة",
    returnNoticeBody: "بعد التحقق من حسابك، سنعيدك إلى الصفحة المطلوبة إذا كانت ضمن صلاحياتك.",
    offlineNotice: "لا يوجد اتصال بالإنترنت حاليًا. لم يُرسل الطلب؛ أعد الاتصال قبل تسجيل الدخول.",
    signInLink: "العودة لتسجيل الدخول",
  },
  invite: {
    linkValidTitle: "رابط الدعوة صالح",
    linkValidDiscoveryBody: "أكمل بيانات متجرك وأنشئ كلمة المرور للبدء في لوحة التاجر.",
    linkValidLegacyBody: "أدخل رمز التحقق المرسل إليك بشكل منفصل وكلمة المرور للانضمام إلى المتجر.",
    storeNameLabel: "اسم متجرك",
    storeNameHint: "يظهر هذا الاسم للمشترين ويمكن تعديله لاحقًا من إعدادات المتجر.",
    emailDiscoveryHint: "ستستخدم هذا البريد لتسجيل الدخول. لا يتم التحقق من ملكية البريد تلقائيًا في هذه الخطوة.",
    emailLockedHint: "البريد الإلكتروني مرتبط بهذه الدعوة ولا يمكن تغييره.",
    passwordHint: "12 حرفًا على الأقل.",
    starterNote: "باقة Starter تتيح متجرًا واحدًا لكل حساب تاجر.",
    emailNotVerifiedNote: "ملاحظة: قبول الرابط لا يعني تأكيد البريد الإلكتروني عبر رسالة تحقق.",
    backToLogin: "العودة إلى تسجيل الدخول",
    invalidTitle: "تعذّر استخدام رابط الدعوة",
    invalidGeneric: "هذا الرابط غير صالح أو لم يعد متاحًا. اطلب رابط دعوة جديدًا من مدير المنصة.",
    invalidRateLimited: "محاولات كثيرة متتالية. انتظر قليلًا ثم أعد فتح الرابط.",
    invalidCsrf: "انتهت صلاحية الجلسة المؤقتة للصفحة. أعد تحميل الصفحة وحاول مجددًا.",
    invalidNetwork: "تعذّر التحقق من رابط الدعوة الآن. تحقّق من الاتصال بالإنترنت ثم أعد المحاولة.",
    invalidHelpNote: "إذا كنت تملك حسابًا بالفعل، يمكنك تسجيل الدخول مباشرة.",
    conflictTitle: "لا يمكن إكمال الدعوة بهذا البريد",
    conflictBody: "لا يمكن ربط رابط الدعوة المباشر بحساب موجود تلقائيًا.",
    conflictTryAnother: "استخدام بريد إلكتروني آخر",
    conflictSignIn: "تسجيل الدخول إلى حسابي",
    conflictSafeNote: "تسجيل الدخول العادي لا يقبل هذه الدعوة ولا يغيّر عضوياتك أو متاجرك.",
    uncertainTitle: "لم نتأكد من اكتمال قبول الدعوة",
    uncertainBody: "انقطع الاتصال أو حدث خطأ غير متوقع بعد إرسال الطلب. لتجنب التكرار، لم نعد الإرسال تلقائيًا.",
    uncertainRecheck: "التحقق من حالة الرابط",
    uncertainChecking: "جارٍ التحقق من حالة الرابط…",
    uncertainSignIn: "الذهاب لتسجيل الدخول",
    uncertainStillValid: "لا يزال رابط الدعوة متاحًا. يمكنك المحاولة مرة أخرى يدويًا إذا رغبت.",
    uncertainUsed: "يبدو أن رابط الدعوة قد استُخدم بالفعل. جرّب تسجيل الدخول بالبريد وكلمة المرور.",
    uncertainFailedCheck: "تعذّر التحقق من حالة الرابط حاليًا. جرّب تسجيل الدخول أو أعد المحاولة لاحقًا.",
    offlineNotice: "أنت غير متصل بالإنترنت. لم يُرسل الطلب. أعد الاتصال قبل قبول الدعوة.",
    uncertainOfflineNotice: "أنت غير متصل بالإنترنت حاليًا. لا يمكن التحقق من حالة الرابط الآن، وقد يكون طلب القبول السابق قد وصل إلى الخادم بالفعل. لن نعيد إرسال القبول تلقائيًا عند عودة الاتصال.",
    uncertainReconnectedNotice: "عاد الاتصال بالإنترنت. لم نعد إرسال قبول الدعوة تلقائيًا؛ استخدم زر التحقق من حالة الرابط أو سجّل الدخول.",
    uncertainOfflineReason: "يتطلب التحقق من حالة الرابط اتصالًا نشطًا بالإنترنت.",
    passwordShow: "إظهار أحرف الدخول",
    passwordHide: "إخفاء أحرف الدخول",
    confirmShow: "إظهار أحرف التأكيد",
    confirmHide: "إخفاء أحرف التأكيد",
    summaryLabel: "تفاصيل الدعوة",
    storeNameRequired: "أدخل اسم متجرك للمتابعة.",
    emailRequired: "أدخل البريد الإلكتروني للمتابعة.",
    verificationCodeRequired: "أدخل رمز التحقق المرسل إليك.",
    passwordRequired: "أدخل كلمة مرور مكونة من 12 حرفًا على الأقل.",
  },
  chooser: {
    shortcutOrdersTitle: "الطلبات",
    shortcutConversationsTitle: "المحادثات",
    shortcutDescription: "اختر المتجر الذي تريد فتحه.",
    singleStoreHint: "في الحسابات المرتبطة بمتجر واحد، يتم الانتقال إلى المتجر مباشرة.",
    accountActions: "إجراءات الحساب",
    signingOut: "جارٍ تسجيل الخروج…",
    noAccessTitle: "لا يوجد متجر مرتبط بحسابك حاليًا",
    noAccessBody: "تم تسجيل دخولك بنجاح، لكن لا توجد عضوية متجر نشطة متاحة لك في الوقت الحالي.",
    noAccessHint: "إذا كنت تتوقع وجود متجر مرتبط بحسابك، تواصل مع مدير المنصة أو سجّل الخروج للدخول بحساب آخر.",
    noAccessSignInOther: "تسجيل الخروج والدخول بحساب آخر",
    openStore: "فتح المتجر",
    readErrorTitle: "تعذّر تحميل بيانات الوصول",
    readErrorBody: "حدث خطأ أثناء تحميل متاجرك أو التحقق من الاتصال. أعد المحاولة.",
    retry: "إعادة المحاولة",
    offlineNotice: "أنت غير متصل بالإنترنت. أعد الاتصال لإتمام تسجيل الخروج.",
    emailLabel: "الحساب الحالي",
  },
};

const en: MerchantV2AuthCopy = {
  shell: {
    skipToMain: "Skip to main content",
    appearanceLabel: "Appearance",
    appearanceChoices: {
      system: "Automatic (device)",
      light: "Light",
      dark: "Dark",
    },
    controlsLabel: "Display and language settings",
  },
  login: {
    title: "Welcome to Nokmel",
    description: "Sign in to manage your store.",
    invitationOnly: "Don’t have an account? Request an invitation from Nokmel.",
    passwordShow: "Show characters",
    passwordHide: "Hide characters",
    returnNoticeTitle: "Sign in to continue",
    returnNoticeBody: "After verifying your account, we will return you to the requested page if your access allows it.",
    offlineNotice: "You are offline. Your request was not sent; reconnect before signing in.",
    signInLink: "Back to sign in",
  },
  invite: {
    linkValidTitle: "Invitation link valid",
    linkValidDiscoveryBody: "Complete your store details and choose a password to open your merchant dashboard.",
    linkValidLegacyBody: "Enter the verification code sent separately and your password to join the store.",
    storeNameLabel: "Your store name",
    storeNameHint: "Shown to buyers and can be updated later in store settings.",
    emailDiscoveryHint: "You will use this email to sign in. Email ownership is not verified automatically in this step.",
    emailLockedHint: "This email is tied to the invitation and cannot be changed.",
    passwordHint: "At least 12 characters.",
    starterNote: "Starter allows one store per merchant account.",
    emailNotVerifiedNote: "Note: accepting this link does not mark your email as verified.",
    backToLogin: "Back to sign in",
    invalidTitle: "Unable to use invitation link",
    invalidGeneric: "This invitation link is invalid or no longer available. Ask the platform admin for a new link.",
    invalidRateLimited: "Too many attempts. Wait a moment before opening the link again.",
    invalidCsrf: "The page's temporary form token expired. Reload the page and try again.",
    invalidNetwork: "Could not verify the invitation link right now. Check your internet connection and try again.",
    invalidHelpNote: "If you already have an account, you can sign in directly.",
    conflictTitle: "Cannot accept this invitation with that email",
    conflictBody: "A direct invitation link cannot attach automatically to an existing account.",
    conflictTryAnother: "Try a different email",
    conflictSignIn: "Sign in to my account",
    conflictSafeNote: "Normal sign-in does not claim this invitation or change your stores or memberships.",
    uncertainTitle: "Could not confirm invitation acceptance",
    uncertainBody: "The connection dropped or an unexpected error occurred after sending your request. To prevent duplicates, we did not retry automatically.",
    uncertainRecheck: "Check link status",
    uncertainChecking: "Checking link status…",
    uncertainSignIn: "Go to sign in",
    uncertainStillValid: "This invitation link is still available. You may submit again manually if you wish.",
    uncertainUsed: "This invitation link appears to have been used already. Try signing in with your email and password.",
    uncertainFailedCheck: "Could not verify the link status right now. Try signing in or retry later.",
    offlineNotice: "You are offline. Your request was not sent. Reconnect before accepting the invitation.",
    uncertainOfflineNotice: "You are currently offline. Link status cannot be checked right now, and your previous acceptance request may already have reached the server. We will not resend it automatically when you reconnect.",
    uncertainReconnectedNotice: "You are back online. Invitation acceptance was not resent automatically; check the link status or go to sign in.",
    uncertainOfflineReason: "Checking link status requires an active internet connection.",
    passwordShow: "Show entry characters",
    passwordHide: "Hide entry characters",
    confirmShow: "Show confirm characters",
    confirmHide: "Hide confirm characters",
    summaryLabel: "Invitation details",
    storeNameRequired: "Enter your store name to continue.",
    emailRequired: "Enter your email address to continue.",
    verificationCodeRequired: "Enter the verification code sent to you.",
    passwordRequired: "Enter a password with at least 12 characters.",
  },
  chooser: {
    shortcutOrdersTitle: "Orders",
    shortcutConversationsTitle: "Conversations",
    shortcutDescription: "Choose the store you want to open.",
    singleStoreHint: "Accounts with a single store go directly to that store without this step.",
    accountActions: "Account actions",
    signingOut: "Signing out…",
    noAccessTitle: "No store linked to your account yet",
    noAccessBody: "You are signed in, but there is no active store membership available for your account right now.",
    noAccessHint: "If you expect access to a store, contact the platform admin or sign out to use another account.",
    noAccessSignInOther: "Sign out and use another account",
    openStore: "Open store",
    readErrorTitle: "Could not load store access",
    readErrorBody: "An error occurred while loading your stores or checking your connection. Please try again.",
    retry: "Try again",
    offlineNotice: "You are offline. Reconnect before signing out.",
    emailLabel: "Current account",
  },
};

export const merchantV2AuthCopy: Record<Locale, MerchantV2AuthCopy> = { ar, en };
