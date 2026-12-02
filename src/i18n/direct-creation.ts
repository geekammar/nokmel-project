import type { Locale } from "./locale";

export type DirectCreationCopy = {
  title: string;
  formTitle: string;
  experiment: string;
  description: string;
  back: string;
  entryTitle: string;
  entryDescription: string;
  entryStorefront: string;
  entryMerchant: string;
  nameLabel: string;
  nameHint: string;
  usernameLabel: string;
  usernameHint: string;
  usernameError: string;
  managerLabel: string;
  purposeLabel: string;
  purposeStorefront: string;
  purposeMerchant: string;
  create: string;
  openingNote: string;
  payloadNote: string;
  noAttempt: string;
  notApproved: string;
  readOnly: string;
  fallbackTitle: string;
  fallbackNote: string;
  currentPath: string;
  popupBlocked: string;
  directLink: string;
};

const ar: DirectCreationCopy = {
  title: "إنشاء بوت مباشرة من Telegram",
  formTitle: "بيانات الإنشاء",
  experiment: "تجربة مغلقة — لا تربط البوت",
  description:
    "تفتح هذه التجربة نافذة إنشاء البوت داخل Telegram بالاسم واليوزر المقترحين. لا تنشئ محاولة ولا تربط البوت بالمتجر.",
  back: "العودة إلى بوتات Telegram",
  entryTitle: "تجربة: إنشاء بوت مباشرة",
  entryDescription:
    "مسار تجريبي مغلق افتراضيًا لفتح نافذة إنشاء البوت في Telegram دون تغيير مسار الربط الحالي.",
  entryStorefront: "فتح تجربة بوت المتجر",
  entryMerchant: "فتح تجربة بوت الإشعارات",
  nameLabel: "اسم المتجر المقترح",
  nameHint: "يظهر هذا الاسم مبدئيًا في Telegram ويمكن تعديله هناك.",
  usernameLabel: "اسم مستخدم البوت",
  usernameHint: "5–32 حرفًا إنجليزيًا، يبدأ بحرف وينتهي بـ bot. يُحوَّل إلى أحرف صغيرة.",
  usernameError: "أدخل اسمًا صحيحًا: 5–32 حرفًا إنجليزيًا، يبدأ بحرف وينتهي بـ bot.",
  managerLabel: "البوت المدير",
  purposeLabel: "الغرض",
  purposeStorefront: "بوت المتجر",
  purposeMerchant: "بوت الإشعارات",
  create: "إنشاء في Telegram",
  openingNote: "ستفتح نافذة Telegram مرة واحدة. موافقة Telegram جزء من الرحلة؛ لا نضيف تأكيدًا ثانيًا هنا.",
  payloadNote: "الرابط يحمل اسم البوت المقترح ويوزره فقط، ولا يحمل توكنًا أو معرّف متجر.",
  noAttempt:
    "هذه الشاشة لا تنشئ محاولة ولا تحفظ يوزرًا؛ الحفظ والتحقق يبقيان في مسار الربط الحالي.",
  notApproved: "هذا المسار غير معتمد في هذه البيئة. استخدم مسار الربط الحالي.",
  readOnly: "المتجر موقوف. لا يمكن بدء إنشاء بوت الآن.",
  fallbackTitle: "المسار الحالي",
  fallbackNote:
    "إذا لم يتوفر الرابط، أو كان اليوزر محجوزًا، أو انتهت مهلة المحاولة، فاستخدم مسار الربط الحالي.",
  currentPath: "فتح مسار الربط الحالي",
  popupBlocked: "لم يفتح Telegram تلقائيًا. استخدم رابط الفتح المباشر أدناه.",
  directLink: "فتح الرابط مباشرة",
};

const en: DirectCreationCopy = {
  title: "Create a bot directly in Telegram",
  formTitle: "Creation details",
  experiment: "Closed experiment — no bot binding",
  description:
    "This experiment opens Telegram's bot creation window with the suggested name and username. It does not create an attempt or bind a bot to the store.",
  back: "Back to Telegram bots",
  entryTitle: "Experiment: create a bot directly",
  entryDescription:
    "A closed-by-default spike that opens Telegram's creation window without changing the current linking path.",
  entryStorefront: "Open the store-bot experiment",
  entryMerchant: "Open the notification-bot experiment",
  nameLabel: "Suggested store name",
  nameHint: "Telegram pre-fills this name; you can edit it there.",
  usernameLabel: "Bot username",
  usernameHint: "5–32 Latin characters, starts with a letter and ends in bot. Lowercased.",
  usernameError: "Enter a valid username: 5–32 Latin characters, starts with a letter and ends in bot.",
  managerLabel: "Manager bot",
  purposeLabel: "Purpose",
  purposeStorefront: "Store bot",
  purposeMerchant: "Notification bot",
  create: "Create in Telegram",
  openingNote: "Telegram opens once. Telegram's approval is part of the journey; no second confirmation is added here.",
  payloadNote: "The link carries only the suggested bot name and username; it carries no token or store identifier.",
  noAttempt:
    "This screen creates no attempt and stores no username; saving and verification stay in the current linking path.",
  notApproved: "This path is not approved in this environment. Use the current linking path.",
  readOnly: "The store is suspended. Bot creation cannot start now.",
  fallbackTitle: "Current path",
  fallbackNote:
    "If the link is unavailable, the username is taken, or the attempt has expired, use the current linking path.",
  currentPath: "Open the current linking path",
  popupBlocked: "Telegram did not open automatically. Use the direct link below.",
  directLink: "Open the link directly",
};

export const directCreationCopy: Record<Locale, DirectCreationCopy> = { ar, en };
