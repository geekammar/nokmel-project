import { decodeCatalogCursor, type MerchantProductListItem } from "@/modules/catalog";
import { AppError } from "@/modules/identity";

type SearchParams = Record<string, string | string[] | undefined>;
type CatalogListContext = {
  search: string;
  status?: MerchantProductListItem["status"];
  cursor?: string;
};

export function parseCatalogListContext({ q, status, productCursor }: SearchParams): CatalogListContext {
  const search = typeof q === "string" ? q.trim().slice(0, 80) : "";
  const context: CatalogListContext = {
    search: /[\p{Cc}\p{Cs}]/u.test(search) ? "" : search,
    status: status === "draft" || status === "published" || status === "archived" ? status : undefined,
  };
  if (typeof productCursor === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(productCursor)) {
    try {
      if (decodeCatalogCursor(productCursor)) context.cursor = productCursor;
    } catch (error) {
      if (!(error instanceof AppError && error.code === "invalid_input" && error.field === "cursor")) throw error;
    }
  }
  return context;
}

/** Only the catalog controls travel; each caller constructs its own same-store route. */
export function catalogListLocation(path: string, { search, status, cursor }: CatalogListContext): string {
  const query = new URLSearchParams();
  if (search) query.set("q", search);
  if (status) query.set("status", status);
  if (cursor) query.set("productCursor", cursor);
  return query.size ? `${path}?${query}` : path;
}
