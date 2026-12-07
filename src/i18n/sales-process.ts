import type { Locale } from "./locale";

export type SalesProcessCopy = {
  intro: string;
  methodTitle: string;
  methodHint: string;
  delivery: string;
  deliveryDetail: string;
  pickup: string;
  pickupDetail: string;
  instructionsTitle: string;
  instructionsAr: string;
  instructionsEn: string;
  instructionsHint: string;
  customerTitle: string;
  customerHint: string;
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
  paymentTitle: string;
  walletReady: string;
  walletDisabled: string;
  walletIncomplete: string;
  verificationNote: string;
  managePayments: string;
  impactTitle: string;
  deliveryImpact: string;
  pickupImpact: string;
  save: string;
  saving: string;
  saved: string;
  readOnly: string;
  fixPayment: string;
  instructionsError: string;
  fieldError: string;
};

const ar: SalesProcessCopy = {
  intro: "طريقة واحدة لكل متجر في هذه المرحلة. يحدد الاختيار الخطوات والحقول وطريقة الدفع. راجع الأثر قبل الحفظ.",
  methodTitle: "طريقة تنفيذ الطلب",
  methodHint: "التوصيل يحفظ العنوان والمنطقة ورسوم الشحن ووسائل الدفع الحالية كما هي. يمكن ضبط اسم العميل للتوصيل بشكل مستقل، وهاتف التواصل مطلوب دائمًا.",
  delivery: "التوصيل",
  deliveryDetail: "الهاتف والعنوان والمنطقة ورسوم الشحن مطلوبة. اسم العميل قابل للضبط، ووسائل الدفع الحالية متاحة كما هي.",
  pickup: "الاستلام من المتجر",
  pickupDetail: "لا عنوان ولا منطقة ولا رسوم شحن. تظهر تعليمات الاستلام للمشتري، والدفع المتاح هو المحفظة اليدوية فقط.",
  instructionsTitle: "تعليمات الاستلام",
  instructionsAr: "تعليمات الاستلام بالعربية",
  instructionsEn: "تعليمات الاستلام بالإنجليزية",
  instructionsHint: "تظهر في مراجعة الطلب وإيصاله وتعليمات الدفع. اكتب المكان والوقت وما يحتاجه المشتري.",
  customerTitle: "بيانات العميل في الاستلام",
  customerHint: "في الاستلام يمكن اختيار الاسم والهاتف مطلوبًا أو اختياريًا بزر تخطٍّ أو مخفيًا. الحقول المخفية لا تُنسخ من سلة قديمة إلى عرض سعر أو طلب جديد.",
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
  paymentTitle: "توافق الدفع مع الاستلام",
  walletReady: "المحفظة اليدوية مفعّلة وجاهزة لاستلام الطلبات.",
  walletDisabled: "المحفظة اليدوية معطّلة. لا يمكن حفظ الاستلام أو إتمام طلبات استلام جديدة قبل تفعيلها.",
  walletIncomplete: "المحفظة مفعّلة لكن بيانات المستلم غير مكتملة. أكمل اسم ورقم مستلم التحويل أولًا.",
  verificationNote: "يُطلب التحقق من تحويل المحفظة قبل تعليم الطلب جاهزًا للاستلام وقبل التسليم.",
  managePayments: "فتح إعدادات الدفع",
  impactTitle: "ما الذي يتغير بعد الحفظ؟",
  deliveryImpact: "تظل رحلة التوصيل والعنوان والمنطقة ورسوم الشحن ووسائل الدفع عند الاستلام والمحفظة كما هي. يتغير طلب الاسم فقط. الطلبات القائمة لا تتأثر.",
  pickupImpact: "تُخفى خطوات العنوان والمنطقة، وتصبح رسوم الشحن صفرًا، ويُعرض الدفع بالمحفظة فقط. الطلبات القائمة تظل قابلة للمعالجة.",
  save: "حفظ طريقة البيع",
  saving: "جارٍ الحفظ…",
  saved: "حُفظت طريقة البيع. الطلبات الجديدة ستستخدم الإعداد الجديد.",
  readOnly: "المتجر موقوف. يمكنك مراجعة الإعداد فقط.",
  fixPayment: "فعّل المحفظة اليدوية وأكمل بيانات المستلم ثم أعد المحاولة.",
  instructionsError: "اكتب تعليمات استلام عربية وإنجليزية عند اختيار الاستلام.",
  fieldError: "راجع الحقول المحددة ثم أعد المحاولة.",
};

const en: SalesProcessCopy = {
  intro: "One fulfillment method per store at this stage. The choice drives steps, fields and payment. Review the impact before saving.",
  methodTitle: "Order fulfillment method",
  methodHint: "Delivery keeps the current address, zone, shipping fee and payment methods. The delivery customer name is configured independently, and the contact phone stays required.",
  delivery: "Delivery",
  deliveryDetail: "Phone, address, zone and shipping fee are required. The customer name is configurable, and current payment methods remain available.",
  pickup: "Store pickup",
  pickupDetail: "No address, zone or shipping fee. Buyers see pickup instructions, and the only payment method is the manual wallet.",
  instructionsTitle: "Pickup instructions",
  instructionsAr: "Pickup instructions in Arabic",
  instructionsEn: "Pickup instructions in English",
  instructionsHint: "Shown in order review, the receipt and payment instructions. Include the place, time and anything the buyer needs.",
  customerTitle: "Customer fields for pickup",
  customerHint: "Pickup allows the name and phone to be required, optional with an explicit skip, or hidden. Hidden fields are never copied to a new quote or order from a stale cart.",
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
  paymentTitle: "Pickup payment compatibility",
  walletReady: "The manual wallet is enabled and ready to receive pickup orders.",
  walletDisabled: "The manual wallet is disabled. Pickup cannot be saved or new pickup orders completed until it is enabled.",
  walletIncomplete: "The wallet is enabled but recipient details are incomplete. Complete the recipient name and phone first.",
  verificationNote: "A verified wallet transfer is required before the order can be marked ready for pickup and handed over.",
  managePayments: "Open payment settings",
  impactTitle: "What changes after saving?",
  deliveryImpact: "Delivery, address, zone, shipping fee and existing COD or wallet payment stay unchanged. Only the name requirement changes. Existing orders are not affected.",
  pickupImpact: "Address and zone steps are hidden, shipping becomes zero, and only wallet payment is shown. Existing orders remain processable.",
  save: "Save sales process",
  saving: "Saving…",
  saved: "Sales process saved. New orders will use the new setting.",
  readOnly: "The store is suspended. You can review this setting only.",
  fixPayment: "Enable the manual wallet and complete the recipient details, then try again.",
  instructionsError: "Add Arabic and English pickup instructions when pickup is selected.",
  fieldError: "Review the highlighted fields and try again.",
};

export const salesProcessCopy: Record<Locale, SalesProcessCopy> = { ar, en };
