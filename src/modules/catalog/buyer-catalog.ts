import { localizedCategoryName } from "@/shared/category-name";
import { productContentRead } from "./product-content-read";
import { and, desc, eq, ilike, lt, or } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { categories, inventory, productSkus, products, stores } from "@/db/schema";
import { assertUuid } from "../identity";
import { getPublicProductMediaMap } from "../media";
import {
  assertBuyerSearchQuery,
  decodeCatalogCursor,
  encodeCatalogCursor,
  parseCatalogLimit,
  type CatalogCursor,
} from "./validation";

export type BuyerCatalogItem = {
  id: string;
  skuId: string;
  slug: string;
  name: string;
  description: string;
  nameLocale?: "ar" | "en";
  descriptionLocale?: "ar" | "en";
  category: { id: string; slug: string; name: string };
  priceMinor: number;
  inStock: boolean;
  saleEnabled?: boolean;
  imageMediaId: string | null;
};

export type BuyerCatalog = {
  items: BuyerCatalogItem[];
  nextCursor: string | null;
};

/**
 * Untracked products still obey the cart quantity ceiling even though on-hand
 * stock is not an availability constraint.
 */
export const UNTRACKED_AVAILABILITY_MAX = 99;

function likePattern(query: string): string {
  return `%${query.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`;
}

function buyerCatalogRows(db: Executor) {
  return db.select({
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
    createdAt: products.createdAt,
  }).from(products)
    .innerJoin(stores, eq(stores.id, products.storeId))
    .innerJoin(categories, and(
      eq(categories.id, products.categoryId), eq(categories.storeId, products.storeId),
    ))
    .innerJoin(productSkus, and(
      eq(productSkus.productId, products.id), eq(productSkus.storeId, products.storeId),
    ))
    .innerJoin(inventory, and(
      eq(inventory.skuId, productSkus.id), eq(inventory.storeId, products.storeId),
    ));
}

function visibleProducts(storeId: string) {
  return and(eq(products.storeId, storeId), eq(products.status, "published"), eq(products.automaticDelivery, false), eq(categories.enabled, true));
}

export async function hasPublishedBuyerCatalogItem(
  db: Executor, storeId: string, options: { lock?: boolean } = {},
): Promise<boolean> {
  const query = buyerCatalogRows(db).where(visibleProducts(storeId)).limit(1);
  // On activation, hold a visible item and its supporting rows through commit.
  const rows = await (options.lock ? query.for("share", { of: [products, categories, productSkus, inventory] }) : query);
  return rows.length > 0;
}

export async function getBuyerCatalog(
  db: Executor,
  storeIdValue: unknown,
  input: {
    locale: "ar" | "en";
    limit?: unknown;
    cursor?: unknown;
    categoryId?: unknown;
    query?: unknown;
    offersOnly?: boolean;
  },
): Promise<BuyerCatalog> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const limit = parseCatalogLimit(input.limit);
  const cursor = decodeCatalogCursor(input.cursor);
  const categoryId =
    input.categoryId === undefined || input.categoryId === null || input.categoryId === ""
      ? undefined
      : assertUuid(input.categoryId, "categoryId");
  const query =
    input.query === undefined || input.query === null || input.query === ""
      ? undefined
      : assertBuyerSearchQuery(input.query);
  const pattern = query ? likePattern(query) : undefined;

  const rows = await buyerCatalogRows(db)
    .where(
      and(
        visibleProducts(storeId),
        input.offersOnly ? and(eq(products.featuredOffer, true), eq(products.saleEnabled, true)) : undefined,
        categoryId ? eq(products.categoryId, categoryId) : undefined,
        pattern
          ? or(
              ilike(productContentRead.nameAr, pattern),
              ilike(productContentRead.nameEn, pattern),
              ilike(productContentRead.descriptionAr, pattern),
              ilike(productContentRead.descriptionEn, pattern),
            )
          : undefined,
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
    saleEnabled: row.saleEnabled,
    imageMediaId: media.get(row.id)?.id ?? null,
  }));
  const last = page.at(-1);
  const nextCursor =
    hasMore && last
      ? encodeCatalogCursor({ createdAt: last.createdAt, id: last.id } satisfies CatalogCursor)
      : null;
  return { items, nextCursor };
}
