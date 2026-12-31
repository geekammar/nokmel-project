import { and, eq, sql } from "drizzle-orm";
import { products, productDeliveryContent } from "@/db/schema";
import type { Database, Executor } from "@/db/types";
import { DELIVERY_STORE_MAX_BYTES, type ProductDeliverySettings } from "@/shared/product-delivery";
import { AppError, assertUuid, isMerchantWriter, requireMerchantWorkspaceAccess, type Principal } from "../identity";
import { parseProductDelivery } from "./product-delivery-validation";

async function loadSettings(db: Executor, storeId: string, productId: string): Promise<ProductDeliverySettings> {
  const [row] = await db.select({
    enabled: products.automaticDelivery,
    revision: productDeliveryContent.revision,
    message: productDeliveryContent.message,
    url: productDeliveryContent.url,
    fileName: productDeliveryContent.fileName,
  }).from(products).leftJoin(productDeliveryContent, and(eq(productDeliveryContent.productId, products.id), eq(productDeliveryContent.storeId, products.storeId)))
    .where(and(eq(products.storeId, storeId), eq(products.id, productId)));
  if (!row) throw new AppError("not_found", 404);
  return { ...row, revision: row.revision ?? 0, message: row.message ?? "" };
}

export async function getProductDelivery(db: Database, actor: Principal | null, storeId: string, productId: string) {
  assertUuid(storeId, "storeId");
  assertUuid(productId, "productId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  if (!isMerchantWriter(access.role)) throw new AppError("forbidden", 403);
  return loadSettings(db, storeId, productId);
}

export async function saveProductDelivery(db: Database, actor: Principal | null, storeId: string, productId: string, input: Record<string, unknown>) {
  assertUuid(storeId, "storeId");
  assertUuid(productId, "productId");
  const parsed = parseProductDelivery(input);
  return db.transaction(async (tx) => {
    await requireMerchantWorkspaceAccess(tx, actor, storeId, "write", { lock: true });
    // Serializes private storage quota and writes within this store.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"product.delivery:" + storeId}))`);
    const [product] = await tx.select({ status: products.status, enabled: products.automaticDelivery })
      .from(products).where(and(eq(products.storeId, storeId), eq(products.id, productId))).for("update");
    if (!product) throw new AppError("not_found", 404);
    if (product.status === "archived") throw new AppError("product_archived", 409);
    const previous = await loadSettings(tx, storeId, productId);
    if (previous.revision !== parsed.expectedRevision) throw new AppError("stale_revision", 409);
    const whereContent = and(eq(productDeliveryContent.productId, productId), eq(productDeliveryContent.storeId, storeId));
    if (!parsed.enabled) {
      if (product.enabled && previous.revision) {
        await tx.update(productDeliveryContent).set({ revision: previous.revision + 1, updatedAt: new Date() }).where(whereContent);
      }
    } else {
      if (parsed.fileAction === "replace") {
        const [usage] = await tx.select({ size: sql<number>`coalesce(sum(octet_length(${productDeliveryContent.fileBytes})), 0)::int` })
          .from(productDeliveryContent)
          .where(and(eq(productDeliveryContent.storeId, storeId), sql`${productDeliveryContent.productId} <> ${productId}`));
        if (usage.size + parsed.file!.fileBytes.length > DELIVERY_STORE_MAX_BYTES) throw new AppError("invalid_input", 400, { field: "file" });
      }
      const attachment = parsed.fileAction === "keep" ? {} : parsed.file ?? { fileName: null, fileBytes: null };
      const changes = { message: parsed.message, url: parsed.url, ...attachment, revision: previous.revision + 1, updatedAt: new Date() };
      if (previous.revision) {
        await tx.update(productDeliveryContent).set(changes).where(whereContent);
      } else {
        await tx.insert(productDeliveryContent).values({ productId, storeId, ...changes });
      }
    }
    if (product.enabled !== parsed.enabled) {
      await tx.update(products).set({ automaticDelivery: parsed.enabled, updatedAt: new Date() })
        .where(and(eq(products.storeId, storeId), eq(products.id, productId)));
    }
    return loadSettings(tx, storeId, productId);
  });
}
