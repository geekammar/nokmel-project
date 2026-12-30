import type { Locale } from "./locale";

export type MerchantV2OrdersCopy = {
  viewerReadOnlyNotice: string;
  activePausedHint: string;
  emptyAllTitle: string;
  emptyAttentionTitle: string;
  emptyTransfersTitle: string;
  emptyPageTitle: string;
  emptyClearFilter: string;
  paymentSectionUnpaidHint: string;
  handoverNoCarrierHint: string;
  shipOptionalHint: string;
  rejectSheetTitle: string;
  rejectLateSheetTitle: string;
  rejectSheetClose: string;
  rejectSheetCancel: string;
  cancelSheetTitle: string;
  cancelPickupSheetTitle: string;
  cancelSheetClose: string;
  cancelSheetCancel: string;
  cancelNoRefundNote: string;
  historyToggleHint: string;
  refundDueBannerTitle: string;
  deliveryOnlyLabel: string;
  pickupOnlyLabel: string;
  inlineScreenshotAlt: string;
  protectedEvidenceHint: string;
  codNotPrepaidHint: string;
  shippedNotDeliveredHint: string;
  viewScreenshotNewTab: string;
  retrySameKeyNotice: string;
};

export const merchantV2OrdersCopy: Record<Locale, MerchantV2OrdersCopy> = {
  ar: {
    viewerReadOnlyNotice: "وضع قراءة فقط: لا تملك صلاحية تعديل حالة الطلبات أو مراجعة الدفع.",
    activePausedHint: "استقبال الطلبات الجديدة متوقف مؤقتًا، لكن يمكنك مواصلة معالجة الطلبات القائمة.",
    emptyAllTitle: "لا توجد طلبات بعد",
    emptyAttentionTitle: "كل الطلبات تحت السيطرة",
    emptyTransfersTitle: "لا توجد تحويلات للمراجعة",
    emptyPageTitle: "لا توجد طلبات أخرى في هذه الصفحة",
    emptyClearFilter: "عرض كل الطلبات",
    paymentSectionUnpaidHint: "لا يُعد الطلب مدفوعًا إلا بعد تأكيد التحويل أو تسجيل تحصيل النقد.",
    handoverNoCarrierHint: "يُسجَّل التسليم للشحن داخل Nokmel فقط دون تتبع خارجي مباشر.",
    shipOptionalHint: "يمكنك إضافة اسم شركة التوصيل أو رقم التتبع اختياريًا إن وُجدا.",
    rejectSheetTitle: "تأكيد رفض التحويل وإلغاء الطلب",
    rejectLateSheetTitle: "تأكيد رفض الإثبات المتأخر",
    rejectSheetClose: "إغلاق نافذة الرفض",
    rejectSheetCancel: "العودة للمراجعة",
    cancelSheetTitle: "تأكيد إلغاء الطلب قبل الشحن",
    cancelPickupSheetTitle: "تأكيد إلغاء الطلب قبل التسليم",
    cancelSheetClose: "إغلاق نافذة الإلغاء",
    cancelSheetCancel: "الاحتفاظ بالطلب",
    cancelNoRefundNote: "لا يتضمن هذا الإجراء ردّ أموال تلقائي.",
    historyToggleHint: "اضغط لعرض أو إخفاء سجل الأحداث والتعديلات.",
    refundDueBannerTitle: "مطلوب تسوية ردّ المبلغ",
    deliveryOnlyLabel: "توصيل للعنوان",
    pickupOnlyLabel: "استلام من المتجر",
    inlineScreenshotAlt: "إثبات التحويل المرفق بالطلب",
    protectedEvidenceHint: "إثبات الدفع محمي ويُعرض لأعضاء المتجر المصرح لهم فقط.",
    codNotPrepaidHint: "الدفع عند الاستلام لم يُحصَّل بعد.",
    shippedNotDeliveredHint: "الطلب سُلِّم للشحن ولم يُؤكَّد وصوله للمشتري بعد.",
    viewScreenshotNewTab: "فتح الصورة في تبويب مستقل",
    retrySameKeyNotice: "عند عدم تأكيد النتيجة، لا تُرسل عملية جديدة؛ تحقق من الحالة أو أعد نفس الطلب.",
  },
  en: {
    viewerReadOnlyNotice: "Read-only access: you do not have permission to update orders or review payments.",
    activePausedHint: "New order intake is paused, but existing orders can still be processed.",
    emptyAllTitle: "No orders yet",
    emptyAttentionTitle: "All caught up",
    emptyTransfersTitle: "No transfers to review",
    emptyPageTitle: "No more orders on this page",
    emptyClearFilter: "View all orders",
    paymentSectionUnpaidHint: "An order is not paid until the transfer is verified or cash collection is recorded.",
    handoverNoCarrierHint: "Handover is recorded inside Nokmel only, with no live external tracking.",
    shipOptionalHint: "Carrier name and tracking number are optional if available.",
    rejectSheetTitle: "Confirm rejecting transfer & cancelling order",
    rejectLateSheetTitle: "Confirm rejecting late transfer proof",
    rejectSheetClose: "Close rejection sheet",
    rejectSheetCancel: "Back to review",
    cancelSheetTitle: "Confirm cancel before shipping",
    cancelPickupSheetTitle: "Confirm cancel before handover",
    cancelSheetClose: "Close cancellation sheet",
    cancelSheetCancel: "Keep order",
    cancelNoRefundNote: "This action does not issue an automatic refund.",
    historyToggleHint: "Select to expand or collapse the full event audit log.",
    refundDueBannerTitle: "Refund settlement required",
    deliveryOnlyLabel: "Delivery",
    pickupOnlyLabel: "Store pickup",
    inlineScreenshotAlt: "Transfer proof attached to this order",
    protectedEvidenceHint: "Payment evidence is protected and visible only to authorized store members.",
    codNotPrepaidHint: "Cash on delivery has not been collected yet.",
    shippedNotDeliveredHint: "The order was handed to shipping and has not been confirmed delivered yet.",
    viewScreenshotNewTab: "Open image in a new tab",
    retrySameKeyNotice: "If an outcome is unconfirmed, do not start a duplicate action; check status or retry the same request.",
  },
};
