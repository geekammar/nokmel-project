import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { categories } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { suggestCatalogSlug } from "./suggest-catalog-slug";
import { assertSlug } from "./validation";
import { assertCategoryReplay, categoryCommandFingerprint, optionalCategoryName, requireCategoryName } from "./category-authoring";

export type CategoryResult = {
  id: string;
  storeId: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  enabled: boolean;
  revision: number;
  replayed: boolean;
};

export async function createCategory(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    slug?: unknown;
    nameAr?: unknown;
    nameEn?: unknown;
    enabled?: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<CategoryResult> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const slug = input.slug === undefined ? null : assertSlug(input.slug);
  const nameAr = optionalCategoryName(input.nameAr, "nameAr") ?? "";
  const nameEn = optionalCategoryName(input.nameEn, "nameEn") ?? "";
  requireCategoryName(nameAr, nameEn);
  if (input.enabled !== undefined && typeof input.enabled !== "boolean") {
    throw new AppError("invalid_input", 400, { field: "enabled" });
  }
  const enabled = input.enabled ?? true;
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `catalog.category.create:${access.storeId}`;
  const now = input.now ?? new Date();
  const fingerprint = categoryCommandFingerprint([slug, nameAr, nameEn, enabled]);

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      if (slug === null && existing.fingerprint === undefined) throw new AppError("conflict", 409);
      assertCategoryReplay(existing, fingerprint);
      const categoryId = typeof existing.categoryId === "string" ? existing.categoryId : "";
      const [row] = await tx
        .select({
          id: categories.id,
          storeId: categories.storeId,
          slug: categories.slug,
          nameAr: categories.nameAr,
          nameEn: categories.nameEn,
          enabled: categories.enabled,
          revision: categories.revision,
        })
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.storeId, access.storeId)))
        .limit(1);
      if (!row) throw new AppError("conflict", 409);
      return { ...row, replayed: true };
    }

    let created: Omit<CategoryResult, "replayed"> | undefined;
    for (let attempt = 0; attempt < 4 && !created; attempt++) {
      [created] = await tx.insert(categories).values({
        storeId, slug: slug ?? suggestCatalogSlug(nameEn || nameAr, attempt > 0, "category"),
        nameAr, nameEn, enabled, revision: 0, createdAt: now, updatedAt: now,
      }).onConflictDoNothing({ target: [categories.storeId, categories.slug] }).returning({
        id: categories.id, storeId: categories.storeId, slug: categories.slug,
        nameAr: categories.nameAr, nameEn: categories.nameEn, enabled: categories.enabled, revision: categories.revision,
      });
      if (!created && slug !== null) throw new AppError("slug_taken", 409, { field: "slug" });
    }
    if (!created) throw new AppError("conflict", 409);

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      { categoryId: created.id, storeId: access.storeId, fingerprint },
      now,
    );
    return { ...created, replayed: false };
  });
}
