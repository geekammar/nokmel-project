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
    slug: unknown;
    nameAr?: unknown;
    nameEn?: unknown;
    enabled?: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<CategoryResult> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const slug = assertSlug(input.slug);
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

  try {
    return await db.transaction(async (tx) => {
      await lockOperation(tx, actor!.userId, operation, operationKey);
      const existing = await findOperation(tx, actor!.userId, operation, operationKey);
      if (existing) {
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

      const [created] = await tx
        .insert(categories)
        .values({
          storeId: access.storeId,
          slug,
          nameAr,
          nameEn,
          enabled,
          revision: 0,
          createdAt: now,
          updatedAt: now,
        })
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
        { categoryId: created.id, storeId: access.storeId, fingerprint },
        now,
      );
      return { ...created, replayed: false };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("slug_taken", 409, { field: "slug" });
    throw error;
  }
}
