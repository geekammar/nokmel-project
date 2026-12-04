import { and, eq, isNull } from "drizzle-orm";
import { PRODUCT_IMAGE_LIMIT } from "@/shared/media";
import { AppError } from "../identity";
import type { Executor } from "@/db/types";
import { mediaAssets } from "@/db/schema";
import { assertMediaId } from "./validation";

export async function attachStoreCover(
  tx: Executor,
  input: { storeId: string; mediaId: string; now: Date },
): Promise<void> {
  const mediaId = assertMediaId(input.mediaId, "coverMediaId");
  const [media] = await tx
    .select({ id: mediaAssets.id, kind: mediaAssets.kind, storeId: mediaAssets.storeId })
    .from(mediaAssets)
    .where(and(eq(mediaAssets.id, mediaId), eq(mediaAssets.storeId, input.storeId)))
    .for("update")
    .limit(1);
  if (!media || media.kind !== "store_cover") {
    throw new AppError("invalid_input", 400, { field: "coverMediaId" });
  }
  await tx
    .update(mediaAssets)
    .set({ visibility: "public", publishedAt: input.now })
    .where(and(eq(mediaAssets.id, mediaId), eq(mediaAssets.storeId, input.storeId)));
}

export async function detachStoreCover(
  tx: Executor,
  input: { storeId: string; mediaId: string },
): Promise<void> {
  await tx
    .update(mediaAssets)
    .set({ visibility: "private", publishedAt: null })
    .where(
      and(
        eq(mediaAssets.id, input.mediaId),
        eq(mediaAssets.storeId, input.storeId),
        eq(mediaAssets.kind, "store_cover"),
      ),
    );
}

export function parseProductImageIds(list: unknown, legacy: unknown): string[] | undefined {
  if (list === undefined) {
    if (legacy === undefined) return undefined;
    return legacy === null || legacy === "" ? [] : [assertMediaId(legacy, "imageMediaId")];
  }
  if (!Array.isArray(list) || list.length > PRODUCT_IMAGE_LIMIT || new Set(list).size !== list.length) {
    throw new AppError("invalid_input", 400, { field: "imageMediaIds" });
  }
  return list.map((id) => assertMediaId(id, "imageMediaIds"));
}

export async function replaceProductMedia(
  tx: Executor,
  input: { storeId: string; productId: string; mediaIds: string[]; publish: boolean; now: Date },
): Promise<void> {
  await tx.update(mediaAssets)
    .set({ productId: null, productPosition: 0, visibility: "private", publishedAt: null })
    .where(and(eq(mediaAssets.storeId, input.storeId), eq(mediaAssets.productId, input.productId),
      eq(mediaAssets.kind, "product_image")));
  for (const [position, id] of input.mediaIds.entries()) {
    const [media] = await tx.update(mediaAssets).set({
      productId: input.productId,
      productPosition: position,
      visibility: input.publish ? "public" : "private",
      publishedAt: input.publish ? input.now : null,
    }).where(and(eq(mediaAssets.id, id), eq(mediaAssets.storeId, input.storeId),
      eq(mediaAssets.kind, "product_image"), isNull(mediaAssets.productId)))
      .returning({ id: mediaAssets.id });
    if (!media) throw new AppError("invalid_input", 400, { field: "imageMediaIds" });
  }
}

export async function publishProductMedia(
  tx: Executor,
  input: { storeId: string; productId: string; now: Date },
): Promise<void> {
  await tx
    .update(mediaAssets)
    .set({ visibility: "public", publishedAt: input.now })
    .where(
      and(
        eq(mediaAssets.storeId, input.storeId),
        eq(mediaAssets.productId, input.productId),
        eq(mediaAssets.kind, "product_image"),
      ),
    );
}

export async function archiveProductMedia(
  tx: Executor,
  input: { storeId: string; productId: string },
): Promise<void> {
  await tx
    .update(mediaAssets)
    .set({ visibility: "private", publishedAt: null })
    .where(
      and(
        eq(mediaAssets.storeId, input.storeId),
        eq(mediaAssets.productId, input.productId),
        eq(mediaAssets.kind, "product_image"),
      ),
    );
}
