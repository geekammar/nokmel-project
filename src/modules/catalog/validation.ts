import { AppError, assertBoundedText, assertUuid } from "../identity";

export const PRODUCT_SLUG_MAX_LENGTH = 64;
export const PRODUCT_DESCRIPTION_MAX_LENGTH = 1_000;
export const PRODUCT_PRICE_MINOR_MAX = 100_000_000;
export const CATALOG_PAGE_LIMIT_DEFAULT = 20;
export const CATALOG_PAGE_LIMIT_MAX = 50;
export const BUYER_SEARCH_QUERY_MAX_LENGTH = 64;

export type CatalogCursor = { createdAt: Date; id: string };

export function assertSlug(value: unknown, field = "slug"): string {
  if (typeof value !== "string") throw new AppError("invalid_input", 400, { field });
  const slug = value.trim().toLowerCase();
  if (
    slug.length < 2 ||
    slug.length > PRODUCT_SLUG_MAX_LENGTH ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
  ) {
    throw new AppError("invalid_input", 400, { field });
  }
  return slug;
}

export function assertCatalogName(value: unknown, field: "name" | "nameAr" | "nameEn"): string {
  return assertBoundedText(value, field, 1, 80);
}

export function assertProductDescription(
  value: unknown,
  field: "description" | "descriptionAr" | "descriptionEn",
): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new AppError("invalid_input", 400, { field });
  const text = value.replaceAll("\r\n", "\n").trim();
  if (
    text.length > PRODUCT_DESCRIPTION_MAX_LENGTH ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)
  ) {
    throw new AppError("invalid_input", 400, { field });
  }
  return text;
}

export function assertPriceMinor(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > PRODUCT_PRICE_MINOR_MAX) {
    throw new AppError("invalid_input", 400, { field: "priceMinor" });
  }
  return parsed;
}

export function assertProductId(value: unknown, field = "productId"): string {
  return assertUuid(value, field);
}

export function assertBuyerSearchQuery(value: unknown): string {
  if (typeof value !== "string") throw new AppError("invalid_input", 400, { field: "query" });
  const query = value.trim().replace(/\s+/g, " ");
  if (
    query.length === 0 ||
    query.length > BUYER_SEARCH_QUERY_MAX_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(query)
  ) {
    throw new AppError("invalid_input", 400, { field: "query" });
  }
  return query;
}

export function parseCatalogLimit(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return CATALOG_PAGE_LIMIT_DEFAULT;
  return Math.min(parsed, CATALOG_PAGE_LIMIT_MAX);
}

export function encodeCatalogCursor(cursor: CatalogCursor): string {
  return Buffer.from(
    JSON.stringify({ createdAt: cursor.createdAt.toISOString(), id: cursor.id }),
    "utf8",
  ).toString("base64url");
}

export function decodeCatalogCursor(value: unknown): CatalogCursor | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || value.length > 256) {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as {
      createdAt?: unknown;
      id?: unknown;
    };
    if (typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") {
      throw new Error("shape");
    }
    const createdAt = new Date(parsed.createdAt);
    if (Number.isNaN(createdAt.getTime())) throw new Error("date");
    const id = assertUuid(parsed.id, "cursor");
    return { createdAt, id };
  } catch {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
}
