export type ChannelBotCopy = {
  browse: string;
  search: string;
  searchPrompt: string;
  searchResults: (query: string) => string;
  home: string;
  back: string;
  next: string;
  previous: string;
  language: string;
  askSeller: string;
  sellerPrompt: string;
  sellerAck: string;
  sellerFailed: string;
  sellerUnknown: string;
  inStock: string;
  outOfStock: string;
  currency: string;
  empty: string;
  productUnavailable: string;
  quantityStale: string;
  storeUnavailable: string;
  linkWaiting: string;
  linkExpired: string;
  linkAmbiguous: string;
  staleMenu: string;
  invalidInput: string;
  productContext: (product: string) => string;
  inquiryMessage: (input: {
    product: string;
    price: string;
    buyer: string;
    question: string;
  }) => string;
  buyerWithoutUsername: string;
  categories: string;
  cart: string;
  cartTitle: string;
  cartEmpty: string;
  addToCart: string;
  inCart: (count: number) => string;
  remove: string;
  subtotal: string;
  shipping: string;
  freeShipping: string;
  total: string;
  checkout: string;
  continueShopping: string;
  checkoutTitle: string;
  enterName: string;
  enterPhone: string;
  enterAddress: string;
  enterAddressInZone: (zone: string) => string;
  chooseZone: string;
  suggestedZone: string;
  zoneCovers: (destinations: string) => string;
  zoneMoreDestinations: (count: number) => string;
  searchShippingZones: string;
  noZoneMatches: string;
  otherArea: string;
  editName: string;
  editPhone: string;
  editAddress: string;
  changeZone: string;
  confirmCod: string;
  codPending: string;
  reviewTitle: string;
  nameLabel: string;
  phoneLabel: string;
  addressLabel: string;
  zoneLabel: string;
  noZones: string;
  checkoutInvalid: string;
  checkoutStale: string;
  storeOrdersPaused: string;
  checkoutOutOfStock: string;
  cartAvailableQuantity: (quantity: number) => string;
  checkoutUnavailable: string;
  checkoutOtherAreaUnavailable: string;
  checkoutIncomplete: string;
  orderConfirmed: string;
  myOrders: string;
  ordersTitle: string;
  noOrders: string;
  orderNumberLabel: string;
  orderStatusLabel: string;
  receiptTitle: string;
  receiptBody: (orderNumber: string, total: string, status: string) => string;
  viewOrders: string;
  paymentChoiceTitle: string;
  editPaymentMethod: string;
  noCheckoutPayments: string;
  checkoutPaymentUnavailable: string;
  checkoutPickupPaymentUnavailable: string;
  checkoutQuantityLimit: string;
  pickupInstructionsTitle: string;
  fulfillmentMethodLabel: string;
  deliveryMethod: string;
  pickupMethod: string;
  skipField: string;
  skippedField: string;
  payCod: string;
  payWallet: string;
  confirmWalletOrder: string;
  paymentChoiceRequired: string;
  walletInstructionsTitle: string;
  walletOrderNumber: string;
  walletAmount: string;
  walletRecipient: string;
  walletRecipientPhone: string;
  walletExpires: string;
  walletCustomInstructions: string;
  sendTransferProof: string;
  returnAction: string;
  senderPhonePrompt: string;
  senderPhoneInvalid: string;
  proofPrompt: string;
  proofInvalid: string;
  paymentAckTitle: string;
  paymentAckBody: (orderNumber: string, amount: string) => string;
  paymentLateAck: string;
  paymentAlreadySubmitted: string;
  paymentAlreadyVerified: string;
  paymentUnavailable: string;
  paymentReviewedNotice: string;
  walletAwaitingProof: string;
  walletUnderReview: string;
  walletVerified: string;
  walletRejected: string;
  walletExpired: string;
  walletCancelled: string;
  walletRefundDue: string;
};

