import type { Locale } from "./locale";

export type ChannelCopy = {
  title: string;
  description: string;
  disabledNotice: string;
  setupTitle: string;
  tokenLabel: string;
  tokenHint: string;
  create: string;
  creating: string;
  retryCreate: string;
  openTelegram: string;
  waiting: string;
  candidateTitle: string;
  candidateBody: string;
  candidateWithoutUsername: string;
  confirm: string;
  confirming: string;
  confirmed: string;
  expires: string;
  expired: string;
  ambiguous: string;
  superseded: string;
  newAttempt: string;
  connectionActive: string;
  storeLinkTitle: string;
  storeLinkHint: string;
  storeLinkLabel: string;
  copyStoreLink: string;
  linkCopied: string;
  linkCopyFailed: string;
  state: { label: string; checking: string; unlinked: string; linking: string; connected: string };
  tokenRequired: string;
  botLabel: string;
  sellerLabel: string;
  sellerWithoutUsername: string;
  linkingState: string;
  readOnly: string;
  approvalNote: string;
};

const ar: ChannelCopy = {
  title: "بوت المتجر على تيليجرام",
  description: "اربط بوت تيليجرام بالمتجر عبر محاولة قصيرة وتأكيد واحد من لوحة التاجر. لا يتم الربط من مجرد بدء المحادثة.",
  disabledNotice: "ربط البوت غير مفعّل في هذه البيئة. يلزم اعتماد بيئة الاختبار أولًا.",
  setupTitle: "ربط بوت جديد",
  tokenLabel: "رمز بوت تيليجرام",
  tokenHint: "أدخل رمز البوت من BotFather. يُشفَّر الرمز ولا يظهر مرة أخرى في الواجهة.",
  create: "إنشاء رابط ربط",
  creating: "جارٍ التحقق من البوت…",
  retryCreate: "إعادة المحاولة بنفس المحاولة",
  openTelegram: "فتح البوت في تيليجرام",
  waiting: "افتح الرابط في تيليجرام وأرسل بدء المحادثة. سيتحقق النظام من حسابك ثم يعود للتأكيد هنا.",
  candidateTitle: "حساب تيليجرام جاهز للتأكيد",
  candidateBody: "تم التحقق من بدء المحادثة. راجع الحساب ثم أكد الربط مرة واحدة.",
  candidateWithoutUsername: "بدون اسم مستخدم",
  confirm: "تأكيد ربط المتجر",
  confirming: "جارٍ التأكيد…",
  confirmed: "تم تفعيل بوت المتجر.",
  expires: "تنتهي المحاولة",
  expired: "انتهت صلاحية المحاولة. أنشئ محاولة جديدة.",
  ambiguous: "استُخدمت المحاولة من أكثر من حساب. أنشئ محاولة جديدة.",
  superseded: "استُبدلت المحاولة بمحاولة أحدث.",
  newAttempt: "محاولة ربط جديدة",
  connectionActive: "البوت مرتبط بالمتجر",
  storeLinkTitle: "رابط المتجر",
  storeLinkHint: "شارك هذا الرابط مع العملاء لفتح بوت المتجر مباشرة.",
  storeLinkLabel: "رابط بوت المتجر للمشتري",
  copyStoreLink: "نسخ رابط المتجر",
  linkCopied: "تم نسخ رابط المتجر",
  linkCopyFailed: "تعذر النسخ. حدد الرابط وانسخه يدويًا.",
  state: {
    label: "حالة بوت المتجر",
    checking: "جارٍ التحقق من حالة الربط…",
    unlinked: "غير مربوط",
    linking: "بانتظار تأكيد الربط",
    connected: "متصل",
  },
  tokenRequired: "أدخل رمز البوت أولًا لتفعيل الربط.",
  botLabel: "البوت",
  sellerLabel: "حساب تاجر تيليجرام",
  sellerWithoutUsername: "بدون اسم مستخدم",
  linkingState: "قيد الربط",
  readOnly: "المتجر موقوف. لا يمكن تغيير ربط البوت الآن.",
  approvalNote: "لا يتم إرسال أي رسائل فعلية في هذه البيئة.",
};

const en: ChannelCopy = {
  title: "Telegram store bot",
  description: "Attach a Telegram bot with a short attempt and one merchant confirmation. Starting the bot alone never binds the store.",
  disabledNotice: "Bot linking is disabled in this environment. Staging approval is required first.",
  setupTitle: "Connect a bot",
  tokenLabel: "Telegram bot token",
  tokenHint: "Enter the bot token from BotFather. The token is encrypted and never shown again in the UI.",
  create: "Create secure link",
  creating: "Verifying the bot…",
  retryCreate: "Retry the same attempt",
  openTelegram: "Open the bot in Telegram",
  waiting: "Open the link in Telegram and start the chat. The system verifies the account, then you confirm here.",
  candidateTitle: "Telegram account ready to confirm",
  candidateBody: "The chat start was verified. Review the account, then confirm the link once.",
  candidateWithoutUsername: "no username",
  confirm: "Confirm store link",
  confirming: "Confirming…",
  confirmed: "The store bot is active.",
  expires: "Attempt expires",
  expired: "The attempt expired. Start a new attempt.",
  ambiguous: "More than one account used this attempt. Start a new attempt.",
  superseded: "A newer attempt replaced this one.",
  newAttempt: "New link attempt",
  connectionActive: "The bot is connected",
  storeLinkTitle: "Store link",
  storeLinkHint: "Share this link with customers to open your store bot directly.",
  storeLinkLabel: "Buyer store bot link",
  copyStoreLink: "Copy store link",
  linkCopied: "Store link copied",
  linkCopyFailed: "Couldn't copy. Select the link and copy it manually.",
  state: {
    label: "Store bot status",
    checking: "Checking the link status…",
    unlinked: "Not linked",
    linking: "Waiting for link confirmation",
    connected: "Connected",
  },
  tokenRequired: "Enter the bot token first to start linking.",
  botLabel: "Bot",
  sellerLabel: "Merchant Telegram account",
  sellerWithoutUsername: "no username",
  linkingState: "Linking",
  readOnly: "The store is suspended. The bot link cannot change now.",
  approvalNote: "No live Telegram messages are sent in this environment.",
};

export const channelCopy: Record<Locale, ChannelCopy> = { ar, en };
