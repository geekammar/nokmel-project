// Route-local navigation only. No caller-supplied redirect targets.
export const orderViews = ["all", "attention", "transfers"] as const;
export type OrderView = (typeof orderViews)[number];

export function parseOrderView(input: string | string[] | undefined): OrderView {
  const value = Array.isArray(input) ? input[0] : input;
  return value === "attention" || value === "transfers" ? value : "all";
}

export function orderListLocation(path: string, view: OrderView, cursor?: string | string[]): string {
  const query = new URLSearchParams();
  if (view !== "all") query.set("view", view);
  // The orders module still decodes and validates the keyset cursor.
  if (typeof cursor === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(cursor)) {
    query.set("orderCursor", cursor);
  }
  return query.size ? `${path}?${query}` : path;
}
