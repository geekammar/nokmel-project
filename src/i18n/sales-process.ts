import type { Locale } from "./locale";

export type SalesProcessCopy = {
  intro: string;
  fulfillmentSummaryTitle: string;
  fulfillmentSummaryHint: string;
  manageFulfillment: string;
  deliveryCustomerTitle: string;
  deliveryCustomerHint: string;
  phoneRequiredForDelivery: string;
  name: string;
  phone: string;
  required: string;
  optional: string;
  hidden: string;
  quantityTitle: string;
  quantityEnabled: string;
  quantityHint: string;
  inventoryTitle: string;
  inventoryEnabled: string;
  inventoryHint: string;
  inventoryImpactOn: string;
  inventoryImpactOff: string;
  inventoryReviewRequired: string;
  inventoryReviewConfirm: string;
  inventoryReviewRecorded: string;
  inventoryReservations: string;
  inventoryManage: string;
  inventoryStockReview: {
    open: string;
    title: string;
    explanation: string;
    savedQuantity: string;
    empty: string;
    firstPage: string;
    next: string;
    close: string;
  };
  impactTitle: string;
  save: string;
  saving: string;
  saved: string;
  readOnly: string;
  fieldError: string;
};

const ar: SalesProcessCopy = {
  intro: "تحتوي هذه الصفحة على إعدادات طريقة البيع التي لا تتعلق مباشرة بالشحن: اسم عميل التوصيل، اختيار الكمية وتتبّع المخزون. طريقة التنفيذ وأسعار الشحن تُدار من صفحة «الشحن والتنفيذ».",
  fulfillmentSummaryTitle: "طريقة التنفيذ والشحن",
  fulfillmentSummaryHint: "يُدار اختيار التوصيل أو الاستلام، وأسعار الشحن ومناطق التوصيل من صفحة واحدة.",
  manageFulfillment: "فتح إعدادات الشحن والتنفيذ",
  deliveryCustomerTitle: "بيانات العميل في التوصيل",
  deliveryCustomerHint: "اسم العميل للتوصيل مستقل عن إعداد الاستلام. الهاتف مطلوب دائمًا للتوصيل. الاختياري يعرض زر تخطٍّ صريح، والمخفي لا يُنسخ من سلة قديمة إلى عرض سعر أو طلب جديد.",
  phoneRequiredForDelivery: "هاتف التواصل مطلوب في التوصيل ولا يمكن إخفاؤه.",
  name: "اسم العميل",
  phone: "هاتف التواصل",
  required: "مطلوب",
  optional: "اختياري مع زر تخطٍّ",
  hidden: "مخفي",
  quantityTitle: "اختيار الكمية",
  quantityEnabled: "السماح بأكثر من وحدة لكل صنف",
  quantityHint: "عند التعطيل تُسمح بوحدة واحدة لكل SKU. الإضافة مرة أخرى تحافظ على الوحدة الحالية، والسلال القديمة تعرض مسار تصحيح قبل التأكيد.",
  inventoryTitle: "تتبّع المخزون",
  inventoryEnabled: "تتبّع المخزون وخصمه عند التنفيذ",
  inventoryHint: "مفعّل افتراضيًا. عند الإيقاف تُباع المنتجات المنشورة دون اشتراط كمية متاحة، ولا تُنشأ حجوزات أو خصومات للطلبات الجديدة. الرصيد الحالي لا يُمسح.",
  inventoryImpactOn: "الطلبات الجديدة تفحص الرصيد المتاح وتحجز الكمية ثم تخصمها عند الشحن أو التسليم. الطلبات القائمة تحتفظ بوضع التتبّع المثبّت عند إنشائها.",
  inventoryImpactOff: "الطلبات الجديدة لا تفحص الرصيد ولا تحجز ولا تخصم عند الشحن أو التسليم، ولا يضيف إلغاؤها أو إرجاعها مخزونًا. الطلبات المتتبّعة السابقة تظل تستهلك حجوزاتها وتحرّرها وتعيد مخزونها وفق وضعها المثبّت.",
  inventoryReviewRequired: "قبل إعادة التفعيل راجع الرصيد الفعلي لكل منتج والحجوزات النشطة، ثم أكّد المراجعة صراحةً. لن تُمسح الأرصدة أو الحجوزات تلقائيًا.",
  inventoryReviewConfirm: "راجعت الرصيد الفعلي والحجوزات النشطة وأؤكد إعادة تفعيل التتبّع",
  inventoryReviewRecorded: "آخر مراجعة مسجلة",
  inventoryReservations: "الحجوزات النشطة",
  inventoryManage: "فتح إدارة المخزون",
  inventoryStockReview: {
    open: "راجع الأرصدة المحفوظة",
    title: "الأرصدة المحفوظة",
    explanation: "هذه الأرصدة ليست الكميات المتاحة للبيع. الطلبات الجديدة لا تخصم منها أثناء إيقاف التتبّع. قارنها بالمخزون الفعلي وراجع الحجوزات النشطة قبل إعادة التفعيل.",
    savedQuantity: "الرصيد المحفوظ:",
    empty: "لا توجد منتجات لعرض أرصدتها.",
    firstPage: "أول صفحة",
    next: "الأرصدة التالية",
    close: "إغلاق مراجعة الأرصدة",
  },
  impactTitle: "ما الذي يتغير بعد الحفظ؟",
  save: "حفظ طريقة البيع",
  saving: "جارٍ الحفظ…",
  saved: "حُفظت طريقة البيع. الطلبات الجديدة ستستخدم الإعداد الجديد.",
  readOnly: "المتجر موقوف. يمكنك مراجعة الإعداد فقط.",
  fieldError: "راجع الحقول المحددة ثم أعد المحاولة.",
};

