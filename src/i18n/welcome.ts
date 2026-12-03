import type { Locale } from "./locale";

export const welcome = {
  ar: {
    brand: "نكمل",
    title: "بع منتجاتك على تيليجرام",
    description: "أضف منتجاتك في نكمل. عملاؤك يطلبون من بوت المتجر، وأنت تتابع الطلبات من لوحة واحدة.",
    process: "رحلة الطلب",
    steps: ["اعرض منتجاتك", "استقبل الطلبات من تيليجرام", "تابع الطلبات من مكان واحد"],
    signIn: "تسجيل الدخول",
  },
  en: {
    brand: "Nokmel",
    title: "Sell your products on Telegram",
    description: "Add your products in Nokmel. Customers order through your store bot, and you manage orders from one dashboard.",
    process: "How an order works",
    steps: ["Show your products", "Receive orders on Telegram", "Track orders in one place"],
    signIn: "Sign in",
  },
} satisfies Record<Locale, { brand: string; title: string; description: string; process: string; steps: string[]; signIn: string }>;
