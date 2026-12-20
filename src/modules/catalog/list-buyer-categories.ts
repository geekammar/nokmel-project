import { localizedCategoryName } from "@/shared/category-name";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { categories, products } from "@/db/schema";
import { assertUuid } from "../identity";

export type BuyerCategory = {
  id: string;
  slug: string;
  name: string;
  productCount: number;
};

export async function listBuyerCategories(
  db: Executor,
  storeIdValue: unknown,
  input: { locale: "ar" | "en"; limit?: number; offset?: number },
): Promise<BuyerCategory[]> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const limit = Math.min(Math.max(input.limit ?? 8, 1), 20);
  const count = sql<number>`count(${products.id})::int`;
  const rows = await db
    .select({
      id: categories.id,
      slug: categories.slug,
      nameAr: categories.nameAr,
      nameEn: categories.nameEn,
      productCount: count,
    })
    .from(categories)
    .innerJoin(
      products,
      and(
        eq(products.categoryId, categories.id),
        eq(products.storeId, categories.storeId),
        eq(products.status, "published"),
      ),
    )
    .where(and(eq(categories.storeId, storeId), eq(categories.enabled, true)))
    .groupBy(categories.id, categories.slug, categories.nameAr, categories.nameEn)
    .orderBy(asc(categories.displayPosition), asc(categories.createdAt), asc(categories.id))
    .limit(limit)
    .offset(input.offset ?? 0);
  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: localizedCategoryName(row.nameAr, row.nameEn, input.locale),
    productCount: row.productCount,
  }));
}
