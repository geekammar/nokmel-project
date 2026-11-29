import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { categories, inventory, productSkus, products } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { assertOnHand } from "../inventory";
import { replaceProductMedia } from "../media";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { isUniqueViolation } from "@/shared/postgres-errors";
import { loadMerchantProduct, type MerchantProduct } from "./load-product";
import {
  assertCatalogName,
  assertPriceMinor,
  assertProductDescription,
  assertSlug,
} from "./validation";

export async function createProduct(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    categoryId: unknown;
    slug: unknown;
    nameAr: unknown;
    nameEn: unknown;
    descriptionAr?: unknown;
    descriptionEn?: unknown;
    priceMinor: unknown;
    onHand: unknown;
    imageMediaId?: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<MerchantProduct & { replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const categoryId = assertUuid(input.categoryId, "categoryId");
  const slug = assertSlug(input.slug);
  const nameAr = assertCatalogName(input.nameAr, "nameAr");
  const nameEn = assertCatalogName(input.nameEn, "nameEn");
  const descriptionAr = assertProductDescription(input.descriptionAr, "descriptionAr");
  const descriptionEn = assertProductDescription(input.descriptionEn, "descriptionEn");
  const priceMinor = assertPriceMinor(input.priceMinor);
  const onHand = assertOnHand(input.onHand);
  const imageMediaId =
    input.imageMediaId === undefined || input.imageMediaId === null || input.imageMediaId === ""
      ? null
      : assertUuid(input.imageMediaId, "imageMediaId");
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `catalog.product.create:${access.storeId}`;
  const now = input.now ?? new Date();

  try {
    return await db.transaction(async (tx) => {
      await lockOperation(tx, actor!.userId, operation, operationKey);
      const existing = await findOperation(tx, actor!.userId, operation, operationKey);
      if (existing) {
        const productId = typeof existing.productId === "string" ? existing.productId : "";
        const row = await loadMerchantProduct(tx, access.storeId, productId);
        if (!row) throw new AppError("conflict", 409);
        return { ...row, replayed: true };
      }

      const [category] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.storeId, access.storeId)))
        .limit(1);
      if (!category) throw new AppError("invalid_input", 400, { field: "categoryId" });

      const [product] = await tx
        .insert(products)
        .values({
          storeId: access.storeId,
          categoryId,
          slug,
          nameAr,
          nameEn,
          descriptionAr,
          descriptionEn,
          status: "draft",
          revision: 0,
          createdBy: actor!.userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: products.id });

      const skuCode = `SKU-${product.id.replaceAll("-", "").toUpperCase()}`;
      const [sku] = await tx
        .insert(productSkus)
        .values({
          storeId: access.storeId,
          productId: product.id,
          code: skuCode,
          priceMinor,
          isDefault: true,
          createdAt: now,
          updatedAt: now,
        })
        .returning({ id: productSkus.id });

      await tx.insert(inventory).values({
        skuId: sku.id,
        storeId: access.storeId,
        onHand,
        updatedAt: now,
      });

      if (imageMediaId) {
        await replaceProductMedia(tx, {
          storeId: access.storeId,
          productId: product.id,
          mediaId: imageMediaId,
          publish: false,
          now,
        });
      }

      const created = await loadMerchantProduct(tx, access.storeId, product.id);
      if (!created) throw new AppError("internal", 500);

      await recordOperation(
        tx,
        actor!.userId,
        operation,
        operationKey,
        { productId: product.id, storeId: access.storeId },
        now,
      );
      return { ...created, replayed: false };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("slug_taken", 409, { field: "slug" });
    throw error;
  }
}