const ar: ChannelBotCopy = {
  browse: "كل المنتجات",
  search: "بحث",
  searchPrompt: "أرسل كلمة البحث الآن. يمكنك إلغاء البحث بالعودة للرئيسية.",
  searchResults: (query) => `نتائج البحث عن: ${query}`,
  home: "الرئيسية",
  back: "رجوع",
  next: "التالي",
  previous: "السابق",
  language: "اللغات",
  askSeller: "اسأل البائع",
  sellerPrompt: "أرسل سؤالك عن المنتج في رسالة نصية واحدة.",
  sellerAck: "أرسلنا سؤالك إلى البائع مع تفاصيل المنتج.",
  sellerFailed: "تعذر إرسال سؤالك الآن. حاول مرة أخرى من صفحة المنتج.",
  sellerUnknown: "لم نتمكن من تأكيد وصول سؤالك. قد يكون البائع استلمه.",
  inStock: "متوفر",
  outOfStock: "غير متوفر",
  currency: "ج.م",
  empty: "لا توجد منتجات متاحة الآن.",
  productUnavailable: "هذا المنتج لم يعد متاحًا.",
  quantityStale: "تغيّرت الكمية أو السعر أو التوفر. راجع بطاقة المنتج المحدثة.",
  storeUnavailable: "المتجر غير متاح للطلبات حاليًا.",
  linkWaiting: "تم التحقق من بدء الربط. ارجع إلى لوحة التاجر وأكد الربط مرة واحدة.",
  linkExpired: "انتهت صلاحية محاولة الربط. أنشئ محاولة جديدة من لوحة التاجر.",
  linkAmbiguous: "استُخدم رابط الربط من أكثر من حساب. أنشئ محاولة جديدة من لوحة التاجر.",
  staleMenu: "تم تحديث القائمة. استخدم الأزرار الظاهرة في آخر رسالة.",
  invalidInput: "أرسل نصًا من القائمة، أو استخدم الرئيسية للعودة.",
  productContext: (product) => `المنتج: ${product}`,
  inquiryMessage: ({ product, price, buyer, question }) =>
    `سؤال جديد من عميل\n${product}\n${price}\nالعميل: ${buyer}\n\n${question}`,
  buyerWithoutUsername: "بدون اسم مستخدم",
  categories: "الأقسام",
  cart: "السلة",
  cartTitle: "سلة الطلب",
  cartEmpty: "سلتك فارغة. تصفح المنتجات وأضف ما تريد.",
  addToCart: "أضف إلى السلة",
  inCart: (count) => `في السلة (${count})`,
  remove: "إزالة",
  subtotal: "المجموع الفرعي",
  shipping: "الشحن",
  freeShipping: "شحن مجاني",
  total: "الإجمالي",
  checkout: "متابعة الطلب",
  continueShopping: "تابع التصفح",
  checkoutTitle: "إتمام الطلب",
  enterName: "أرسل الاسم الكامل للطلب.",
  enterPhone: "أرسل رقم الهاتف للتواصل.",
  enterAddress: "اكتب عنوان التوصيل بالتفصيل:\nالمحافظة، المدينة أو المركز، المنطقة، الشارع، رقم المبنى أو المنزل، وأقرب علامة مميزة إن وجدت.",
  enterAddressInZone: (zone) => `اكتب عنوان التوصيل داخل ${zone} بالتفصيل:\nالمحافظة، المدينة أو المركز، المنطقة، الشارع، رقم المبنى أو المنزل، وأقرب علامة مميزة إن وجدت.`,
  chooseZone: "📍 اختر منطقة التوصيل",
  suggestedZone: "مقترحة",
  zoneCovers: (destinations) => `تشمل: ${destinations}.`,
  zoneMoreDestinations: (count) => `+${count} أخرى`,
  searchShippingZones: "اكتب اسم المحافظة أو المدينة لتضييق النتائج.",
  noZoneMatches: "الوجهة المكتوبة لا تطابق نطاق شحن متاح. جرّب اسم محافظة أو مدينة أخرى.",
  otherArea: "منطقتي غير مدرجة",
  editName: "تعديل الاسم",
  editPhone: "تعديل الهاتف",
  editAddress: "تعديل العنوان",
  changeZone: "تغيير المنطقة",
  confirmCod: "تأكيد الطلب — الدفع عند الاستلام",
  codPending: "الدفع عند الاستلام — قيد التأكيد",
  reviewTitle: "راجع طلبك قبل التأكيد",
  nameLabel: "الاسم",
  phoneLabel: "الهاتف",
  addressLabel: "العنوان",
  zoneLabel: "منطقة الشحن",
  noZones: "لا توجد مناطق شحن متاحة الآن. تواصل مع المتجر.",
  checkoutInvalid: "القيمة غير صالحة. أرسلها مرة أخرى.",
  checkoutStale: "تغيّر السعر أو الشحن أو الطلب. راجع السلة ثم أعد الطلب.",
  storeOrdersPaused: "المتجر لا يستقبل طلبات جديدة مؤقتًا. يمكنك متابعة التصفح أو تعديل سلتك.",
  checkoutOutOfStock: "المخزون لا يكفي. قلّل الكمية أو أزل الصنف من السلة.",
  cartAvailableQuantity: (quantity) => `المتاح: ${quantity}`,
  checkoutUnavailable: "أحد عناصر الطلب لم يعد متاحًا. راجع السلة.",
  checkoutOtherAreaUnavailable: "تغيّرت تغطية «منطقتي غير مدرجة» ولا يمكن تأكيد التوصيل إليها الآن. اختر نطاق شحن متاحًا أو تابع التسوق.",
  checkoutIncomplete: "أكمل بيانات الطلب أولًا.",
  orderConfirmed: "تم تأكيد طلبك.",
  myOrders: "طلباتي",
  ordersTitle: "طلباتي",
  noOrders: "لا توجد طلبات بعد.",
  orderNumberLabel: "رقم الطلب",
  orderStatusLabel: "الحالة",
  receiptTitle: "تم استلام طلبك",
  receiptBody: (orderNumber, total, status) =>
    `رقم الطلب: ${orderNumber}\nالإجمالي: ${total}\nالحالة: ${status}\n\nاحتفظ بهذه الرسالة لطلبك.`,
  viewOrders: "عرض طلباتي",
  paymentChoiceTitle: "اختر طريقة الدفع",
  editPaymentMethod: "تغيير طريقة الدفع",
  noCheckoutPayments: "المتجر لا يتيح أي طريقة دفع حاليًا. السلة محفوظة لتكمل طلبك لاحقًا.",
  checkoutPaymentUnavailable: "طريقة الدفع السابقة غير متاحة. يمكنك متابعة الطلب بطريقة متاحة.",
  checkoutPickupPaymentUnavailable: "الاستلام من المتجر غير متاح للحفظ الآن لأن المحفظة اليدوية معطّلة أو بياناتها غير مكتملة. السلة محفوظة، وتواصل مع المتجر للمتابعة.",
  checkoutQuantityLimit: "هذا المتجر يسمح بوحدة واحدة لكل صنف. عدّل الكميات الزائدة من السلة للمتابعة.",
  pickupInstructionsTitle: "تعليمات الاستلام",
  fulfillmentMethodLabel: "طريقة التنفيذ",
  deliveryMethod: "توصيل",
  pickupMethod: "استلام من المتجر",
  skipField: "تخطي",
  skippedField: "تم التخطي",
  payCod: "الدفع عند الاستلام",
  payWallet: "فودافون كاش — تحويل يدوي",
  confirmWalletOrder: "تأكيد الطلب — تحويل فودافون كاش",
  paymentChoiceRequired: "اختر طريقة الدفع قبل المتابعة.",
  walletInstructionsTitle: "تعليمات تحويل فودافون كاش",
  walletOrderNumber: "رقم الطلب",
  walletAmount: "المبلغ المطلوب",
  walletRecipient: "اسم المستلم",
  walletRecipientPhone: "رقم محفظة المستلم",
  walletExpires: "آخر موعد للتحويل",
  walletCustomInstructions: "تعليمات المتجر",
  sendTransferProof: "إرسال إثبات التحويل",
  returnAction: "رجوع",
  senderPhonePrompt: "أرسل رقم الهاتف الذي أرسلت منه التحويل.",
  senderPhoneInvalid: "رقم الهاتف غير صالح. أرسل رقمًا صحيحًا للتحويل.",
  proofPrompt: "أرسل رقم عملية التحويل أو صورة لشاشة التحويل.",
  proofInvalid: "لم نتمكن من قراءة إثبات التحويل. أرسل رقمًا أو صورة واضحة.",
  paymentAckTitle: "استلمنا إثبات التحويل",
  paymentAckBody: (orderNumber, amount) =>
    `رقم الطلب: ${orderNumber}\nإجمالي الطلب: ${amount}\n\nالمتجر هيراجع إثبات التحويل. تقدر تتابع حالة طلبك من زر «متابعة الطلب».`,
  paymentLateAck: "وصل الإثبات بعد إغلاق الطلب. سيراجعه المتجر كاستثناء مالي دون إعادة فتح الطلب.",
  paymentAlreadySubmitted: "أرسلت إثباتًا لهذا الطلب بالفعل وهو بانتظار المراجعة.",
  paymentAlreadyVerified: "تم التحقق من تحويل هذا الطلب بالفعل.",
  paymentUnavailable: "تعذر بدء خطوة التحويل لهذا الطلب. راجع المتجر.",
  paymentReviewedNotice: "تمت مراجعة إثبات التحويل.",
  walletAwaitingProof: "بانتظار إثبات التحويل",
  walletUnderReview: "إثبات التحويل قيد المراجعة",
  walletVerified: "تم التحقق من التحويل",
  walletRejected: "رُفض إثبات التحويل",
  walletExpired: "انتهت مهلة التحويل",
  walletCancelled: "أُلغي التحويل مع الطلب",
  walletRefundDue: "مطلوب رد المبلغ",
};

