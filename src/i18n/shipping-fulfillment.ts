import type { Locale } from "./locale";

export type ShippingFulfillmentCopy = {
  intro: string;
  methodTitle: string;
  methodHint: string;
  delivery: string;
  deliveryDetail: string;
  pickup: string;
  pickupDetail: string;
  pickupInstructionsTitle: string;
  pickupInstructionsHint: string;
  pickupInstructionsAr: string;
  pickupInstructionsEn: string;
  pickupCustomerTitle: string;
  pickupCustomerHint: string;
  name: string;
  phone: string;
  required: string;
  optional: string;
  hidden: string;
  pickupPaymentTitle: string;
  walletReady: string;
  walletDisabled: string;
  walletIncomplete: string;
  verificationNote: string;
  managePayments: string;
  pricingTitle: string;
  pricingHint: string;
  pricingFree: string;
  pricingFreeDetail: string;
  pricingFixed: string;
  pricingFixedDetail: string;
  pricingArea: string;
  pricingAreaDetail: string;
  fixedFeeLabel: string;
  fixedFeeHint: string;
  pricingPreserveNote: string;
  currentGroup: string;
  letBuyersChoose: string;
  optionalDefaultGroup: string;
  noDefaultGroup: string;
  optionalDefaultHint: string;
  invalidRate: string;
  groupsTitle: string;
  groupsHint: string;
  otherAreaTitle: string;
  otherAreaHint: string;
  otherAreaFree: string;
  otherAreaFreeDetail: string;
  otherAreaFixed: string;
  otherAreaFixedDetail: string;
  otherAreaInquiry: string;
  otherAreaInquiryDetail: string;
  otherAreaFeeLabel: string;
  otherAreaConversationsDisabled: string;
  conflictTitle: string;
  conflictLine: string;
  conflictError: string;
  save: string;
  saving: string;
  saved: string;
  readOnly: string;
  fixPayment: string;
  instructionsError: string;
  fieldError: string;
};

