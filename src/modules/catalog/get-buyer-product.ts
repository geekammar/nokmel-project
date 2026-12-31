import { localizedCategoryName } from "@/shared/category-name";
import { productContentRead } from "./product-content-read";
import { and, eq } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { categories, inventory, productSkus, products, stores } from "@/db/schema";
import { assertUuid } from "../identity";
import { sumActiveReservations } from "../inventory";
import { getProductMediaForMerchant } from "../media";
import {
  UNTRACKED_AVAILABILITY_MAX,
  type BuyerCatalogItem,
} from "./buyer-catalog";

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
      ...productContentRead,
      categoryId: categories.id,
      categorySlug: categories.slug,
      categoryNameAr: categories.nameAr,
      categoryNameEn: categories.nameEn,
      priceMinor: productSkus.priceMinor,
      onHand: inventory.onHand,
      inventoryTrackingEnabled: stores.inventoryTrackingEnabled,
      saleEnabled: products.saleEnabled,
    })
    .from(products)
    .innerJoin(stores, eq(stores.id, products.storeId))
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
        eq(products.automaticDelivery, false),
        eq(productSkus.isDefault, true),
        eq(categories.enabled, true),
      ),
    )
    .limit(1);
  if (!row) return null;
  const [media, reserved] = await Promise.all([
    getProductMediaForMerchant(db, storeId, row.id, true),
    row.inventoryTrackingEnabled
      ? sumActiveReservations(db, storeId, [row.skuId])
      : Promise.resolve(new Map<string, number>()),
  ]);
  const availableQuantity = !row.saleEnabled
    ? 0
    : row.inventoryTrackingEnabled
      ? Math.max(0, row.onHand - (reserved.get(row.skuId) ?? 0))
      : UNTRACKED_AVAILABILITY_MAX;
  return {
    id: row.id,
    skuId: row.skuId,
    slug: row.slug,
    name: input.locale === "ar" ? row.nameAr : row.nameEn,
    description: input.locale === "ar" ? row.descriptionAr : row.descriptionEn,
    ...(row.nameLocale ? { nameLocale: row.nameLocale } : {}),
    ...(row.descriptionLocale ? { descriptionLocale: row.descriptionLocale } : {}),
    category: {
      id: row.categoryId,
      slug: row.categorySlug,
      name: localizedCategoryName(row.categoryNameAr, row.categoryNameEn, input.locale),
    },
    priceMinor: row.priceMinor,
    inStock: row.saleEnabled && (!row.inventoryTrackingEnabled || row.onHand > 0),
    availableQuantity,
    saleEnabled: row.saleEnabled,
    imageMediaId: media[0]?.id ?? null,
    imageMediaIds: media.map(({ id }) => id),
  };
}