const en: ChannelBotCopy = {
  browse: "All products",
  search: "Search",
  searchPrompt: "Send the search text now. You can cancel by returning home.",
  searchResults: (query) => `Search results for: ${query}`,
  home: "Home",
  back: "Back",
  next: "Next",
  previous: "Previous",
  language: "Languages",
  askSeller: "Ask seller",
  sellerPrompt: "Send your question about the product in one text message.",
  sellerAck: "We sent your question to the seller with the product details.",
  sellerFailed: "We could not send your question now. Try again from the product page.",
  sellerUnknown: "We could not confirm delivery. The seller may have received it.",
  inStock: "In stock",
  outOfStock: "Out of stock",
  currency: "EGP",
  empty: "No products are available now.",
  productUnavailable: "This product is no longer available.",
  quantityStale: "The quantity, price or availability changed. Review the updated product card.",
  storeUnavailable: "The store is not available for orders right now.",
  linkWaiting: "Telegram start verified. Return to the merchant dashboard and confirm the link once.",
  linkExpired: "This link attempt expired. Start a new attempt from the merchant dashboard.",
  linkAmbiguous: "More than one account used this link attempt. Start a new attempt from the dashboard.",
  staleMenu: "The menu was updated. Use the buttons in the latest message.",
  invalidInput: "Send text from the menu, or use Home to return.",
  productContext: (product) => `Product: ${product}`,
  inquiryMessage: ({ product, price, buyer, question }) =>
    `New customer question\n${product}\n${price}\nCustomer: ${buyer}\n\n${question}`,
  buyerWithoutUsername: "no username",
  categories: "Categories",
  cart: "Cart",
  cartTitle: "Your cart",
  cartEmpty: "Your cart is empty. Browse products and add what you want.",
  addToCart: "Add to cart",
  inCart: (count) => `In cart (${count})`,
  remove: "Remove",
  subtotal: "Subtotal",
  shipping: "Shipping",
  freeShipping: "Free shipping",
  total: "Total",
  checkout: "Continue to checkout",
  continueShopping: "Continue shopping",
  checkoutTitle: "Checkout",
  enterName: "Send the full name for this order.",
  enterPhone: "Send the contact phone number.",
  enterAddress: "Write the complete delivery address:\nGovernorate, city or district, area, street, building or house number, and the nearest landmark if any.",
  enterAddressInZone: (zone) => `Write the complete delivery address in ${zone}:\nGovernorate, city or district, area, street, building or house number, and the nearest landmark if any.`,
  chooseZone: "📍 Choose a delivery area",
  suggestedZone: "Suggested",
  zoneCovers: (destinations) => `Includes: ${destinations}.`,
  zoneMoreDestinations: (count) => `+${count} more`,
  searchShippingZones: "Type the governorate or city to narrow the list.",
  noZoneMatches: "No delivery zone matches. Try another governorate or city name.",
  otherArea: "My area is not listed",
  editName: "Edit name",
  editPhone: "Edit phone",
  editAddress: "Edit address",
  changeZone: "Change zone",
  confirmCod: "Confirm order — cash on delivery",
  codPending: "Cash on delivery — pending",
  reviewTitle: "Review your order before confirming",
  nameLabel: "Name",
  phoneLabel: "Phone",
  addressLabel: "Address",
  zoneLabel: "Shipping zone",
  noZones: "No shipping zones are available now. Contact the store.",
  checkoutInvalid: "That value is invalid. Send it again.",
  checkoutStale: "The price, shipping or order changed. Review your cart and order again.",
  storeOrdersPaused: "This store is temporarily not accepting new orders. You can still browse or edit your cart.",
  checkoutOutOfStock: "There is not enough stock. Reduce the quantity or remove the item from the cart.",
  cartAvailableQuantity: (quantity) => `Available: ${quantity}`,
  checkoutUnavailable: "An item in this order is no longer available. Review your cart.",
  checkoutOtherAreaUnavailable: "Other-area coverage changed and delivery to your area cannot be confirmed right now. Choose an available delivery zone or keep shopping.",
  checkoutIncomplete: "Complete the order details first.",
  orderConfirmed: "Your order is confirmed.",
  myOrders: "My orders",
  ordersTitle: "My orders",
  noOrders: "No orders yet.",
  orderNumberLabel: "Order number",
  orderStatusLabel: "Status",
  receiptTitle: "We received your order",
  receiptBody: (orderNumber, total, status) =>
    `Order number: ${orderNumber}\nTotal: ${total}\nStatus: ${status}\n\nKeep this message with your order.`,
  viewOrders: "View my orders",
  paymentChoiceTitle: "Choose a payment method",
  editPaymentMethod: "Change payment method",
  noCheckoutPayments: "The store has no payment methods available right now. Your cart is saved for later.",
  checkoutPaymentUnavailable: "Your previous payment method is unavailable. You can continue with an available method.",
  checkoutPickupPaymentUnavailable: "Store pickup cannot complete right now because the manual wallet is disabled or incomplete. Your cart is saved; contact the store to continue.",
  checkoutQuantityLimit: "This store allows one unit per SKU. Reduce the extra quantities in your cart to continue.",
  pickupInstructionsTitle: "Pickup instructions",
  fulfillmentMethodLabel: "Fulfillment",
  deliveryMethod: "Delivery",
  pickupMethod: "Store pickup",
  skipField: "Skip",
  skippedField: "Skipped",
  payCod: "Cash on delivery",
  payWallet: "Vodafone Cash — manual transfer",
  confirmWalletOrder: "Confirm order — Vodafone Cash",
  paymentChoiceRequired: "Choose a payment method before continuing.",
  walletInstructionsTitle: "Vodafone Cash transfer instructions",
  walletOrderNumber: "Order number",
  walletAmount: "Amount to transfer",
  walletRecipient: "Recipient name",
  walletRecipientPhone: "Recipient wallet number",
  walletExpires: "Transfer deadline",
  walletCustomInstructions: "Store instructions",
  sendTransferProof: "Send transfer proof",
  returnAction: "Return",
  senderPhonePrompt: "Send the phone number you transferred from.",
  senderPhoneInvalid: "That phone number is invalid. Send the phone used for the transfer.",
  proofPrompt: "Send the transfer reference or a screenshot of the transfer.",
  proofInvalid: "We could not read that transfer proof. Send a reference or a clear screenshot.",
  paymentAckTitle: "Transfer proof received",
  paymentAckBody: (orderNumber, amount) =>
    `Order number: ${orderNumber}\nOrder total: ${amount}\n\nThe store will review your transfer proof. Use Track order to check the status.`,
  paymentLateAck: "The proof arrived after the order closed. The store will review it as a financial exception without reopening the order.",
  paymentAlreadySubmitted: "You already submitted proof for this order and it is waiting for review.",
  paymentAlreadyVerified: "The transfer for this order is already verified.",
  paymentUnavailable: "The transfer step could not start for this order. Contact the store.",
  paymentReviewedNotice: "The transfer proof was reviewed.",
  walletAwaitingProof: "Awaiting transfer proof",
  walletUnderReview: "Transfer proof under review",
  walletVerified: "Transfer verified",
  walletRejected: "Transfer proof rejected",
  walletExpired: "Transfer expired",
  walletCancelled: "Transfer cancelled with the order",
  walletRefundDue: "Refund due",
};

