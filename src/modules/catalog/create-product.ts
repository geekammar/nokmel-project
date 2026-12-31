import { eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { inventory, productSkus, products, stores } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { assertOnHand } from "../inventory";
import { parseProductImageIds, replaceProductMedia } from "../media";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { assertOptionalBoolean } from "../stores";
import { loadMerchantProduct, type MerchantProduct } from "./load-product";
import { assertPriceMinor, assertSlug } from "./validation";
import { parseProductContent, productCommandFingerprint, verifyProductReplay, type ProductContentInput } from "./product-authoring";
import { resolveProductCategory } from "./quick-product-defaults";
import { suggestCatalogSlug } from "./suggest-catalog-slug";

export async function createProduct(
  db: Database,
  actor: Principal | null,
  input: ProductContentInput & {
    storeId: unknown;
    categoryId?: unknown;
    slug?: unknown;
    priceMinor: unknown;
    onHand?: unknown;
    saleEnabled?: unknown;
    featuredOffer?: unknown;
    imageMediaId?: unknown;
    imageMediaIds?: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<MerchantProduct & { replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const content = parseProductContent(input, "create");
  const categoryId = input.categoryId === undefined && !content.legacy ? null : assertUuid(input.categoryId, "categoryId");
  const chosenSlug = input.slug === undefined && !content.legacy ? null : assertSlug(input.slug);
  if (!content.legacy && typeof input.priceMinor !== "number") throw new AppError("invalid_input", 400, { field: "priceMinor" });
  if (!content.legacy && input.onHand !== undefined && typeof input.onHand !== "number")
    throw new AppError("invalid_input", 400, { field: "onHand" });
  const priceMinor = assertPriceMinor(input.priceMinor);
  const quantity = input.onHand === undefined ? null : assertOnHand(input.onHand);
  const imageMediaIds = parseProductImageIds(input.imageMediaIds, input.imageMediaId);
  const saleEnabled = assertOptionalBoolean(input.saleEnabled, "saleEnabled", true);
  const featuredOffer = assertOptionalBoolean(input.featuredOffer, "featuredOffer", false);
  const hasNonDefaultCommercialOptions = !saleEnabled || featuredOffer;
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `catalog.product.create:${access.storeId}`;
  const now = input.now ?? new Date();
  // The default variant keeps the original fingerprint byte-for-byte. This
  // lets a saved request from an older app recover the existing receipt.
  const fingerprint = productCommandFingerprint([
    categoryId, chosenSlug, content.values, priceMinor, quantity, imageMediaIds,
    ...(hasNonDefaultCommercialOptions ? [{ saleEnabled, featuredOffer }] : []),
  ]);

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      // Older receipts do not prove canonical content or newly requested
      // commercial options. Only preserve default bilingual replay compatibility.
      if ((!content.legacy || hasNonDefaultCommercialOptions) && !existing.fingerprint) {
        throw new AppError("conflict", 409);
      }
      verifyProductReplay(existing, fingerprint);
      const productId = typeof existing.productId === "string" ? existing.productId : "";
      const row = await loadMerchantProduct(tx, access.storeId, productId);
      if (!row) throw new AppError("conflict", 409);
      return { ...row, replayed: true };
    }

    // Lock before selecting the default: concurrent first products share one category.
    const storeQuery = tx.select({ tracking: stores.inventoryTrackingEnabled, automaticDeliveryDefault: stores.automaticDeliveryDefault }).from(stores)
      .where(eq(stores.id, access.storeId));
    const [store] = await storeQuery.for(categoryId === null ? "no key update" : "share");
    if (!store) throw new AppError("not_found", 404);
    if (quantity === null && (content.legacy || store.tracking))
      throw new AppError("invalid_input", 400, { field: "onHand" });
    if (!content.legacy && !store.tracking && quantity !== null)
      throw new AppError("invalid_input", 400, { field: "onHand" });
    const resolvedCategoryId = await resolveProductCategory(tx, access.storeId, categoryId);

    let product: { id: string } | undefined;
    for (let attempt = 0; attempt < 4 && !product; attempt++) {
      const slug = chosenSlug ?? suggestCatalogSlug(content.values.name!, attempt > 0, "product");
      [product] = await tx.insert(products).values({
        storeId: access.storeId, categoryId: resolvedCategoryId,
        automaticDelivery: store.automaticDeliveryDefault, slug,
        ...content.values, saleEnabled, featuredOffer, status: "draft", revision: 0, createdBy: actor!.userId,
        createdAt: now, updatedAt: now,
      }).onConflictDoNothing({ target: [products.storeId, products.slug] }).returning({ id: products.id });
      if (!product && chosenSlug !== null) throw new AppError("slug_taken", 409, { field: "slug" });
    }
    if (!product) throw new AppError("conflict", 409);
    const onHand = quantity ?? 0;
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

    if (imageMediaIds?.length) {
      await replaceProductMedia(tx, {
        storeId: access.storeId,
        productId: product.id,
        mediaIds: imageMediaIds,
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
      { productId: product.id, storeId: access.storeId, fingerprint },
      now,
    );
    return { ...created, replayed: false };
  });
}