const ar: ShippingFulfillmentCopy = {
  intro: "تجمّع هذه الصفحة طريقة تنفيذ الطلب وحساب رسوم الشحن في مكان واحد. تُحفظ الطريقة وأسلوب التسعير معًا، وتبقى المجموعات والرسوم المحفوظة دون تغيير عند التنقل بين الأوضاع.",
  methodTitle: "طريقة تنفيذ الطلب",
  methodHint: "اختر الطريقة التي سيستلم بها العملاء الطلبات الجديدة.",
  delivery: "التوصيل",
  deliveryDetail: "يتطلب التوصيل هاتف تواصل وعنوانًا. تُطبّق أسعار الشحن ووسائل الدفع المفعّلة.",
  pickup: "الاستلام من المتجر",
  pickupDetail: "لا عنوان ولا منطقة ولا رسوم شحن. تظهر تعليمات الاستلام للمشتري، والدفع المتاح هو المحفظة اليدوية فقط. تبقى مناطق التوصيل المحفوظة دون تغيير.",
  pickupInstructionsTitle: "تعليمات الاستلام",
  pickupInstructionsHint: "تظهر في مراجعة الطلب وإيصاله وتعليمات الدفع. اكتب المكان والوقت وما يحتاجه المشتري.",
  pickupInstructionsAr: "تعليمات الاستلام بالعربية",
  pickupInstructionsEn: "تعليمات الاستلام بالإنجليزية",
  pickupCustomerTitle: "بيانات العميل في الاستلام",
  pickupCustomerHint: "اضبط الاسم وهاتف التواصل كلًا على حدة. الحقول المخفية لا تُنقل إلى الطلب. يظل رقم هاتف مُرسل التحويل مطلوبًا للدفع.",
  name: "اسم العميل",
  phone: "هاتف التواصل",
  required: "مطلوب",
  optional: "اختياري مع زر تخطٍّ",
  hidden: "مخفي",
  pickupPaymentTitle: "توافق الدفع مع الاستلام",
  walletReady: "المحفظة اليدوية مفعّلة وجاهزة لاستلام الطلبات.",
  walletDisabled: "المحفظة اليدوية معطّلة. لا يمكن حفظ الاستلام أو إتمام طلبات استلام جديدة قبل تفعيلها.",
  walletIncomplete: "المحفظة مفعّلة لكن بيانات المستلم غير مكتملة. أكمل اسم ورقم مستلم التحويل أولًا.",
  verificationNote: "يُطلب التحقق من تحويل المحفظة قبل تعليم الطلب جاهزًا للاستلام وقبل التسليم.",
  managePayments: "فتح إعدادات الدفع",
  pricingTitle: "حساب رسوم الشحن",
  pricingHint: "ينطبق على التوصيل فقط. التنقل بين الأوضاع يحافظ على المجموعات وسياسة «منطقة أخرى» المحفوظة.",
  pricingFree: "شحن مجاني",
  pricingFreeDetail: "رسوم الشحن صفر. يكتب المشتري عنوان التوصيل مباشرة دون اختيار منطقة.",
  pricingFixed: "رسوم شحن ثابتة",
  pricingFixedDetail: "رسوم واحدة على كل عنوان. يكتب المشتري عنوان التوصيل مباشرة دون اختيار منطقة.",
  pricingArea: "رسوم حسب المنطقة",
  pricingAreaDetail: "يختار المشتري مجموعة مناطق أو «منطقة أخرى». تظهر الرسوم قبل التأكيد.",
  fixedFeeLabel: "رسوم الشحن الثابتة (بالجنيه)",
  fixedFeeHint: "أدخل قيمة أكبر من صفر، أو اختر الشحن المجاني. تُدرج الرسوم في عرض السعر والإجمالي النهائي.",
  pricingPreserveNote: "عند العودة إلى أي وضع لاحقًا تبقى المجموعات ورسومها وسياسة «منطقة أخرى» محفوظة.",
  currentGroup: "يستخدم المتجر مجموعة التوصيل هذه حاليًا لجميع الطلبات",
  letBuyersChoose: "السماح للمشتري باختيار منطقته بدلًا من ذلك",
  optionalDefaultGroup: "مجموعة مقترحة للمشتري (اختياري)",
  noDefaultGroup: "بدون اقتراح",
  optionalDefaultHint: "يؤكّد المشتري هذا الاقتراح أو يختار مجموعة مختلفة أو «منطقة أخرى» قبل مراجعة الرسوم.",
  invalidRate: "تعذّر استخدام تسعير التوصيل المحدد. اختر طريقة تسعير واحفظها لإتاحة التوصيل.",
  groupsTitle: "مجموعات مناطق الشحن",
  groupsHint: "كل مجموعة تغطي وجهات محددة برسوم واحدة. يرى المشتري الوجهات المغطاة ويستطيع البحث باسم أي وجهة.",
  otherAreaTitle: "سياسة «منطقة أخرى»",
  otherAreaHint: "يظهر خيار «منطقة أخرى» دائمًا للمشتري. حدد طريقة تعامل المتجر مع العناوين خارج المجموعات.",
  otherAreaFree: "شحن مجاني",
  otherAreaFreeDetail: "يكمل المشتري الطلب عاديًا برسوم صفر وعنوان كامل.",
  otherAreaFixed: "رسوم ثابتة",
  otherAreaFixedDetail: "رسوم واحدة للمناطق الأخرى. تكتمل خطوات الطلب عاديًا بالرسوم المحددة.",
  otherAreaInquiry: "اسأل عن توفر التوصيل",
  otherAreaInquiryDetail: "يُرسل استفسار توصيل للمتجر دون إنشاء طلب أو حجز مخزون. تتطلب هذه الخدمة تفعيل المحادثات من إعدادات تيليجرام.",
  otherAreaFeeLabel: "رسوم المناطق الأخرى (بالجنيه)",
  otherAreaConversationsDisabled: "المحادثات معطّلة حاليًا. عند اختيار «اسأل عن توفر التوصيل» سيرى المشتري رسالة تطلب التواصل مع المتجر مباشرة.",
  conflictTitle: "وجهات متعارضة بين مجموعات مفعّلة",
  conflictLine: "الوجهة «{destination}» مكررة في مجموعة «{zoneName}».",
  conflictError: "الوجهة «{destination}» مغطاة بالفعل في مجموعة «{zoneName}». عدّل إحدى المجموعتين أو عطّل واحدة منها قبل الحفظ.",
  save: "حفظ الشحن والتنفيذ",
  saving: "جارٍ الحفظ…",
  saved: "حُفظت إعدادات الشحن والتنفيذ. الطلبات الجديدة ستستخدمها.",
  readOnly: "المتجر موقوف. يمكنك مراجعة الإعداد فقط.",
  fixPayment: "فعّل المحفظة اليدوية وأكمل بيانات المستلم ثم أعد المحاولة.",
  instructionsError: "اكتب تعليمات استلام عربية وإنجليزية عند اختيار الاستلام.",
  fieldError: "راجع الحقول المحددة ثم أعد المحاولة.",
};

