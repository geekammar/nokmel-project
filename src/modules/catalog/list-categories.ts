import { asc, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { categories } from "@/db/schema";
import {
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";

export type CategoryListItem = {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  enabled: boolean;
  revision: number;
};

export async function listCategories(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
): Promise<CategoryListItem[]> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  return db
    .select({
      id: categories.id,
      slug: categories.slug,
      nameAr: categories.nameAr,
      nameEn: categories.nameEn,
      enabled: categories.enabled,
      revision: categories.revision,
    })
    .from(categories)
    .where(eq(categories.storeId, storeId))
    .orderBy(asc(categories.displayPosition), asc(categories.createdAt), asc(categories.id))
    .limit(100);
}
