export const storefrontMenuLabels = {
  contact: ["تواصل معنا", "Contact us"],
  offers: ["العروض", "Offers"],
  categories: ["الأقسام", "Categories"],
  locale: ["اللغة", "Language"],
  orders: ["طلباتي", "My orders"],
  search: ["البحث", "Search"],
} as const;

export type StorefrontMenuEntry = keyof typeof storefrontMenuLabels;

export function isStorefrontMenuEntry(value: unknown): value is StorefrontMenuEntry {
  return typeof value === "string" && Object.hasOwn(storefrontMenuLabels, value);
}
