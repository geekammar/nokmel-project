import type { Locale } from "./locale";

type FulfillmentStatus =
  | "pending"
  | "accepted"
  | "preparing"
  | "ready_for_pickup"
  | "shipped"
  | "delivered"
  | "collected"
  | "delivery_failed"
  | "cancelled"
  | "returned";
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
type NextAction =
  | "accept"
  | "prepare"
  | "ready_for_pickup"
  | "ship"
  | "retry_delivery"
  | "deliver"
  | "collect"
  | "review_transfer"
  | null;
type NextReason =
  | "awaiting_acceptance"
  | "awaiting_preparation"
  | "awaiting_pickup_ready"
  | "pickup_ready"
  | "awaiting_shipment"
  | "delivery_in_progress"
  | "delivery_failed"
  | "cod_pending"
  | "awaiting_transfer"
  | "transfer_under_review"
  | "payment_rejected"
  | "payment_expired"
  | "refund_due"
  | "late_transfer_exception"
  | "completed"
  | "wallet_completed"
  | "cancelled"
  | "returned";
type Source = "merchant_dashboard" | "merchant_tool";

export type OrdersCopy = {
  common: {
    title: string;
    description: string;
    backToStore: string;
    backToOrders: string;
    noNeedsAttention: string;
    viewAttentionTitle: string;
    viewTransfersTitle: string;
    noTransfers: string;
    allOrders: string;
    empty: string;
    emptyDetail: string;
    emptyAction: string;
    next: string;
    openOrder: string;
    orderNumber: string;
    customer: string;
    placedAt: string;
    total: string;
    nextStep: string;
    viewDetails: string;
    loading: string;
    status: string;
    payment: string;
    phone: string;
    address: string;
    zone: string;
    carrier: string;
    tracking: string;
    notSet: string;
    items: string;
    quantity: string;
    lineTotal: string;
    subtotal: string;
    shipping: string;
    revision: string;
    audit: string;
    noEvents: string;
    actor: string;
    source: string;
    command: string;
    timestamp: string;
    note: string;
    addressBefore: string;
    addressAfter: string;
    readOnly: string;
    orderUnavailable: string;
    returnedStockNotice: string;
    fulfillmentMethod: string;
    pickupInstructions: string;
    deliveryMethod: string;
    pickupMethod: string;
    pickupCollected: string;
  };
  list: {
    filters: string;
    views: { all: string; attention: string; transfers: string };
    whyStatus: string;
    transferReviewDetail: string;
    openTransfer: string;
    fulfillmentMethod: { delivery: string; pickup: string };
    firstPage: string;
    emptyPage: string;
  };
  labels: {
    fulfillment: Record<FulfillmentStatus, string>;
    payment: Record<PaymentStatus, string>;
    orderState: { needsAction: string; inProgress: string; noAction: string };
    facts: { order: string; fulfillment: string; payment: string };
    source: Record<Source, string>;
    command: Record<
      | "accept"
      | "prepare"
      | "ready_for_pickup"
      | "ship"
      | "deliver"
      | "collect"
      | "cancel"
      | "correct_address"
      | "fail_delivery"
      | "cod_follow_up"
      | "return_stock",
      string
    >;
  };
  next: {
    actions: Record<Exclude<NextAction, null>, string>;
    reasons: Record<NextReason, string>;
    none: string;
  };
  actions: {
    accept: string;
    prepare: string;
    readyForPickup: string;
    ship: string;
    shipNow: string;
    deliver: string;
    collect: string;
    collectPickup: string;
    retryDelivery: string;
    saving: string;
    cancelTitle: string;
    cancel: string;
    cancelHint: string;
    correctAddressTitle: string;
    correctAddress: string;
    saveAddress: string;
    addressHint: string;
    failDeliveryTitle: string;
    failDelivery: string;
    failDeliveryHint: string;
    codFollowUpTitle: string;
    codFollowUp: string;
    codFollowUpHint: string;
    returnStockTitle: string;
    returnStock: string;
    returnStockHint: string;
    recordReturnTitle: string;
    recordReturnHint: string;
    carrier: string;
    carrierPlaceholder: string;
    tracking: string;
    trackingPlaceholder: string;
    reason: string;
    note: string;
    optional: string;
    openForm: string;
    closeForm: string;
  };
  notices: {
    success: string;
    stale: string;
    readOnly: string;
    cancelReleasesStock: string;
    returnRequiresPhysicalStock: string;
  };
};

