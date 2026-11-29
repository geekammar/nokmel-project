import type { Locale } from "./locale";

export const welcome = {
  ar: {
    brand: "نكمل",
    title: "متجرك في محادثة",
    description: "اعرض منتجاتك على تيليجرام واستقبل الطلبات، وتابعها من لوحة واحدة.",
    process: "رحلة الطلب",
    steps: ["اعرض منتجاتك", "استقبل الطلبات من تيليجرام", "تابع الطلبات من مكان واحد"],
    signIn: "دخول الفريق",
  },
  en: {
    brand: "Nokmel",
    title: "Your store in a chat",
    description: "Show your products on Telegram, take orders, and manage them from one dashboard.",
    process: "How an order works",
    steps: ["Show your products", "Receive orders on Telegram", "Track orders in one place"],
    signIn: "Team sign in",
  },
} satisfies Record<Locale, { brand: string; title: string; description: string; process: string; steps: string[]; signIn: string }>;
