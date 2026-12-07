/**
 * Storefront semantic labels.
 *
 * Keys are product contracts. Their stored values are display text only and
 * never influence routing, permissions, prices or checkout state.
 */
export const storefrontLabelKeys = [
  "browse",
  "categories",
  "search",
  "offers",
  "productDetails",
  "cart",
  "addToCart",
  "orders",
  "askSeller",
  "checkoutStart",
] as const;

export type StorefrontLabelKey = (typeof storefrontLabelKeys)[number];
export type StorefrontLabelLocale = "ar" | "en";

export const storefrontLabelMaxLength = 40;

export const storefrontLabelRegistry: Record<
  StorefrontLabelKey,
  Record<StorefrontLabelLocale, string>
> = {
  browse: { ar: "كل المنتجات", en: "All products" },
  categories: { ar: "الأقسام", en: "Categories" },
  search: { ar: "بحث", en: "Search" },
  offers: { ar: "العروض", en: "Offers" },
  productDetails: { ar: "الوصف الكامل", en: "Full description" },
  cart: { ar: "السلة", en: "Cart" },
  addToCart: { ar: "أضف إلى السلة", en: "Add to cart" },
  orders: { ar: "طلباتي", en: "My orders" },
  askSeller: { ar: "اسأل البائع", en: "Ask seller" },
  checkoutStart: { ar: "إتمام الطلب", en: "Continue to checkout" },
};

export type StorefrontLabelOverrides = Partial<Record<StorefrontLabelKey, string>>;
export type StorefrontLabelOverridesByLocale = Partial<
  Record<StorefrontLabelLocale, StorefrontLabelOverrides>
>;
export type ResolvedStorefrontLabels = Record<StorefrontLabelKey, string>;

export type StorefrontLabelValidationReason =
  | "shape"
  | "locale"
  | "key"
  | "text"
  | "financial";

export class StorefrontLabelValidationError extends Error {
  constructor(
    readonly reason: StorefrontLabelValidationReason,
    readonly field: string,
  ) {
    super(reason);
    this.name = "StorefrontLabelValidationError";
  }
}

export function isStorefrontLabelKey(value: unknown): value is StorefrontLabelKey {
  return typeof value === "string" &&
    (storefrontLabelKeys as readonly string[]).includes(value);
}

export function isStorefrontLabelLocale(value: unknown): value is StorefrontLabelLocale {
  return value === "ar" || value === "en";
}

function plainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function normalizeStorefrontLabelText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

// Reject invisible controls that can reorder or disguise the surrounding
// Telegram message. Ordinary mixed Arabic/Latin text stays valid.
export function hasStorefrontLabelControlCharacter(value: string): boolean {
  return /[\u0000-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/u.test(value);
}

const misleadingCheckoutStartPatterns = [
  /\bfree\b/,
  /\bno payment\b/,
  /\bwithout payment\b/,
  /\balready paid\b/,
  /\bpayment (?:is )?complete(?:d)?\b/,
  /\border (?:is )?(?:placed|complete(?:d)?|confirmed)\b/,
  /\bpurchase (?:is )?complete(?:d)?\b/,
  /\bconfirm (?:the )?order\b/,
  /\bpay on delivery\b/,
  /\bcash on delivery\b/,
  /مجان/,
  /بدون دفع/,
  /بلا دفع/,
  /تم الدفع/,
  /مدفوع/,
  /تم الطلب/,
  /تم الشراء/,
  /تأكيد الطلب/,
  /الدفع عند الاستلام/,
  /ادفع عند الاستلام/,
];

export function isMisleadingCheckoutStartLabel(value: string): boolean {
  const normalized = value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/gu, "");
  // This blocks clear financial or completion claims at the purchase start.
  // It is intentionally not a substitute for reviewing arbitrary meaning.
  return misleadingCheckoutStartPatterns.some((pattern) => pattern.test(normalized));
}

/**
 * Returns only real overrides. Blank values, defaults, unknown keys and
 * overlong/invalid stored values fall back to Nokmel copy.
 */
export function resolveStorefrontLabels(
  overrides: StorefrontLabelOverridesByLocale | null | undefined,
  locale: StorefrontLabelLocale,
): ResolvedStorefrontLabels {
  const localeOverrides = plainObject(overrides) && plainObject(overrides[locale])
    ? overrides[locale]
    : {};
  return Object.fromEntries(storefrontLabelKeys.map((key) => {
    const candidate = plainObject(localeOverrides) ? localeOverrides[key] : undefined;
    let resolved = storefrontLabelRegistry[key][locale];
    if (typeof candidate === "string") {
      const text = normalizeStorefrontLabelText(candidate);
      if (
        text.length > 0 &&
        text.length <= storefrontLabelMaxLength &&
        !hasStorefrontLabelControlCharacter(candidate) &&
        !(key === "checkoutStart" && isMisleadingCheckoutStartLabel(text))
      ) {
        resolved = text;
      }
    }
    return [key, resolved];
  })) as ResolvedStorefrontLabels;
}

// A semantic term can have different default wording on different screens.
export function storefrontLabelOr(
  labels: ResolvedStorefrontLabels,
  locale: StorefrontLabelLocale,
  key: StorefrontLabelKey,
  defaultCopy: string,
): string {
  return labels[key] === storefrontLabelRegistry[key][locale] ? defaultCopy : labels[key];
}

/**
 * Server-side shape normalizer. It rejects unknown languages, keys and
 * unsafe text instead of silently storing values the renderer would ignore.
 */
export function normalizeStorefrontLabelOverrides(
  value: unknown,
): StorefrontLabelOverridesByLocale {
  if (value === undefined || value === null) return {};
  if (!plainObject(value)) {
    throw new StorefrontLabelValidationError("shape", "storefrontLabelOverrides");
  }
  const result: StorefrontLabelOverridesByLocale = {};
  for (const [locale, rawLabels] of Object.entries(value)) {
    if (!isStorefrontLabelLocale(locale)) {
      throw new StorefrontLabelValidationError("locale", "storefrontLabelOverrides");
    }
    if (!plainObject(rawLabels)) {
      throw new StorefrontLabelValidationError("shape", `storefrontLabelOverrides.${locale}`);
    }
    const labels: StorefrontLabelOverrides = {};
    for (const [key, rawText] of Object.entries(rawLabels)) {
      const field = `storefrontLabelOverrides.${locale}.${key}`;
      if (!isStorefrontLabelKey(key)) {
        throw new StorefrontLabelValidationError("key", field);
      }
      if (typeof rawText !== "string") {
        throw new StorefrontLabelValidationError("text", field);
      }
      const text = normalizeStorefrontLabelText(rawText);
      if (text.length === 0) continue;
      if (text.length > storefrontLabelMaxLength || hasStorefrontLabelControlCharacter(rawText)) {
        throw new StorefrontLabelValidationError("text", field);
      }
      if (key === "checkoutStart" && isMisleadingCheckoutStartLabel(text)) {
        throw new StorefrontLabelValidationError("financial", field);
      }
      if (text === storefrontLabelRegistry[key][locale]) continue;
      labels[key] = text;
    }
    if (Object.keys(labels).length > 0) result[locale] = labels;
  }
  return result;
}
