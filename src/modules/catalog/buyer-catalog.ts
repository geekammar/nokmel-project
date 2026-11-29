import { and, desc, eq, lt, or } from "drizzle-orm";
import type { Database } from "@/db/types";
import { categories, inventory, productSkus, products } from "@/db/schema";
import { assertUuid } from "../identity";
import { getPublicProductMediaMap } from "../media";
import {
  decodeCatalogCursor,
  encodeCatalogCursor,
  parseCatalogLimit,
  type CatalogCursor,
} from "./validation";

export type BuyerCatalogItem = {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: { id: string; slug: string; name: string };
  priceMinor: number;
  inStock: boolean;
  imageMediaId: string | null;
};

export type BuyerCatalog = {
  items: BuyerCatalogItem[];
  nextCursor: string | null;
};

export async function getBuyerCatalog(
  db: Database,
  storeIdValue: unknown,
  input: { locale: "ar" | "en"; limit?: unknown; cursor?: unknown },
): Promise<BuyerCatalog> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const limit = parseCatalogLimit(input.limit);
  const cursor = decodeCatalogCursor(input.cursor);

  const rows = await db
    .select({
      id: products.id,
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
      createdAt: products.createdAt,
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
        eq(products.status, "published"),
        eq(categories.enabled, true),
        cursor
          ? or(
              lt(products.createdAt, cursor.createdAt),
              and(eq(products.createdAt, cursor.createdAt), lt(products.id, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(products.createdAt), desc(products.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const media = await getPublicProductMediaMap(
    db,
    storeId,
    page.map((row) => row.id),
  );
  const items = page.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: input.locale === "ar" ? row.nameAr : row.nameEn,
    description: input.locale === "ar" ? row.descriptionAr : row.descriptionEn,
    category: {
      id: row.categoryId,
      slug: row.categorySlug,
      name: input.locale === "ar" ? row.categoryNameAr : row.categoryNameEn,
    },
    priceMinor: row.priceMinor,
    inStock: row.onHand > 0,
    imageMediaId: media.get(row.id)?.id ?? null,
  }));
  const last = page.at(-1);
  const nextCursor =
    hasMore && last
      ? encodeCatalogCursor({ createdAt: last.createdAt, id: last.id } satisfies CatalogCursor)
      : null;
  return { items, nextCursor };
}
