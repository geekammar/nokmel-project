import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { categories, productSkus, products, stores } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { assertOnHand, setOnHand } from "../inventory";
import { parseProductImageIds, replaceProductMedia } from "../media";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { assertRevision } from "../stores";
import { isUniqueViolation } from "@/shared/postgres-errors";
import { loadMerchantProduct, type MerchantProduct } from "./load-product";
import { parseProductContent, productCommandFingerprint, verifyProductReplay, type ProductContentInput } from "./product-authoring";
import {
  assertPriceMinor,
  assertProductId,
  assertSlug,
} from "./validation";

export async function updateProduct(
  db: Database,
  actor: Principal | null,
  input: ProductContentInput & {
    storeId: unknown;
    productId: unknown;
    categoryId: unknown;
    slug: unknown;
    priceMinor: unknown;
    onHand?: unknown;
    saleEnabled?: unknown;
    featuredOffer?: unknown;
    imageMediaId?: unknown;
    imageMediaIds?: unknown;
    expectedRevision: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<MerchantProduct & { replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const productId = assertProductId(input.productId);
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const categoryId = assertUuid(input.categoryId, "categoryId");
  const slug = assertSlug(input.slug);
  const content = parseProductContent(input, "update");
  if (!content.legacy && typeof input.priceMinor !== "number") throw new AppError("invalid_input", 400, { field: "priceMinor" });
  if (!content.legacy && input.onHand !== undefined && typeof input.onHand !== "number")
    throw new AppError("invalid_input", 400, { field: "onHand" });
  const priceMinor = assertPriceMinor(input.priceMinor);
  const onHand = input.onHand === undefined ? null : assertOnHand(input.onHand);
  const { saleEnabled, featuredOffer } = input;
  if (saleEnabled !== undefined && typeof saleEnabled !== "boolean") {
    throw new AppError("invalid_input", 400, { field: "saleEnabled" });
  }
  if (featuredOffer !== undefined && typeof featuredOffer !== "boolean") {
    throw new AppError("invalid_input", 400, { field: "featuredOffer" });
  }
  const imageMediaIds = parseProductImageIds(input.imageMediaIds, input.imageMediaId);
  const expectedRevision = assertRevision(input.expectedRevision);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `catalog.product.update:${access.storeId}`;
  const now = input.now ?? new Date();
  const fingerprint = productCommandFingerprint([productId, expectedRevision, categoryId, slug, content.values,
    priceMinor, onHand, saleEnabled, featuredOffer, imageMediaIds]);

  try {
    return await db.transaction(async (tx) => {
      await lockOperation(tx, actor!.userId, operation, operationKey);
      const existing = await findOperation(tx, actor!.userId, operation, operationKey);
      if (existing) {
        verifyProductReplay(existing, fingerprint, productId);
        const replayId = typeof existing.productId === "string" ? existing.productId : "";
        const row = await loadMerchantProduct(tx, access.storeId, replayId);
        if (!row) throw new AppError("conflict", 409);
        return { ...row, replayed: true };
      }

      const [store] = await tx.select({ tracking: stores.inventoryTrackingEnabled }).from(stores)
        .where(eq(stores.id, access.storeId)).for("share");
      if (!store) throw new AppError("not_found", 404);
      if (onHand === null && (content.legacy || store.tracking))
        throw new AppError("invalid_input", 400, { field: "onHand" });
      if (!content.legacy && !store.tracking && onHand !== null)
        throw new AppError("invalid_input", 400, { field: "onHand" });

      const [current] = await tx
        .select({
          revision: products.revision,
          status: products.status,
          name: products.name,
          description: products.description,
          descriptionAr: products.descriptionAr,
          descriptionEn: products.descriptionEn,
          skuId: productSkus.id,
        })
        .from(products)
        .innerJoin(
          productSkus,
          and(eq(productSkus.productId, products.id), eq(productSkus.storeId, products.storeId)),
        )
        .where(and(eq(products.id, productId), eq(products.storeId, access.storeId)))
        .for("update")
        .limit(1);
      if (!current) throw new AppError("not_found", 404);
      if (current.revision !== expectedRevision) throw new AppError("stale_revision", 409);
      if (current.status === "archived") throw new AppError("product_archived", 409);

      // Do not choose or overwrite the historic language during normal merchant edits.
      // Commerce-only edits carry no text fields and work on both representations.
      if ((content.legacy && (current.name !== null || current.description !== null)) ||
          (!content.legacy && content.values.name !== undefined && current.name === null) ||
          (!content.legacy && content.values.description !== undefined && current.description === null &&
            (current.name === null || Boolean(current.descriptionAr) || Boolean(current.descriptionEn)))) {
        throw new AppError("conflict", 409);
      }

      const [category] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, categoryId), eq(categories.storeId, access.storeId)))
        .limit(1);
      if (!category) throw new AppError("invalid_input", 400, { field: "categoryId" });

      await tx
        .update(products)
        .set({
          categoryId,
          slug,
          ...content.values,
          saleEnabled,
          featuredOffer,
          revision: current.revision + 1,
          updatedAt: now,
        })
        .where(and(eq(products.id, productId), eq(products.storeId, access.storeId)));

      await tx
        .update(productSkus)
        .set({ priceMinor, updatedAt: now })
        .where(
          and(eq(productSkus.id, current.skuId), eq(productSkus.storeId, access.storeId)),
        );

      if (onHand !== null) await setOnHand(tx, {
        storeId: access.storeId,
        skuId: current.skuId,
        onHand,
        now,
      });

      if (imageMediaIds !== undefined) {
        await replaceProductMedia(tx, {
          storeId: access.storeId,
          productId,
          mediaIds: imageMediaIds,
          publish: current.status === "published",
          now,
        });
      }

      const updated = await loadMerchantProduct(tx, access.storeId, productId);
      if (!updated) throw new AppError("internal", 500);

      await recordOperation(
        tx,
        actor!.userId,
        operation,
        operationKey,
        { productId, revision: updated.revision, storeId: access.storeId, fingerprint },
        now,
      );
      return { ...updated, replayed: false };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("slug_taken", 409, { field: "slug" });
    throw error;
  }
}
