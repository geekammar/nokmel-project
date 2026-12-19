import { localizedCategoryName } from "@/shared/category-name";
import { and, eq } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { categories } from "@/db/schema";
import { assertUuid } from "../identity";

export type BuyerCategorySummary = { id: string; slug: string; name: string };

export async function getBuyerCategory(
  db: Executor,
  storeIdValue: unknown,
  input: { locale: "ar" | "en"; categoryId: unknown },
): Promise<BuyerCategorySummary | null> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const categoryId = assertUuid(input.categoryId, "categoryId");
  const [row] = await db
    .select({
      id: categories.id,
      slug: categories.slug,
      nameAr: categories.nameAr,
      nameEn: categories.nameEn,
    })
    .from(categories)
    .where(
      and(
        eq(categories.storeId, storeId),
        eq(categories.id, categoryId),
        eq(categories.enabled, true),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    name: localizedCategoryName(row.nameAr, row.nameEn, input.locale),
  };
}
