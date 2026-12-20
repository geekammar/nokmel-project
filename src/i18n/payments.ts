import type { Locale } from "./locale";

type PaymentStatus =
  | "cod_pending"
  | "cod_collected"
  | "cod_cancelled"
  | "wallet_awaiting_proof"
  | "wallet_under_review"
  | "wallet_verified"
  | "wallet_rejected"
  | "wallet_expired"
  | "wallet_cancelled"
  | "wallet_refund_due";

type PaymentMethod = "cod" | "manual_wallet";

export type PaymentsCopy = {
  cod: {
    title: string;
    description: string;
    enabled: string;
    save: string;
    saved: string;
    noMethods: string;
  };
  wallet: {
    title: string;
    description: string;
    summaryTitle: string;
    summaryDetail: string;
    activate: string;
    enabled: string;
    recipientName: string;
    recipientPhone: string;
    instructionsAr: string;
    instructionsEn: string;
    expiryHours: string;
    deadline: string;
    expiryHint: string;
    save: string;
    saved: string;
    disabledHint: string;
    mobileHint: string;
  };
  review: {
    title: string;
    description: string;
    method: string;
    status: string;
    amount: string;
    recipient: string;
    senderPhone: string;
    reference: string;
    screenshot: string;
    submittedAt: string;
    reviewedAt: string;
    reviewer: string;
    reason: string;
    reasonHint: string;
    decision: string;
    verify: string;
    reject: string;
    verifyHint: string;
    rejectHint: string;
    pending: string;
    notReviewable: string;
    noEvidence: string;
    lateTitle: string;
    lateBody: string;
    exceptionOpen: string;
    exceptionClosed: string;
    viewScreenshot: string;
    saving: string;
    success: string;
    stale: string;
    readOnly: string;
    actionRequired: string;
    waitingForBuyer: string;
    paidConfirmed: string;
  };
  labels: {
    status: Record<PaymentStatus, string>;
    method: Record<PaymentMethod, string>;
    decision: Record<"verified" | "rejected", string>;
  };
};

