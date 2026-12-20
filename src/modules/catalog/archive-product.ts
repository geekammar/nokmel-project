import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { products } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { archiveProductMedia } from "../media";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { assertRevision } from "../stores";
import { loadMerchantProduct, type MerchantProduct } from "./load-product";
import { assertProductId } from "./validation";

export async function archiveProduct(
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
  const operation = `catalog.product.archive:${access.storeId}`;
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      // The stored revision is the result of exactly one increment. Bind even
      // legacy archive receipts to the same product and submitted revision.
      if (existing.productId !== productId || existing.revision !== expectedRevision + 1) {
        throw new AppError("conflict", 409);
      }
      const row = await loadMerchantProduct(tx, access.storeId, productId);
      if (!row) throw new AppError("conflict", 409);
      return { ...row, replayed: true };
    }

    const [current] = await tx
      .select({ revision: products.revision, status: products.status })
      .from(products)
      .where(and(eq(products.id, productId), eq(products.storeId, access.storeId)))
      .for("update")
      .limit(1);
    if (!current) throw new AppError("not_found", 404);
    if (current.revision !== expectedRevision) throw new AppError("stale_revision", 409);
    if (current.status === "archived") throw new AppError("conflict", 409);

    await tx
      .update(products)
      .set({
        status: "archived",
        revision: current.revision + 1,
        archivedAt: now,
        updatedAt: now,
      })
      .where(and(eq(products.id, productId), eq(products.storeId, access.storeId)));

    await archiveProductMedia(tx, { storeId: access.storeId, productId });

    const archived = await loadMerchantProduct(tx, access.storeId, productId);
    if (!archived) throw new AppError("internal", 500);

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      { productId, revision: archived.revision, storeId: access.storeId },
      now,
    );
    return { ...archived, replayed: false };
  });
}
