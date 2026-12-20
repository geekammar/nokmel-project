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
import { isUniqueViolation } from "@/shared/postgres-errors";
import { assertSlug } from "./validation";
import { categoryCommandFingerprint, optionalCategoryName, requireCategoryName } from "./category-authoring";
import { assertRevision } from "../stores";
import type { CategoryResult } from "./create-category";

export async function getCategoryEditStatus(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  categoryIdValue: unknown,
) {
  const storeId = assertUuid(storeIdValue, "storeId");
  const categoryId = assertUuid(categoryIdValue, "categoryId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const [row] = await db.select({ id: categories.id, storeId: categories.storeId, revision: categories.revision })
    .from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.storeId, access.storeId)))
    .limit(1);
  if (!row) throw new AppError("not_found", 404);
  return row;
}

export async function updateCategory(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    categoryId: unknown;
    slug: unknown;
    nameAr?: unknown;
    nameEn?: unknown;
    enabled: unknown;
    expectedRevision: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<Omit<CategoryResult, "automaticLink">> {
  const storeId = assertUuid(input.storeId, "storeId");
  const categoryId = assertUuid(input.categoryId, "categoryId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const slug = assertSlug(input.slug);
  const nameAr = optionalCategoryName(input.nameAr, "nameAr");
  const nameEn = optionalCategoryName(input.nameEn, "nameEn");
  if (typeof input.enabled !== "boolean") {
    throw new AppError("invalid_input", 400, { field: "enabled" });
  }
  const enabled = input.enabled;
  const expectedRevision = assertRevision(input.expectedRevision);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `catalog.category.update:${access.storeId}`;
  const now = input.now ?? new Date();
  const fingerprint = categoryCommandFingerprint([categoryId, expectedRevision, slug, nameAr, nameEn, enabled]);

  try {
    return await db.transaction(async (tx) => {
      await lockOperation(tx, actor!.userId, operation, operationKey);
      const existing = await findOperation(tx, actor!.userId, operation, operationKey);
      if (existing) {
        if (existing.categoryId !== categoryId || existing.fingerprint !== fingerprint ||
            existing.revision !== expectedRevision + 1) throw new AppError("conflict", 409);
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

      const [current] = await tx
        .select({ revision: categories.revision, nameAr: categories.nameAr, nameEn: categories.nameEn })
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.storeId, access.storeId)))
        .for("update")
        .limit(1);
      if (!current) throw new AppError("not_found", 404);
      if (current.revision !== expectedRevision) throw new AppError("stale_revision", 409);
      requireCategoryName(nameAr ?? current.nameAr, nameEn ?? current.nameEn);

      const [updated] = await tx
        .update(categories)
        .set({
          slug,
          nameAr,
          nameEn,
          enabled,
          revision: current.revision + 1,
          updatedAt: now,
        })
        .where(and(eq(categories.id, categoryId), eq(categories.storeId, access.storeId)))
        .returning({
          id: categories.id,
          storeId: categories.storeId,
          slug: categories.slug,
          nameAr: categories.nameAr,
          nameEn: categories.nameEn,
          enabled: categories.enabled,
          revision: categories.revision,
        });

      await recordOperation(
        tx,
        actor!.userId,
        operation,
        operationKey,
        { categoryId: updated.id, revision: updated.revision, storeId: access.storeId, fingerprint },
        now,
      );
      return { ...updated, replayed: false };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("slug_taken", 409, { field: "slug" });
    throw error;
  }
}