const ar: PaymentsCopy = {
  cod: {
    title: "الدفع عند الاستلام",
    description: "يختار المشتري هذه الطريقة عند إتمام الطلب ويدفع عند استلامه. الإيقاف يخص الطلبات الجديدة.",
    enabled: "تفعيل الدفع عند الاستلام",
    save: "حفظ إعداد الدفع عند الاستلام",
    saved: "تم حفظ إعداد الدفع عند الاستلام.",
    noMethods: "عند إيقاف كل طرق الدفع، يمكن للمشتري التصفح وحفظ السلة، ويتوقف إتمام الطلب.",
  },
  wallet: {
    title: "فودافون كاش — تحويل يدوي",
    description:
      "أضف رقم محفظة المتجر والتعليمات التي يراها العميل بعد إنشاء طلب التحويل. يبقى الدفع يدويًا حتى يراجع التاجر إثبات التحويل.",
    summaryTitle: "فودافون كاش — تحويل يدوي",
    summaryDetail:
      "أضف رقم محفظة المتجر وتعليمات التحويل. يرسل المشتري إثباتًا وتراجعه أنت قبل اعتماد الدفع.",
    activate: "تفعيل المحفظة اليدوية",
    enabled: "تفعيل الدفع بفودافون كاش",
    recipientName: "اسم مستلم التحويل",
    recipientPhone: "رقم محفظة المستلم",
    instructionsAr: "تعليمات إضافية بالعربية",
    instructionsEn: "تعليمات إضافية بالإنجليزية",
    expiryHours: "مهلة التحويل بالساعات",
    deadline: "آخر موعد للتحويل",
    expiryHint: "من 1 إلى 168 ساعة. تُلغى الطلبات غير المدفوعة وتُفرج حجوزاتها بعد المهلة.",
    save: "حفظ إعدادات المحفظة",
    saved: "تم حفظ إعدادات فودافون كاش.",
    disabledHint: "عند التعطيل يظهر الدفع عند الاستلام فقط للعملاء الجدد.",
    mobileHint: "راجع الاسم والرقم قبل التفعيل؛ يظهران في تعليمات الطلب.",
  },
  review: {
    title: "مراجعة إثبات التحويل",
    description:
      "إثبات التحويل لا يؤكد الدفع. راجع الهاتف والمرجع أو الصورة ثم اعتمد أو ارفض التحويل مع تسجيل السبب.",
    method: "طريقة الدفع",
    status: "حالة الدفع",
    amount: "مبلغ الطلب",
    recipient: "المستلم",
    senderPhone: "هاتف المُرسل",
    reference: "مرجع التحويل",
    screenshot: "صورة التحويل",
    submittedAt: "وقت الإرسال",
    reviewedAt: "وقت المراجعة",
    reviewer: "المراجع",
    reason: "سبب القرار",
    reasonHint: "اكتب سببًا من 3 أحرف على الأقل لتأكيد القرار.",
    decision: "القرار",
    verify: "اعتماد التحويل",
    reject: "رفض التحويل",
    verifyHint: "أكّد أنك استلمت المبلغ فعليًا في محفظة المتجر. بعد الاعتماد يُسمح بالشحن.",
    rejectHint: "يلزم سبب. الرفض يلغي الطلب قبل الشحن ويفرج عن حجز المخزون.",
    pending: "بانتظار مراجعة التاجر. لا يُعد الطلب مدفوعًا بعد.",
    notReviewable: "أُغلق الطلب قبل اعتماد هذا الإثبات. راجع الاستثناء المالي أو سجل الدفع.",
    noEvidence: "لم يرسل العميل إثبات تحويل بعد.",
    lateTitle: "استثناء مالي — إثبات متأخر",
    lateBody:
      "وصل إثبات التحويل بعد إغلاق الطلب. مراجعته تسجل قرارًا ماليًا فقط ولا تعيد فتح الطلب ولا تحجز المخزون.",
    exceptionOpen: "استثناء مالي مفتوح",
    exceptionClosed: "تمت مراجعة الاستثناء المالي",
    viewScreenshot: "عرض الصورة",
    saving: "جارٍ الحفظ…",
    success: "تم تسجيل قرار مراجعة التحويل.",
    stale: "تغيّر الطلب. أعد تحميل الصفحة قبل المحاولة.",
    readOnly: "المتجر موقوف. مراجعة التحويلات للقراءة فقط.",
    actionRequired: "راجع إثبات التحويل الآن.",
    waitingForBuyer: "بانتظار إثبات التحويل من العميل.",
    paidConfirmed: "تم التحقق من التحويل.",
  },
  labels: {
    status: {
      cod_pending: "COD بانتظار التحصيل",
      cod_collected: "تم تحصيل COD",
      cod_cancelled: "COD ملغى",
      wallet_awaiting_proof: "بانتظار إثبات التحويل",
      wallet_under_review: "إثبات التحويل قيد المراجعة",
      wallet_verified: "تم التحقق من التحويل",
      wallet_rejected: "رُفض إثبات التحويل",
      wallet_expired: "انتهت مهلة التحويل",
      wallet_cancelled: "أُلغي التحويل مع الطلب",
      wallet_refund_due: "مطلوب رد المبلغ",
    },
    method: {
      cod: "الدفع عند الاستلام",
      manual_wallet: "فودافون كاش — تحويل يدوي",
    },
    decision: {
      verified: "معتمد",
      rejected: "مرفوض",
    },
  },
};

