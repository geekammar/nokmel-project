import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { categories, productSkus, products } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { assertOnHand, setOnHand } from "../inventory";
import { replaceProductMedia } from "../media";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { assertRevision } from "../stores";
import { isUniqueViolation } from "@/shared/postgres-errors";
import { loadMerchantProduct, type MerchantProduct } from "./load-product";
import {
  assertCatalogName,
  assertPriceMinor,
  assertProductDescription,
  assertProductId,
  assertSlug,
} from "./validation";

type ImageInput = { kind: "keep" } | { kind: "clear" } | { kind: "set"; mediaId: string };

function parseImage(value: unknown): ImageInput {
  if (value === undefined) return { kind: "keep" };
  if (value === null || value === "") return { kind: "clear" };
  return { kind: "set", mediaId: assertUuid(value, "imageMediaId") };
}

export async function updateProduct(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    productId: unknown;
    categoryId: unknown;
    slug: unknown;
    nameAr: unknown;
    nameEn: unknown;
    descriptionAr?: unknown;
    descriptionEn?: unknown;
    priceMinor: unknown;
    onHand: unknown;
    saleEnabled?: unknown;
    featuredOffer?: unknown;
    imageMediaId?: unknown;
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
  const nameAr = assertCatalogName(input.nameAr, "nameAr");
  const nameEn = assertCatalogName(input.nameEn, "nameEn");
  const descriptionAr = assertProductDescription(input.descriptionAr, "descriptionAr");
  const descriptionEn = assertProductDescription(input.descriptionEn, "descriptionEn");
  const priceMinor = assertPriceMinor(input.priceMinor);
  const onHand = assertOnHand(input.onHand);
  const { saleEnabled, featuredOffer } = input;
  if (saleEnabled !== undefined && typeof saleEnabled !== "boolean") {
    throw new AppError("invalid_input", 400, { field: "saleEnabled" });
  }
  if (featuredOffer !== undefined && typeof featuredOffer !== "boolean") {
    throw new AppError("invalid_input", 400, { field: "featuredOffer" });
  }
  const image = parseImage(input.imageMediaId);
  const expectedRevision = assertRevision(input.expectedRevision);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `catalog.product.update:${access.storeId}`;
  const now = input.now ?? new Date();

  try {
    return await db.transaction(async (tx) => {
      await lockOperation(tx, actor!.userId, operation, operationKey);
      const existing = await findOperation(tx, actor!.userId, operation, operationKey);
      if (existing) {
        const replayId = typeof existing.productId === "string" ? existing.productId : "";
        const row = await loadMerchantProduct(tx, access.storeId, replayId);
        if (!row) throw new AppError("conflict", 409);
        return { ...row, replayed: true };
      }

      const [current] = await tx
        .select({
          revision: products.revision,
          status: products.status,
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
          nameAr,
          nameEn,
          descriptionAr,
          descriptionEn,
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

      await setOnHand(tx, {
        storeId: access.storeId,
        skuId: current.skuId,
        onHand,
        now,
      });

      if (image.kind !== "keep") {
        await replaceProductMedia(tx, {
          storeId: access.storeId,
          productId,
          mediaId: image.kind === "set" ? image.mediaId : null,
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
        { productId, revision: updated.revision, storeId: access.storeId },
        now,
      );
      return { ...updated, replayed: false };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("slug_taken", 409, { field: "slug" });
    throw error;
  }
}
