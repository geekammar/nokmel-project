import { and, asc, eq, inArray } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { mediaAssets } from "@/db/schema";

export type MediaSummary = {
  id: string;
  storeId: string;
  productId: string | null;
  visibility: "private" | "public";
  contentType: string;
  byteSize: number;
};

export async function getProductMediaForMerchant(
  db: Executor,
  storeId: string,
  productId: string,
  publicOnly = false,
): Promise<MediaSummary[]> {
  return db
    .select({
      id: mediaAssets.id,
      storeId: mediaAssets.storeId,
      productId: mediaAssets.productId,
      visibility: mediaAssets.visibility,
      contentType: mediaAssets.contentType,
      byteSize: mediaAssets.byteSize,
    })
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.storeId, storeId),
        eq(mediaAssets.productId, productId),
        publicOnly ? eq(mediaAssets.visibility, "public") : undefined,
        eq(mediaAssets.kind, "product_image"),
      ),
    )
    .orderBy(asc(mediaAssets.productPosition));
}

export async function getPublicProductMediaMap(
  db: Executor,
  storeId: string,
  productIds: string[],
): Promise<Map<string, MediaSummary>> {
  if (productIds.length === 0) return new Map();
  const rows = await db
    .select({
      id: mediaAssets.id,
      storeId: mediaAssets.storeId,
      productId: mediaAssets.productId,
      visibility: mediaAssets.visibility,
      contentType: mediaAssets.contentType,
      byteSize: mediaAssets.byteSize,
    })
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.storeId, storeId),
        eq(mediaAssets.visibility, "public"),
        eq(mediaAssets.kind, "product_image"),
        inArray(mediaAssets.productId, productIds),
        eq(mediaAssets.productPosition, 0),
      ),
    );
  return new Map(
    rows
      .filter((row): row is MediaSummary & { productId: string } => Boolean(row.productId))
      .map((row) => [row.productId, row]),
  );
}