const en: PaymentsCopy = {
  cod: {
    title: "Cash on delivery",
    description: "Buyers can select this method at checkout and pay when the order arrives. Turning it off applies to new orders.",
    enabled: "Enable cash on delivery",
    save: "Save cash on delivery setting",
    saved: "Cash on delivery setting saved.",
    noMethods: "When every payment method is off, buyers can browse and keep a cart. Checkout pauses.",
  },
  wallet: {
    title: "Vodafone Cash — manual transfer",
    description:
      "Add the store wallet number and the instructions the buyer sees after placing a transfer order. Payment stays manual until the merchant reviews the transfer proof.",
    summaryTitle: "Vodafone Cash — manual transfer",
    summaryDetail:
      "Add the store wallet number and transfer instructions. The buyer submits proof and you review it before accepting the payment.",
    activate: "Activate the manual wallet",
    enabled: "Enable Vodafone Cash payments",
    recipientName: "Transfer recipient name",
    recipientPhone: "Recipient wallet number",
    instructionsAr: "Additional instructions in Arabic",
    instructionsEn: "Additional instructions in English",
    expiryHours: "Transfer deadline in hours",
    deadline: "Transfer deadline",
    expiryHint: "1 to 168 hours. Unpaid orders are cancelled and their reservations released after the deadline.",
    save: "Save wallet settings",
    saved: "Vodafone Cash settings saved.",
    disabledHint: "When disabled, new buyers see cash on delivery only.",
    mobileHint: "Check the name and number before enabling; both appear in order instructions.",
  },
  review: {
    title: "Transfer proof review",
    description:
      "Transfer proof does not mark an order paid. Review the sender phone, reference or screenshot, then verify or reject with a recorded reason.",
    method: "Payment method",
    status: "Payment status",
    amount: "Order amount",
    recipient: "Recipient",
    senderPhone: "Sender phone",
    reference: "Transfer reference",
    screenshot: "Transfer screenshot",
    submittedAt: "Submitted",
    reviewedAt: "Reviewed",
    reviewer: "Reviewer",
    reason: "Decision reason",
    reasonHint: "Enter at least 3 characters to confirm your decision.",
    decision: "Decision",
    verify: "Verify transfer",
    reject: "Reject transfer",
    verifyHint: "Confirm you actually received the amount in the store wallet. Shipping is allowed after verification.",
    rejectHint: "A reason is required. Rejection cancels the pre-shipment order and releases its stock reservation.",
    pending: "Waiting for merchant review. The order is not paid yet.",
    notReviewable: "The order closed before this proof was approved. Review the financial exception or payment history.",
    noEvidence: "The buyer has not submitted transfer proof yet.",
    lateTitle: "Financial exception — late proof",
    lateBody:
      "The transfer proof arrived after the order closed. Reviewing it records a financial decision only; it does not reopen the order or reserve stock.",
    exceptionOpen: "Open financial exception",
    exceptionClosed: "Financial exception reviewed",
    viewScreenshot: "View screenshot",
    saving: "Saving…",
    success: "The transfer review decision was recorded.",
    stale: "The order changed. Reload before trying again.",
    readOnly: "The store is suspended. Transfer reviews are read only.",
    actionRequired: "Review the transfer proof now.",
    waitingForBuyer: "Waiting for the buyer's transfer proof.",
    paidConfirmed: "The transfer is verified.",
  },
  labels: {
    status: {
      cod_pending: "COD pending",
      cod_collected: "COD collected",
      cod_cancelled: "COD cancelled",
      wallet_awaiting_proof: "Awaiting transfer proof",
      wallet_under_review: "Transfer proof under review",
      wallet_verified: "Transfer verified",
      wallet_rejected: "Transfer proof rejected",
      wallet_expired: "Transfer expired",
      wallet_cancelled: "Transfer cancelled with order",
      wallet_refund_due: "Refund due",
    },
    method: {
      cod: "Cash on delivery",
      manual_wallet: "Vodafone Cash — manual transfer",
    },
    decision: {
      verified: "Verified",
      rejected: "Rejected",
    },
  },
};

export const paymentsCopy: Record<Locale, PaymentsCopy> = { ar, en };
