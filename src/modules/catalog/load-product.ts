import { productContentRead } from "./product-content-read";
import { and, eq } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { categories, inventory, productSkus, products } from "@/db/schema";
import { getProductMediaForMerchant } from "../media";

export type MerchantProduct = {
  id: string;
  storeId: string;
  categoryId: string;
  categorySlug: string;
  categoryNameAr: string;
  categoryNameEn: string;
  slug: string;
  name: string | null;
  description: string | null;
  nameLocale: "ar" | "en" | null;
  descriptionLocale: "ar" | "en" | null;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  saleEnabled: boolean;
  featuredOffer: boolean;
  status: "draft" | "published" | "archived";
  revision: number;
  skuId: string;
  skuCode: string;
  priceMinor: number;
  onHand: number;
  imageMediaId: string | null;
  imageMediaIds: string[];
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  archivedAt: Date | null;
};

export async function loadMerchantProduct(
  executor: Executor,
  storeId: string,
  productId: string,
): Promise<MerchantProduct | null> {
  const [row] = await executor
    .select({
      id: products.id,
      storeId: products.storeId,
      categoryId: products.categoryId,
      categorySlug: categories.slug,
      categoryNameAr: categories.nameAr,
      categoryNameEn: categories.nameEn,
      slug: products.slug,
      ...productContentRead,
      status: products.status,
      saleEnabled: products.saleEnabled,
      featuredOffer: products.featuredOffer,
      revision: products.revision,
      skuId: productSkus.id,
      skuCode: productSkus.code,
      priceMinor: productSkus.priceMinor,
      onHand: inventory.onHand,
      createdAt: products.createdAt,
      updatedAt: products.updatedAt,
      publishedAt: products.publishedAt,
      archivedAt: products.archivedAt,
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
    .where(and(eq(products.id, productId), eq(products.storeId, storeId)))
    .limit(1);
  if (!row) return null;
  const image = await getProductMediaForMerchant(executor, storeId, productId);
  return { ...row, imageMediaId: image[0]?.id ?? null, imageMediaIds: image.map(({ id }) => id) };
}
