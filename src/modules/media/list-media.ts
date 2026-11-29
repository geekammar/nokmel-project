import { and, eq, inArray } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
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
): Promise<MediaSummary | null> {
  const [row] = await db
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
        eq(mediaAssets.kind, "product_image"),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function getPublicProductMediaMap(
  db: Database,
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
      ),
    );
  return new Map(
    rows
      .filter((row): row is MediaSummary & { productId: string } => Boolean(row.productId))
      .map((row) => [row.productId, row]),
  );
}
