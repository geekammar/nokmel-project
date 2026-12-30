import type { Locale } from "./locale";

export type MerchantV2PlatformCopy = {
  install: {
    nativeButton: string;
    helpButton: string;
    hideHelp: string;
    optionalNote: string;
    dismissedNote: string;
    androidTitle: string;
    androidStep1: string;
    androidStep2: string;
    androidTelegramHint: string;
    iosTitle: string;
    iosStep1: string;
    iosStep2: string;
    iosBrowserHint: string;
  };
  network: {
    offline: string;
    restored: string;
    dismiss: string;
  };
  resume: {
    checkingTitle: string;
    checkingBody: string;
    offlineTitle: string;
    offlineBody: string;
    unverifiedTitle: string;
    unverifiedBody: string;
    retry: string;
  };
  update: {
    banner: string;
    reopenButton: string;
    laterButton: string;
    sheetTitle: string;
    sheetClose: string;
    sheetWarningTitle: string;
    sheetWarningBody: string;
    pendingTitle: string;
    pendingBody: string;
    uncertainTitle: string;
    uncertainBody: string;
    otherScopeTitle: string;
    otherScopeBody: string;
    otherScopeAcknowledge: string;
    offlineTitle: string;
    offlineBody: string;
    domains: {
      orders: string;
      payment_review: string;
      conversations: string;
      telegram: string;
      media_upload: string;
      catalog: string;
      settings: string;
      payments: string;
      shipping: string;
      launch: string;
    };
    confirmButton: string;
    cancelButton: string;
    revisionLabel: string;
  };
};

const ar: MerchantV2PlatformCopy = {
  install: {
    nativeButton: "تثبيت لوحة التاجر",
    helpButton: "طريقة التثبيت على الهاتف",
    hideHelp: "إخفاء التعليمات",
    optionalNote: "التثبيت اختياري؛ يمكنك متابعة العمل بالكامل من المتصفح.",
    dismissedNote: "لم يتم التثبيت الآن. يمكنك التثبيت لاحقًا من قائمة الحساب متى شئت.",
    androidTitle: "تثبيت التطبيق على Android",
    androidStep1: "افتح قائمة المتصفح (⋮) واختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».",
    androidStep2: "سيُفتح متجرك في نافذة مستقلة مع الحفاظ على نفس الجلسة والصلاحيات.",
    androidTelegramHint: "إذا فتحت اللوحة داخل متصفح تيليجرام ولم يظهر الخيار، افتح الرابط في Chrome أو متصفح الهاتف.",
    iosTitle: "تثبيت التطبيق على iPhone / iPad",
    iosStep1: "افتح الرابط في متصفح Safari ثم اضغط زر «مشاركة».",
    iosStep2: "اختر «إضافة إلى الشاشة الرئيسية» إن كان الخيار متاحًا في جهازك.",
    iosBrowserHint: "يبقى استخدام لوحة التاجر متاحًا بالكامل من المتصفح دون الحاجة للتثبيت.",
  },
  network: {
    offline: "أنت غير متصل. انتظر عودة الاتصال قبل الحفظ أو الإرسال.",
    restored: "عاد الاتصال. راجع حالة أي عملية لم تتأكد نتيجتها قبل تكرارها.",
    dismiss: "إغلاق",
  },
  resume: {
    checkingTitle: "جارٍ التحقق من الوصول",
    checkingBody: "جارٍ التأكد من إمكانية الوصول للمتجر.",
    offlineTitle: "أنت غير متصل بالإنترنت",
    offlineBody: "اتصل بالإنترنت للعودة إلى اللوحة. لم تُرسل تغييراتك غير المحفوظة تلقائيًا.",
    unverifiedTitle: "تعذّر التحقق من الوصول",
    unverifiedBody: "تعذّر التأكد من إمكانية الوصول للمتجر. تعديلاتك ما زالت موجودة في هذا التبويب.",
    retry: "حاول مرة أخرى",
  },
  update: {
    banner: "يتوفر إصدار آخر من اللوحة. أكمل عملك واحفظه قبل إعادة الفتح.",
    reopenButton: "إعادة فتح اللوحة",
    laterButton: "لاحقًا",
    sheetTitle: "إعادة فتح لوحة التاجر",
    sheetClose: "إغلاق",
    sheetWarningTitle: "تنبيه قبل إعادة الفتح",
    sheetWarningBody: "إعادة فتح اللوحة ستُحمّل النسخة الحالية من الخادم. ستفقد أي تعديلات غير محفوظة في هذا التبويب.",
    pendingTitle: "توجد عملية جارية الآن",
    pendingBody: "انتظر حتى تنتهي عملية الحفظ أو الإرسال الحالية قبل إعادة فتح اللوحة.",
    uncertainTitle: "توجد عملية غير مؤكدة النتيجة",
    uncertainBody: "انتهى الطلب السابق دون حسم مؤكد لنتيجته ({domains}). راجع حالة الاسترداد داخل الصفحة أولًا حتى لا تُفقد بيانات الاستعادة أو تتكرر العملية.",
    otherScopeTitle: "توجد عملية غير محسومة في متجر آخر",
    otherScopeBody: "لا تزال هناك عملية غير مؤكدة النتيجة داخل متجر آخر في هذا التبويب. إعادة فتح اللوحة ستُحمّل المستند من جديد وتُفقد سياق الاسترداد المحفوظ في الذاكرة.",
    otherScopeAcknowledge: "أفهم أن إعادة الفتح ستُفقد سياق الاسترداد في المتجر الآخر.",
    offlineTitle: "أنت غير متصل الآن",
    offlineBody: "لا يمكن إعادة فتح اللوحة أثناء انقطاع الاتصال. ستتمكن من المتابعة بعد عودة الاتصال والتحقق من الوصول.",
    domains: {
      orders: "الطلبات",
      payment_review: "مراجعة الدفع",
      conversations: "المحادثات",
      telegram: "تيليجرام",
      media_upload: "رفع الوسائط",
      catalog: "الكتالوج",
      settings: "إعدادات المتجر",
      payments: "الدفع",
      shipping: "الشحن والاستلام",
      launch: "نشر المتجر",
    },
    confirmButton: "إعادة فتح الآن",
    cancelButton: "البقاء في الصفحة",
    revisionLabel: "تغيّر إصدار اللوحة عن النسخة المفتوحة.",
  },
};

