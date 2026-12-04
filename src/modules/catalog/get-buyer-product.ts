import { and, eq } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { categories, inventory, productSkus, products } from "@/db/schema";
import { assertUuid } from "../identity";
import { sumActiveReservations } from "../inventory";
import { getProductMediaForMerchant } from "../media";
import type { BuyerCatalogItem } from "./buyer-catalog";

export async function getBuyerProduct(
  db: Executor,
  storeIdValue: unknown,
  input: { locale: "ar" | "en"; productId: unknown },
): Promise<(BuyerCatalogItem & { imageMediaIds: string[]; availableQuantity: number }) | null> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const productId = assertUuid(input.productId, "productId");
  const [row] = await db
    .select({
      id: products.id,
      skuId: productSkus.id,
      slug: products.slug,
      nameAr: products.nameAr,
      nameEn: products.nameEn,
      descriptionAr: products.descriptionAr,
      descriptionEn: products.descriptionEn,
      categoryId: categories.id,
      categorySlug: categories.slug,
      categoryNameAr: categories.nameAr,
      categoryNameEn: categories.nameEn,
      priceMinor: productSkus.priceMinor,
      onHand: inventory.onHand,
      saleEnabled: products.saleEnabled,
    })
    .from(products)
    .innerJoin(
      categories,
      and(eq(categories.id, products.categoryId), eq(categories.storeId, products.storeId)),
    )
    .innerJoin(
      productSkus,
      and(eq(productSkus.productId, products.id), eq(productSkus.storeId, products.storeId)),
    )
    .innerJoin(
      inventory,
      and(eq(inventory.skuId, productSkus.id), eq(inventory.storeId, products.storeId)),
    )
    .where(
      and(
        eq(products.storeId, storeId),
        eq(products.id, productId),
        eq(products.status, "published"),
        eq(productSkus.isDefault, true),
        eq(categories.enabled, true),
      ),
    )
    .limit(1);
  if (!row) return null;
  const [media, reserved] = await Promise.all([
    getProductMediaForMerchant(db, storeId, row.id, true),
    sumActiveReservations(db, storeId, [row.skuId]),
  ]);
  return {
    id: row.id,
    skuId: row.skuId,
    slug: row.slug,
    name: input.locale === "ar" ? row.nameAr : row.nameEn,
    description: input.locale === "ar" ? row.descriptionAr : row.descriptionEn,
    category: {
      id: row.categoryId,
      slug: row.categorySlug,
      name: input.locale === "ar" ? row.categoryNameAr : row.categoryNameEn,
    },
    priceMinor: row.priceMinor,
    inStock: row.saleEnabled && row.onHand > 0,
    availableQuantity: row.saleEnabled ? Math.max(0, row.onHand - (reserved.get(row.skuId) ?? 0)) : 0,
    saleEnabled: row.saleEnabled,
    imageMediaId: media[0]?.id ?? null,
    imageMediaIds: media.map(({ id }) => id),
  };
}
