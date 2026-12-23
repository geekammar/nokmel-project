import type { BuyerCatalogItem } from "@/modules/catalog";

export type PreviewAvailability = "stock" | "notForSale" | "outOfStock";

/**
 * Presentation-only mapping for the private storefront preview. It never
 * changes product eligibility, inventory semantics, checkout authorization or
 * the database schema.
 *
 * A published product can be unavailable in two distinct ways: sale is paused
 * (saleEnabled=false) or its tracked stock ran out. Labeling a sale-paused
 * product "Out of stock" is factually wrong and hides the real reason, so the
 * preview keeps the two states apart. Untracked products with sale enabled
 * stay "in stock" by the same rule the catalog module already applies.
 */
export function previewAvailability(
  item: Pick<BuyerCatalogItem, "inStock" | "saleEnabled">,
): PreviewAvailability {
  if (item.inStock) return "stock";
  return item.saleEnabled === false ? "notForSale" : "outOfStock";
}