const en: ShippingFulfillmentCopy = {
  intro: "This page consolidates the fulfillment method and shipping pricing in one place. The method and pricing are saved together; saved groups and fees are kept when you move between modes.",
  methodTitle: "Order fulfillment method",
  methodHint: "Choose how customers will receive new orders.",
  delivery: "Delivery",
  deliveryDetail: "Delivery requires a contact phone and address. Your shipping prices and enabled payment methods apply.",
  pickup: "Store pickup",
  pickupDetail: "No address, zone or shipping fee. Buyers see pickup instructions, and the only payment method is the manual wallet. Saved delivery zones are kept.",
  pickupInstructionsTitle: "Pickup instructions",
  pickupInstructionsHint: "Shown in order review, the receipt and payment instructions. Include the place, time and anything the buyer needs.",
  pickupInstructionsAr: "Pickup instructions in Arabic",
  pickupInstructionsEn: "Pickup instructions in English",
  pickupCustomerTitle: "Customer fields for pickup",
  pickupCustomerHint: "Set the name and contact phone independently. Hidden fields aren’t carried into orders. Payment still requires the transfer sender’s phone number.",
  name: "Customer name",
  phone: "Contact phone",
  required: "Required",
  optional: "Optional with an explicit skip",
  hidden: "Hidden",
  pickupPaymentTitle: "Pickup payment compatibility",
  walletReady: "The manual wallet is enabled and ready to receive pickup orders.",
  walletDisabled: "The manual wallet is disabled. Pickup cannot be saved or new pickup orders completed until it is enabled.",
  walletIncomplete: "The wallet is enabled but recipient details are incomplete. Complete the recipient name and phone first.",
  verificationNote: "A verified wallet transfer is required before the order can be marked ready for pickup and handed over.",
  managePayments: "Open payment settings",
  pricingTitle: "Shipping pricing",
  pricingHint: "Applies to delivery only. Moving between modes keeps your saved groups and Other-area policy.",
  pricingFree: "Free shipping",
  pricingFreeDetail: "Shipping is explicitly zero. The buyer enters the delivery address directly without choosing an area.",
  pricingFixed: "Fixed shipping fee",
  pricingFixedDetail: "One fee for every address. The buyer enters the delivery address directly without choosing an area.",
  pricingArea: "Shipping fee by area",
  pricingAreaDetail: "The buyer chooses a shipping group or Other area. The exact fee is shown before confirmation.",
  fixedFeeLabel: "Fixed shipping fee (EGP)",
  fixedFeeHint: "Enter an amount above zero, or choose free shipping. The fee is included in the quote and the final total.",
  pricingPreserveNote: "Returning to any mode later keeps the groups, their fees and the Other-area policy.",
  currentGroup: "Checkout currently uses this delivery group for all orders",
  letBuyersChoose: "Let buyers choose their area instead",
  optionalDefaultGroup: "Suggested shipping group (optional)",
  noDefaultGroup: "No suggestion",
  optionalDefaultHint: "Buyers can confirm this suggestion, pick a different group, or choose Other area before reviewing the fee.",
  invalidRate: "The selected delivery rate is unavailable. Choose and save a pricing option to restore delivery.",
  groupsTitle: "Shipping groups",
  groupsHint: "Each group covers specific destinations with one fee. Buyers see the covered destinations and can search by destination name.",
  otherAreaTitle: "Other-area policy",
  otherAreaHint: "The Other area choice is always shown to the buyer. Choose how the store handles addresses outside the groups.",
  otherAreaFree: "Free shipping",
  otherAreaFreeDetail: "The buyer completes the order normally with zero fee and a full address.",
  otherAreaFixed: "Fixed fee",
  otherAreaFixedDetail: "One fee for Other areas. Checkout completes normally with the configured fee.",
  otherAreaInquiry: "Ask about availability",
  otherAreaInquiryDetail: "A shipping inquiry is sent to the store without creating an order or reserving stock. This requires customer conversations enabled in Telegram settings.",
  otherAreaFeeLabel: "Other-area shipping fee (EGP)",
  otherAreaConversationsDisabled: "Conversations are currently disabled. Choosing “Ask about availability” shows the buyer a message asking them to contact the store directly.",
  conflictTitle: "Conflicting destinations across active groups",
  conflictLine: "Destination “{destination}” also appears in “{zoneName}”.",
  conflictError: "Destination “{destination}” is already covered by “{zoneName}”. Edit or disable one of the groups before saving.",
  save: "Save shipping & fulfillment",
  saving: "Saving…",
  saved: "Shipping & fulfillment saved. New orders will use these settings.",
  readOnly: "The store is suspended. You can review these settings only.",
  fixPayment: "Enable the manual wallet and complete the recipient details, then try again.",
  instructionsError: "Add Arabic and English pickup instructions when pickup is selected.",
  fieldError: "Review the highlighted fields and try again.",
};

export const shippingFulfillmentCopy: Record<Locale, ShippingFulfillmentCopy> = { ar, en };