const en: SalesProcessCopy = {
  intro: "This page holds the sales-process settings that are not directly about shipping: the delivery customer name, quantity selection and inventory tracking. The fulfillment method and shipping pricing live on the Shipping & Fulfillment page.",
  fulfillmentSummaryTitle: "Fulfillment and shipping",
  fulfillmentSummaryHint: "Delivery or pickup, shipping pricing and delivery zones are managed from one page.",
  manageFulfillment: "Open Shipping & Fulfillment settings",
  deliveryCustomerTitle: "Customer fields for delivery",
  deliveryCustomerHint: "The delivery customer name is independent of pickup. The contact phone is always required for delivery. Optional shows an explicit skip; hidden never copies a stale cart value to a new quote or order.",
  phoneRequiredForDelivery: "The contact phone is required for delivery and cannot be hidden.",
  name: "Customer name",
  phone: "Contact phone",
  required: "Required",
  optional: "Optional with an explicit skip",
  hidden: "Hidden",
  quantityTitle: "Quantity selection",
  quantityEnabled: "Allow more than one unit per SKU",
  quantityHint: "When disabled, one unit per SKU is allowed. Adding again keeps the current unit, and older carts show a correction path before confirmation.",
  inventoryTitle: "Inventory tracking",
  inventoryEnabled: "Track inventory and deduct it on fulfillment",
  inventoryHint: "Enabled by default. When disabled, published products are sold without an available-quantity requirement, and new orders create no reservations or deductions. Current balances are never cleared.",
  inventoryImpactOn: "New orders check available stock, reserve the quantity and deduct it on shipment or handover. Existing orders keep the tracking mode pinned when they were created.",
  inventoryImpactOff: "New orders skip stock checks, reservations and fulfillment deductions, and cancelling or returning them adds no stock. Earlier tracked orders still consume, release and restock their reservations under their pinned mode.",
  inventoryReviewRequired: "Before re-enabling, review each product's on-hand stock and the active reservations, then confirm the review explicitly. Balances and reservations are not cleared automatically.",
  inventoryReviewConfirm: "I reviewed on-hand stock and active reservations and confirm re-enabling tracking",
  inventoryReviewRecorded: "Last recorded review",
  inventoryReservations: "Active reservations",
  inventoryManage: "Open inventory management",
  inventoryStockReview: {
    open: "Review saved stock counts",
    title: "Saved stock counts",
    explanation: "These counts are not available-to-sell quantities. New orders do not deduct from them while tracking is off. Compare with your physical stock and review active reservations before re-enabling tracking.",
    savedQuantity: "Saved count:",
    empty: "There are no products to review yet.",
    firstPage: "First page",
    next: "Next stock counts",
    close: "Close stock review",
  },
  impactTitle: "What changes after saving?",
  save: "Save sales process",
  saving: "Saving…",
  saved: "Sales process saved. New orders will use the new setting.",
  readOnly: "The store is suspended. You can review this setting only.",
  fieldError: "Review the highlighted fields and try again.",
};

export const salesProcessCopy: Record<Locale, SalesProcessCopy> = { ar, en };