export const channelBotCopy: Record<"ar" | "en", ChannelBotCopy> = { ar, en };

// Keep the established Latin digits and currency-specific suffix.
export const channelPriceNumber = {
  minorPerMajor: 100,
  locale: "en",
  options: { numberingSystem: "latn", maximumFractionDigits: 2, useGrouping: "always" },
} as const;

const priceNumber = new Intl.NumberFormat(channelPriceNumber.locale, channelPriceNumber.options);

export function formatChannelPrice(minor: number, locale: "ar" | "en", currency: "EGP" | "SAR" = "EGP"): string {
  const amount = priceNumber.format(minor / channelPriceNumber.minorPerMajor);
  // Keep the price and suffix together in both LTR and RTL surroundings.
  const suffix = currency === "EGP" ? channelBotCopy[locale].currency : locale === "ar" ? "ر.س" : "SAR";
  return `\u2066${amount} ${suffix}\u2069`;
}

export const storefrontIcon = {
  home: "🏠", products: "🛍️", categories: "🗂️", search: "🔍", cart: "🛒",
  edit: "✏️", price: "🏷️", total: "💰", shipping: "🚚", payment: "💳",
  cash: "💵", orders: "📦", review: "📋", address: "📍", language: "🌐",
  support: "💬", confirmed: "✅", pending: "⏳", attention: "⚠️",
  cancelled: "❌", remove: "🗑️", discount: "🎟️", back: "↩",
} as const;

export function formatProductPrice(minor: number, locale: "ar" | "en", currency: "EGP" | "SAR" = "EGP"): string {
  return `${storefrontIcon.price} ${formatChannelPrice(minor, locale, currency)}`;
}
