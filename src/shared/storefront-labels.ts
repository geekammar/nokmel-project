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
  "fullDescription",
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
  productDetails: { ar: "تفاصيل المنتج", en: "Product details" },
  fullDescription: { ar: "الوصف الكامل", en: "Full description" },
  cart: { ar: "السلة", en: "Cart" },
  addToCart: { ar: "أضف إلى سلتك", en: "Add to your cart" },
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
  return value.trim().replace(/\s+/gu, " ");
}

// Reject invisible controls that can reorder or disguise the surrounding
// Telegram message. Ordinary mixed Arabic/Latin text and emoji stay valid.
export function hasStorefrontLabelControlCharacter(value: string): boolean {
  return /[\u0000-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/u.test(value);
}

const misleadingPurchaseStartPatterns = [
  /\bfree\b/u,
  /\bno payment\b/u,
  /\bwithout payment\b/u,
  /\balready paid\b/u,
  /\bpayment (?:is )?complete(?:d)?\b/u,
  /\border (?:is )?(?:placed|complete(?:d)?|confirmed)\b/u,
  /\bpurchase (?:is )?complete(?:d)?\b/u,
  /\bconfirm (?:the )?order\b/u,
  /\bpay on delivery\b/u,
  /\bcash on delivery\b/u,
  /\b(?:0|zero)\s*(?:egp|usd|eur|sar|%)/u,
  /\b\d+\s*%\s*(?:off|discount)\b/u,
  /مجان/u,
  /بدون دفع/u,
  /بلا دفع/u,
  /تم الدفع/u,
  /مدفوع/u,
  /تم الطلب/u,
  /تم الشراء/u,
  /تأكيد الطلب/u,
  /الدفع عند الاستلام/u,
  /ادفع عند الاستلام/u,
  /(?:0|صفر)\s*(?:جنيه|ج\.م|%|ريال)/u,
  /\d+\s*%\s*(?:خصم|تخفيض)/u,
];

const purchaseStartKeys = new Set<StorefrontLabelKey>(["addToCart", "checkoutStart"]);

export function isMisleadingPurchaseStartLabel(key: StorefrontLabelKey, value: string): boolean {
  if (!purchaseStartKeys.has(key)) return false;
  const normalized = value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/gu, "");
  // This blocks clear financial or completion claims at the purchase start.
  // It is intentionally not a substitute for reviewing arbitrary meaning.
  return misleadingPurchaseStartPatterns.some((pattern) => pattern.test(normalized));
}

function usableLabelText(key: StorefrontLabelKey, value: unknown): string | null {
  if (typeof value !== "string" || hasStorefrontLabelControlCharacter(value)) return null;
  const text = normalizeStorefrontLabelText(value);
  if (
    text.length === 0 ||
    text.length > storefrontLabelMaxLength ||
    hasStorefrontLabelControlCharacter(text) ||
    isMisleadingPurchaseStartLabel(key, text)
  ) return null;
  return text;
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
    const text = usableLabelText(key, candidate);
    return [key, text ?? storefrontLabelRegistry[key][locale]];
  })) as ResolvedStorefrontLabels;
}

export function hasStorefrontLabelOverride(
  overrides: StorefrontLabelOverridesByLocale | null | undefined,
  locale: StorefrontLabelLocale,
  key: StorefrontLabelKey,
): boolean {
  if (!plainObject(overrides) || !plainObject(overrides[locale])) return false;
  const text = usableLabelText(key, overrides[locale][key]);
  return text !== null && text !== storefrontLabelRegistry[key][locale];
}

/**
 * Server-side shape normalizer. It rejects unknown languages, keys and
 * unsafe text instead of silently storing values the renderer would ignore.
 */
export function normalizeStorefrontLabelOverrides(
  value: unknown,
): StorefrontLabelOverridesByLocale {
  if (value === undefined) return {};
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
      if (typeof rawText !== "string" || hasStorefrontLabelControlCharacter(rawText)) {
        throw new StorefrontLabelValidationError("text", field);
      }
      const text = normalizeStorefrontLabelText(rawText);
      if (text.length === 0) continue;
      if (
        text.length > storefrontLabelMaxLength ||
        hasStorefrontLabelControlCharacter(text) ||
        isMisleadingPurchaseStartLabel(key, text)
      ) {
        throw new StorefrontLabelValidationError(
          isMisleadingPurchaseStartLabel(key, text) ? "financial" : "text",
          field,
        );
      }
      if (text === storefrontLabelRegistry[key][locale]) continue;
      labels[key] = text;
    }
    if (Object.keys(labels).length > 0) result[locale] = labels;
  }
  return result;
}

const rtlScript = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/u;
const ltrScript = /[A-Za-z\u00C0-\u024F]/u;

/**
 * Keeps a custom label readable when the merchant writes the other script.
 * Pure Nokmel defaults are returned untouched so existing copy is stable.
 */
export function isolateStorefrontLabel(value: string, locale: StorefrontLabelLocale): string {
  const rtl = rtlScript.test(value);
  const ltr = ltrScript.test(value);
  if (!rtl && !ltr) return value;
  if (rtl && ltr) return `\u2068${value}\u2069`;
  if (locale === "ar" && ltr) return `\u2066${value}\u2069`;
  if (locale === "en" && rtl) return `\u2067${value}\u2069`;
  return value;
}
