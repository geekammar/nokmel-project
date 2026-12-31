import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { categories, products, productDeliveryContent } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { publishProductMedia } from "../media";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { assertRevision } from "../stores";
import { loadMerchantProduct, type MerchantProduct } from "./load-product";
import { productCommandFingerprint, verifyProductReplay } from "./product-authoring";
import { assertProductId } from "./validation";

export async function publishProduct(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    productId: unknown;
    expectedRevision: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<MerchantProduct & { replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const productId = assertProductId(input.productId);
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const expectedRevision = assertRevision(input.expectedRevision);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `catalog.product.publish:${access.storeId}`;
  const now = input.now ?? new Date();
  const fingerprint = productCommandFingerprint([productId, expectedRevision]);

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      verifyProductReplay(existing, fingerprint, productId);
      const replayId = typeof existing.productId === "string" ? existing.productId : "";
      const row = await loadMerchantProduct(tx, access.storeId, replayId);
      if (!row) throw new AppError("conflict", 409);
      return { ...row, replayed: true };
    }

    const [current] = await tx
      .select({ revision: products.revision, status: products.status, categoryId: products.categoryId, automaticDelivery: products.automaticDelivery })
      .from(products)
      .where(and(eq(products.id, productId), eq(products.storeId, access.storeId)))
      .for("update")
      .limit(1);
    if (!current) throw new AppError("not_found", 404);
    if (current.revision !== expectedRevision) throw new AppError("stale_revision", 409);
    if (current.status === "published") throw new AppError("conflict", 409);
    if (current.automaticDelivery) {
      const [delivery] = await tx.select({ message: productDeliveryContent.message }).from(productDeliveryContent)
        .where(and(eq(productDeliveryContent.productId, productId), eq(productDeliveryContent.storeId, storeId)));
      if (!delivery?.message.trim()) throw new AppError("invalid_input", 400, { field: "deliveryMessage" });
    }

    const [category] = await tx
      .select({ enabled: categories.enabled })
      .from(categories)
      .where(and(eq(categories.id, current.categoryId), eq(categories.storeId, access.storeId)))
      .limit(1);
    if (!category) throw new AppError("not_found", 404);
    if (!category.enabled) throw new AppError("category_disabled", 409);

    await tx
      .update(products)
      .set({
        status: "published",
        revision: current.revision + 1,
        publishedAt: now,
        archivedAt: null,
        updatedAt: now,
      })
      .where(and(eq(products.id, productId), eq(products.storeId, access.storeId)));

    await publishProductMedia(tx, { storeId: access.storeId, productId, now });

    const published = await loadMerchantProduct(tx, access.storeId, productId);
    if (!published) throw new AppError("internal", 500);

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      { productId, revision: published.revision, storeId: access.storeId, fingerprint },
      now,
    );
    return { ...published, replayed: false };
  });
}
