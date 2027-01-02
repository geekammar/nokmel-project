import { productContentRead } from "./product-content-read";
import { and, desc, eq, ilike, lt, or } from "drizzle-orm";
import type { Database } from "@/db/types";
import { categories, inventory, mediaAssets, productSkus, products } from "@/db/schema";
import {
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import {
  decodeCatalogCursor,
  encodeCatalogCursor,
  parseCatalogLimit,
  type CatalogCursor,
} from "./validation";

export type MerchantProductListItem = {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  nameLocale: "ar" | "en" | null;
  status: "draft" | "published" | "archived";
  revision: number;
  categoryNameAr: string;
  categoryNameEn: string;
  categoryEnabled: boolean;
  saleEnabled: boolean;
  priceMinor: number;
  onHand: number;
  imageMediaId: string | null;
  updatedAt: Date;
};

export async function listMerchantProducts(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  input: { digitalOnly?: boolean; limit?: unknown; cursor?: unknown; search?: string; status?: MerchantProductListItem["status"] } = {},
): Promise<{ items: MerchantProductListItem[]; nextCursor: string | null }> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const limit = parseCatalogLimit(input.limit);
  const cursor = decodeCatalogCursor(input.cursor);
  const term = input.search?.trim().slice(0, 80) ?? "";
  // PostgreSQL LIKE treats these characters as wildcards unless escaped.
  const pattern = term ? `%${term.replace(/[\\%_]/g, (char) => `\\${char}`)}%` : null;

  const rows = await db
    .select({
      id: products.id,
      slug: products.slug,
      nameAr: productContentRead.nameAr,
      nameEn: productContentRead.nameEn,
      nameLocale: productContentRead.nameLocale,
      status: products.status,
      revision: products.revision,
      categoryNameAr: categories.nameAr,
      categoryNameEn: categories.nameEn,
      categoryEnabled: categories.enabled,
      saleEnabled: products.saleEnabled,
      priceMinor: productSkus.priceMinor,
      onHand: inventory.onHand,
      imageMediaId: mediaAssets.id,
      updatedAt: products.updatedAt,
    })
    .from(products)
    .innerJoin(
      categories,
      and(eq(categories.id, products.categoryId), eq(categories.storeId, products.storeId)),
    )
    .innerJoin(
      productSkus,
      and(eq(productSkus.productId, products.id), eq(productSkus.storeId, products.storeId)),
    )
    .innerJoin(
      inventory,
      and(eq(inventory.skuId, productSkus.id), eq(inventory.storeId, products.storeId)),
    )
    .leftJoin(
      mediaAssets,
      and(
        eq(mediaAssets.productId, products.id),
        eq(mediaAssets.storeId, products.storeId),
        eq(mediaAssets.kind, "product_image"),
        eq(mediaAssets.productPosition, 0),
      ),
    )
    .where(
      and(
        eq(products.storeId, storeId),
        input.digitalOnly ? eq(products.automaticDelivery, true) : undefined,
        input.status ? eq(products.status, input.status) : undefined,
        pattern ? or(ilike(productContentRead.nameAr, pattern), ilike(productContentRead.nameEn, pattern), ilike(products.slug, pattern)) : undefined,
        cursor
          ? or(
              lt(products.updatedAt, cursor.createdAt),
              and(eq(products.updatedAt, cursor.createdAt), lt(products.id, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(products.updatedAt), desc(products.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  const nextCursor =
    hasMore && last
      ? encodeCatalogCursor({ createdAt: last.updatedAt, id: last.id } satisfies CatalogCursor)
      : null;
  return { items, nextCursor };
}
