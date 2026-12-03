export const storefrontMenuLabels = {
  contact: ["تواصل معنا", "Contact us"],
  offers: ["العروض", "Offers"],
  categories: ["الأقسام", "Categories"],
  locale: ["اللغات", "Languages"],
  orders: ["طلباتي", "My orders"],
  search: ["البحث", "Search"],
} as const;

export type StorefrontMenuEntry = keyof typeof storefrontMenuLabels;

export function isStorefrontMenuEntry(value: unknown): value is StorefrontMenuEntry {
  return typeof value === "string" && Object.hasOwn(storefrontMenuLabels, value);
}

export const defaultStorefrontOrder = ["products", "cart", "offers", "categories", "contact", "search", "orders", "locale"] as const;
export type StorefrontAction = typeof defaultStorefrontOrder[number];
export type CategoryLayout = "grouped" | "expanded";

export function isStorefrontOrder(value: unknown): value is StorefrontAction[] {
  return Array.isArray(value) &&
    value.length === defaultStorefrontOrder.length &&
    defaultStorefrontOrder.every((action) => value.includes(action));
}
