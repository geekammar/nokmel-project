export type CatalogListContext = {
  search: string;
  status?: "draft" | "published" | "archived";
  cursor?: string;
};

/** Only the catalog controls travel; each caller constructs its own same-store route. */
export function catalogListLocation(path: string, { search, status, cursor }: CatalogListContext, journey?: "create" | "draft-categories"): string {
  const query = new URLSearchParams();
  if (journey === "create") query.set("new", "1");
  if (journey === "draft-categories") query.set("from", "product");
  if (search) query.set("q", search);
  if (status) query.set("status", status);
  if (cursor) query.set("productCursor", cursor);
  return query.size ? `${path}?${query}` : path;
}
