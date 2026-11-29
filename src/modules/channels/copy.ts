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
  language: "English",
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
  language: "العربية",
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
};

export const channelBotCopy: Record<"ar" | "en", ChannelBotCopy> = { ar, en };

export function formatChannelPrice(minor: number, locale: "ar" | "en"): string {
  const amount = (minor / 100).toFixed(2);
  return `${amount} ${channelBotCopy[locale].currency}`;
}