const en: MerchantV2PlatformCopy = {
  install: {
    nativeButton: "Install merchant dashboard",
    helpButton: "How to install on your phone",
    hideHelp: "Hide instructions",
    optionalNote: "Installing is optional; you can keep using the full dashboard in your browser.",
    dismissedNote: "Installation was cancelled. You can install later from your account menu anytime.",
    androidTitle: "Install on Android",
    androidStep1: "Open your browser menu (⋮) and choose Install app or Add to Home Screen.",
    androidStep2: "Your dashboard opens in its own window with the same session and permissions.",
    androidTelegramHint: "If you opened this inside Telegram and don’t see the option, open the link in Chrome or your phone’s browser.",
    iosTitle: "Install on iPhone / iPad",
    iosStep1: "Open this link in Safari, then tap Share.",
    iosStep2: "Choose Add to Home Screen if available on your device.",
    iosBrowserHint: "The full merchant dashboard remains available directly in your browser.",
  },
  network: {
    offline: "You’re offline. Wait for a connection before saving or sending.",
    restored: "Back online. Check the status of any unconfirmed action before trying it again.",
    dismiss: "Dismiss",
  },
  resume: {
    checkingTitle: "Verifying access",
    checkingBody: "Checking your access to the store.",
    offlineTitle: "You’re offline",
    offlineBody: "Reconnect to return to the dashboard. Unsaved changes are not sent automatically.",
    unverifiedTitle: "Couldn’t verify access",
    unverifiedBody: "Couldn’t verify access. Your changes are still in this tab.",
    retry: "Try again",
  },
  update: {
    banner: "The dashboard version has changed. Finish and save your work before reopening it.",
    reopenButton: "Reopen dashboard",
    laterButton: "Later",
    sheetTitle: "Reopen merchant dashboard",
    sheetClose: "Close",
    sheetWarningTitle: "Before you reopen",
    sheetWarningBody: "Reopening loads the current server version. Any unsaved changes in this tab will be lost.",
    pendingTitle: "A request is still in progress",
    pendingBody: "Wait for the current save or send to finish before reopening the dashboard.",
    uncertainTitle: "An operation has an unconfirmed outcome",
    uncertainBody: "A previous request ended without a confirmed result ({domains}). Check its recovery status on the page first so recovery state is not lost or duplicated.",
    otherScopeTitle: "An unresolved operation exists in another store",
    otherScopeBody: "Another store open earlier in this tab has an unconfirmed operation. Reloading the dashboard replaces the document and discards its in-memory recovery context.",
    otherScopeAcknowledge: "I understand reloading will discard recovery context in the other store.",
    offlineTitle: "You’re offline right now",
    offlineBody: "Reopening is disabled while offline. Reconnect so access and the server version can be rechecked safely.",
    domains: {
      orders: "Orders",
      payment_review: "Payment review",
      conversations: "Conversations",
      telegram: "Telegram",
      media_upload: "Media upload",
      catalog: "Catalog",
      settings: "Store settings",
      payments: "Payments",
      shipping: "Shipping & pickup",
      launch: "Store launch",
    },
    confirmButton: "Reopen now",
    cancelButton: "Stay on page",
    revisionLabel: "The server version differs from the version opened in this tab.",
  },
};

export const merchantV2PlatformCopy: Record<Locale, MerchantV2PlatformCopy> = { ar, en };
