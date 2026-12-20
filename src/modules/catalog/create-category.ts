import { and, eq } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { categories } from "@/db/schema";
import { categoryCreateIntent } from "@/shared/category-create-recovery";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { suggestCatalogSlug } from "./suggest-catalog-slug";
import { assertSlug } from "./validation";
import { categoryCommandFingerprint, optionalCategoryName, requireCategoryName } from "./category-authoring";

export type CategoryResult = {
  id: string;
  storeId: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  enabled: boolean;
  revision: number;
  automaticLink: boolean;
  replayed: boolean;
};

async function resolveCreatedCategory(
  db: Executor, storeId: string, receipt: Record<string, unknown>, expected?: string,
): Promise<CategoryResult> {
  const { categoryId, fingerprint } = receipt;
  if (receipt.storeId !== storeId || typeof categoryId !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(categoryId) ||
      typeof fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(fingerprint) ||
      (expected !== undefined && fingerprint !== expected) ||
      (receipt.revision !== undefined && receipt.revision !== 0)) {
    throw new AppError("conflict", 409);
  }
  const [row] = await db.select({
    id: categories.id, storeId: categories.storeId, slug: categories.slug,
    nameAr: categories.nameAr, nameEn: categories.nameEn,
    enabled: categories.enabled, revision: categories.revision,
  }).from(categories)
    .where(and(eq(categories.id, categoryId), eq(categories.storeId, storeId))).limit(1);
  // Automatic and explicitly entered links have different intent fingerprints.
  // Verify the original fields against either form; edited rows aren't proof.
  if (!row || row.revision !== 0) throw new AppError("conflict", 409);
  const automaticLink = categoryCommandFingerprint(categoryCreateIntent({ ...row, slug: undefined })) === fingerprint;
  if (!automaticLink && categoryCommandFingerprint(categoryCreateIntent(row)) !== fingerprint) throw new AppError("conflict", 409);
  return { ...row, automaticLink, replayed: true };
}

function categoryCreationOperation(storeId: string) {
  return `catalog.category.create:${storeId}`;
}

export async function getCategoryCreationReceipt(
  db: Database, actor: Principal | null, storeIdValue: unknown, operationKeyValue: unknown, expected?: unknown,
): Promise<CategoryResult | null> {
  const storeId = assertUuid(storeIdValue, "storeId");
  // Recovery is offered from a create control; a suspended workspace must
  // not get a "missing, retry" result even if an old editor is still open.
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const operationKey = assertUuid(operationKeyValue, "operationKey");
  if (expected !== undefined && (typeof expected !== "string" || !/^[a-f0-9]{64}$/.test(expected))) {
    throw new AppError("invalid_input", 400, { field: "operationExpectation" });
  }
  const receipt = await findOperation(db, actor!.userId, categoryCreationOperation(access.storeId), operationKey);
  return receipt ? resolveCreatedCategory(db, access.storeId, receipt, expected) : null;
}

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
  const operation = categoryCreationOperation(access.storeId);
  const now = input.now ?? new Date();
  const fingerprint = categoryCommandFingerprint(categoryCreateIntent({ slug: slug ?? undefined, nameAr, nameEn, enabled }));

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) return resolveCreatedCategory(tx, access.storeId, existing, fingerprint);

    let created: Omit<CategoryResult, "replayed" | "automaticLink"> | undefined;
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
      { categoryId: created.id, storeId: access.storeId, revision: 0, fingerprint },
      now,
    );
    return { ...created, automaticLink: slug === null, replayed: false };
  });
}
