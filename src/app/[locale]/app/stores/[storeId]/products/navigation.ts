import { decodeCatalogCursor } from "@/modules/catalog";
import { AppError } from "@/modules/identity";
import type { CatalogListContext } from "@/shared/catalog-list-location";
export { catalogListLocation } from "@/shared/catalog-list-location";

type SearchParams = Record<string, string | string[] | undefined>;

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