const ar: OrdersCopy = {
  common: {
    title: "الطلبات",
    description: "راجع الطلبات الواردة، وحدّد خطوة واحدة تالية لكل طلب. تُحدَّث الحالة من بيانات الطلب الأصلية.",
    backToStore: "العودة إلى المتجر",
    backToOrders: "العودة إلى الطلبات",
    noNeedsAttention: "لا توجد طلبات تحتاج انتباهك الآن.",
    viewAttentionTitle: "طلبات تحتاج إجراءً",
    viewTransfersTitle: "تحويلات بانتظار المراجعة",
    noTransfers: "لا توجد تحويلات بانتظار المراجعة.",
    allOrders: "كل الطلبات",
    empty: "لا توجد طلبات بعد.",
    emptyDetail: "بعد ربط بوت المتجر وفتح استقبال الطلبات، سيظهر أول طلب من مشترٍ هنا.",
    emptyAction: "عرض المنتجات",
    next: "التالي",
    openOrder: "فتح الطلب",
    orderNumber: "رقم الطلب",
    customer: "العميل",
    placedAt: "تاريخ الطلب",
    total: "الإجمالي",
    nextStep: "الخطوة التالية",
    viewDetails: "تفاصيل الطلب",
    loading: "جارٍ التحديث…",
    status: "حالة التنفيذ",
    payment: "حالة الدفع",
    phone: "الهاتف",
    address: "العنوان",
    zone: "منطقة الشحن",
    carrier: "شركة التوصيل",
    tracking: "رقم التتبع",
    notSet: "غير محدد",
    items: "المنتجات",
    quantity: "الكمية",
    lineTotal: "إجمالي البند",
    subtotal: "المجموع الفرعي",
    shipping: "الشحن",
    revision: "إصدار الطلب",
    audit: "سجل الإجراءات",
    noEvents: "لا توجد إجراءات مسجلة بعد.",
    actor: "المنفّذ",
    source: "المصدر",
    command: "الإجراء",
    timestamp: "الوقت",
    note: "الملاحظة",
    addressBefore: "العنوان قبل التصحيح",
    addressAfter: "العنوان بعد التصحيح",
    readOnly: "المتجر موقوف. يمكنك مراجعة الطلبات فقط.",
    orderUnavailable: "الطلب غير متاح.",
    returnedStockNotice: "أُعيد المخزون لهذا الطلب بعد إرجاع فعلي.",
    fulfillmentMethod: "طريقة التنفيذ",
    pickupInstructions: "تعليمات الاستلام",
    deliveryMethod: "توصيل",
    pickupMethod: "استلام من المتجر",
    pickupCollected: "تم الاستلام",
  },
  list: {
    filters: "تصفية الطلبات",
    views: { all: "كل الطلبات", attention: "يحتاج تدخلك", transfers: "مراجعة التحويلات" },
    whyStatus: "سبب الحالة",
    openTransfer: "عرض إثبات التحويل",
    transferReviewDetail: "إثباتات أرسلها المشترون. الطلبات التي لم يصل إثباتها بعد لا تظهر هنا.",
    fulfillmentMethod: { delivery: "توصيل", pickup: "استلام من المتجر" },
    firstPage: "الصفحة الأولى",
    emptyPage: "لا توجد طلبات أخرى في هذا العرض.",
  },
  labels: {
    fulfillment: {
      pending: "بانتظار القبول",
      accepted: "مقبول",
      preparing: "قيد التجهيز",
      ready_for_pickup: "جاهز للاستلام",
      shipped: "تم الشحن",
      delivered: "تم التوصيل",
      collected: "مكتمل",
      delivery_failed: "فشل التوصيل",
      cancelled: "ملغى",
      returned: "مرتجع",
    },
    payment: {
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
    orderState: {
      needsAction: "يحتاج إجراءك",
      inProgress: "قيد المتابعة",
      noAction: "لا يحتاج إجراء",
    },
    facts: { order: "الطلب", fulfillment: "التنفيذ", payment: "الدفع" },
    source: {
      merchant_dashboard: "لوحة التاجر",
      merchant_tool: "أداة مصرح بها",
    },
    command: {
      accept: "قبول الطلب",
      prepare: "بدء التجهيز",
      ready_for_pickup: "تحديد جاهز للاستلام",
      ship: "شحن",
      deliver: "تأكيد التوصيل",
      collect: "تحصيل COD",
      cancel: "إلغاء قبل الشحن",
      correct_address: "تصحيح العنوان",
      fail_delivery: "تسجيل فشل التوصيل",
      cod_follow_up: "متابعة COD",
      return_stock: "تسجيل إرجاع فعلي",
    },
  },
  next: {
    actions: {
      accept: "اقبل الطلب",
      prepare: "ابدأ التجهيز",
      ready_for_pickup: "حدّد الطلب جاهزًا للاستلام",
      ship: "اشحن الطلب",
      retry_delivery: "أعد محاولة التوصيل",
      deliver: "أكّد التوصيل",
      collect: "حصّل COD",
      review_transfer: "راجع إثبات التحويل",
    },
    reasons: {
      awaiting_acceptance: "الطلب جديد ويحتاج قرار القبول.",
      awaiting_preparation: "تم قبول الطلب وينتظر بدء التجهيز.",
      awaiting_pickup_ready: "التجهيز جارٍ وينتظر تعليم الطلب كجاهز للاستلام.",
      pickup_ready: "الطلب جاهز للاستلام وينتظر تسليمه للعميل.",
      awaiting_shipment: "التجهيز جارٍ وينتظر الشحن.",
      delivery_in_progress: "الطلب مع شركة التوصيل وينتظر تأكيد التوصيل.",
      delivery_failed: "فشلت محاولة التوصيل ويحتاج الطلب محاولة جديدة.",
      cod_pending: "تم التوصيل ولم يُحصَّل COD بعد.",
      awaiting_transfer: "الطلب بانتظار إثبات تحويل فودافون كاش قبل الشحن.",
      transfer_under_review: "أرسل العميل إثبات التحويل ويحتاج قرار مراجعة.",
      payment_rejected: "رُفض إثبات التحويل وأُلغي الطلب.",
      payment_expired: "انتهت مهلة التحويل وأُلغي الطلب.",
      refund_due: "تم إرجاع البضاعة بعد تحويل مؤكد ويحتاج المبلغ إلى تسوية.",
      late_transfer_exception: "وصل إثبات تحويل متأخر ويحتاج مراجعة كاستثناء مالي.",
      completed: "اكتمل الطلب وتحصيل COD.",
      wallet_completed: "تم تسليم الطلب والتحقق من تحويل المحفظة.",
      cancelled: "أُلغي الطلب قبل إتمامه.",
      returned: "تم تسجيل الإرجاع الفعلي.",
    },
    none: "لا توجد خطوة مطلوبة.",
  },
  actions: {
    accept: "قبول الطلب",
    prepare: "بدء التجهيز",
    readyForPickup: "تحديد جاهز للاستلام",
    ship: "شحن الطلب",
    shipNow: "تأكيد الشحن",
    deliver: "تأكيد التوصيل",
    collect: "تأكيد تحصيل COD",
    collectPickup: "تأكيد تسليم الطلب للعميل",
    retryDelivery: "إعادة محاولة التوصيل",
    saving: "جارٍ الحفظ…",
    cancelTitle: "إلغاء قبل الشحن",
    cancel: "إلغاء الطلب",
    cancelHint: "يلزم سبب. الإلغاء قبل الشحن يفرج عن الحجز فقط ولا يزيد المخزون.",
    correctAddressTitle: "تصحيح العنوان",
    correctAddress: "تصحيح العنوان",
    saveAddress: "حفظ العنوان",
    addressHint: "تصحيح العنوان مسموح قبل الشحن فقط، ويُسجَّل قبل/بعد في السجل.",
    failDeliveryTitle: "تسجيل فشل التوصيل",
    failDelivery: "تسجيل الفشل",
    failDeliveryHint: "يلزم سبب. يبقى الحجز مستهلكًا والمخزون مخفضًا حتى إجراء إرجاع فعلي.",
    codFollowUpTitle: "متابعة COD",
    codFollowUp: "حفظ المتابعة",
    codFollowUpHint: "سجّل ملاحظة متابعة للطلب الذي لم يُحصَّل COD بعد.",
    returnStockTitle: "إعادة مخزون مُرتجع",
    returnStock: "تأكيد الإرجاع الفعلي",
    returnStockHint: "استخدم هذا فقط بعد استلام المنتجات فعليًا. يعيد المخزون مرة واحدة ويغلق الطلب كمرتجع.",
    recordReturnTitle: "تسجيل إرجاع فعلي",
    recordReturnHint: "سجّل الإرجاع بعد استلام المنتجات فعليًا. رصيد المخزون لهذا الطلب غير متتبّع.",
    carrier: "شركة التوصيل (اختياري)",
    carrierPlaceholder: "مثال: أرامكس",
    tracking: "رقم التتبع (اختياري)",
    trackingPlaceholder: "رقم بوليصة الشحن",
    reason: "السبب",
    note: "ملاحظة",
    optional: "اختياري",
    openForm: "فتح",
    closeForm: "إغلاق",
  },
  notices: {
    success: "تم تنفيذ الإجراء وتحديث الطلب.",
    stale: "تغيّر الطلب من نافذة أخرى. أعد تحميل الصفحة قبل المحاولة.",
    readOnly: "الطلبات للقراءة فقط لأن المتجر موقوف.",
    cancelReleasesStock: "الإلغاء قبل الشحن يفرج عن الحجز دون تغيير المخزون.",
    returnRequiresPhysicalStock: "لا يُعاد المخزون إلا بإجراء إرجاع فعلي منفصل.",
  },
};

const en: OrdersCopy = {
  common: {
    title: "Orders",
    description: "Review incoming orders and act on one next step per order. Status is derived from canonical order data.",
    backToStore: "Back to store",
    backToOrders: "Back to orders",
    noNeedsAttention: "No orders need attention right now.",
    viewAttentionTitle: "Orders that need action",
    viewTransfersTitle: "Transfers awaiting review",
    noTransfers: "No transfers are awaiting review.",
    allOrders: "All orders",
    empty: "No orders yet.",
    emptyDetail: "Once your store bot is connected and open for orders, your first buyer order will appear here.",
    emptyAction: "View products",
    next: "Next",
    openOrder: "Open order",
    orderNumber: "Order number",
    customer: "Customer",
    placedAt: "Placed",
    total: "Total",
    nextStep: "Next step",
    viewDetails: "Order details",
    loading: "Updating…",
    status: "Fulfillment status",
    payment: "Payment status",
    phone: "Phone",
    address: "Address",
    zone: "Shipping zone",
    carrier: "Carrier",
    tracking: "Tracking",
    notSet: "Not set",
    items: "Items",
    quantity: "Quantity",
    lineTotal: "Line total",
    subtotal: "Subtotal",
    shipping: "Shipping",
    revision: "Order revision",
    audit: "Action audit",
    noEvents: "No actions recorded yet.",
    actor: "Actor",
    source: "Source",
    command: "Command",
    timestamp: "Time",
    note: "Note",
    addressBefore: "Address before correction",
    addressAfter: "Address after correction",
    readOnly: "The store is suspended. Orders are read only.",
    orderUnavailable: "The order is unavailable.",
    returnedStockNotice: "Stock was returned after an explicit physical return.",
    fulfillmentMethod: "Fulfillment method",
    pickupInstructions: "Pickup instructions",
    deliveryMethod: "Delivery",
    pickupMethod: "Store pickup",
    pickupCollected: "Collected",
  },
  list: {
    filters: "Order filters",
    views: { all: "All orders", attention: "Attention", transfers: "Transfer Review" },
    whyStatus: "Why this status?",
    openTransfer: "View transfer proof",
    transferReviewDetail: "Buyers have submitted proof for these orders. Orders still awaiting proof do not appear here.",
    fulfillmentMethod: { delivery: "Delivery", pickup: "Store pickup" },
    firstPage: "First page",
    emptyPage: "No more orders in this view.",
  },
  labels: {
    fulfillment: {
      pending: "Awaiting acceptance",
      accepted: "Accepted",
      preparing: "Preparing",
      ready_for_pickup: "Ready for pickup",
      shipped: "Shipped",
      delivered: "Delivered",
      collected: "Completed",
      delivery_failed: "Delivery failed",
      cancelled: "Cancelled",
      returned: "Returned",
    },
    payment: {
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
    orderState: {
      needsAction: "Needs your action",
      inProgress: "In progress",
      noAction: "No action needed",
    },
    facts: { order: "Order", fulfillment: "Fulfillment", payment: "Payment" },
    source: {
      merchant_dashboard: "Merchant dashboard",
      merchant_tool: "Authorized tool",
    },
    command: {
      accept: "Accept order",
      prepare: "Start preparing",
      ready_for_pickup: "Mark ready for pickup",
      ship: "Ship",
      deliver: "Confirm delivery",
      collect: "Collect COD",
      cancel: "Pre-shipment cancel",
      correct_address: "Correct address",
      fail_delivery: "Record failed delivery",
      cod_follow_up: "COD follow-up",
      return_stock: "Record physical return",
    },
  },
  next: {
    actions: {
      accept: "Accept the order",
      prepare: "Start preparing",
      ready_for_pickup: "Mark ready for pickup",
      ship: "Ship the order",
      retry_delivery: "Retry delivery",
      deliver: "Confirm delivery",
      collect: "Collect COD",
      review_transfer: "Review transfer proof",
    },
    reasons: {
      awaiting_acceptance: "The order is new and needs an acceptance decision.",
      awaiting_preparation: "The order was accepted and is waiting to be prepared.",
      awaiting_pickup_ready: "Preparing is in progress and the order is waiting to be marked ready for pickup.",
      pickup_ready: "The order is ready and waiting for the buyer to collect it.",
      awaiting_shipment: "Preparing is in progress and the order is waiting to ship.",
      delivery_in_progress: "The order is with the carrier and needs delivery confirmation.",
      delivery_failed: "The delivery attempt failed and the order needs another attempt.",
      cod_pending: "The order was delivered and COD has not been collected yet.",
      awaiting_transfer: "The order is waiting for Vodafone Cash transfer proof before shipping.",
      transfer_under_review: "The buyer submitted transfer proof and it needs a review decision.",
      payment_rejected: "The transfer proof was rejected and the order was cancelled.",
      payment_expired: "The transfer deadline passed and the order was cancelled.",
      refund_due: "Goods were returned after a verified transfer and the amount needs settlement.",
      late_transfer_exception: "Late transfer proof arrived and needs financial exception review.",
      completed: "The order is complete and COD was collected.",
      wallet_completed: "The order was delivered and the wallet transfer was verified.",
      cancelled: "The order was cancelled before fulfillment was completed.",
      returned: "The physical return was recorded.",
    },
    none: "No action is required.",
  },
  actions: {
    accept: "Accept order",
    prepare: "Start preparing",
    readyForPickup: "Mark ready for pickup",
    ship: "Ship order",
    shipNow: "Confirm shipment",
    deliver: "Confirm delivery",
    collect: "Confirm COD collected",
    collectPickup: "Confirm buyer pickup",
    retryDelivery: "Retry delivery",
    saving: "Saving…",
    cancelTitle: "Cancel before shipping",
    cancel: "Cancel order",
    cancelHint: "A reason is required. Pre-shipment cancellation releases the reservation only and does not restock.",
    correctAddressTitle: "Correct address",
    correctAddress: "Correct address",
    saveAddress: "Save address",
    addressHint: "Address corrections are allowed before shipping only and record before/after in the audit.",
    failDeliveryTitle: "Record failed delivery",
    failDelivery: "Record failure",
    failDeliveryHint: "A reason is required. The reservation stays consumed and stock stays reduced until an explicit return.",
    codFollowUpTitle: "COD follow-up",
    codFollowUp: "Save follow-up",
    codFollowUpHint: "Record a follow-up note for an order whose COD is still pending.",
    returnStockTitle: "Restock physical return",
    returnStock: "Confirm physical return",
    returnStockHint: "Use only after the products were physically received. Restocks once and closes the order as returned.",
    recordReturnTitle: "Record physical return",
    recordReturnHint: "Record the return once the products are physically received. Inventory is untracked for this order.",
    carrier: "Carrier (optional)",
    carrierPlaceholder: "For example, Aramex",
    tracking: "Tracking number (optional)",
    trackingPlaceholder: "Shipment tracking reference",
    reason: "Reason",
    note: "Note",
    optional: "optional",
    openForm: "Open",
    closeForm: "Close",
  },
  notices: {
    success: "The action was applied and the order was updated.",
    stale: "The order changed in another window. Reload before trying again.",
    readOnly: "Orders are read only because the store is suspended.",
    cancelReleasesStock: "Pre-shipment cancellation releases the reservation without changing stock.",
    returnRequiresPhysicalStock: "Stock is restored only through the separate physical-return action.",
  },
};

export const ordersCopy: Record<Locale, OrdersCopy> = { ar, en };
