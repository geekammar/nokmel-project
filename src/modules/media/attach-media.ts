import { and, eq } from "drizzle-orm";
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

export async function replaceProductMedia(
  tx: Executor,
  input: {
    storeId: string;
    productId: string;
    mediaId: string | null;
    publish: boolean;
    now: Date;
  },
): Promise<void> {
  await tx
    .update(mediaAssets)
    .set({ productId: null, visibility: "private", publishedAt: null })
    .where(
      and(
        eq(mediaAssets.storeId, input.storeId),
        eq(mediaAssets.productId, input.productId),
        eq(mediaAssets.kind, "product_image"),
      ),
    );

  if (input.mediaId === null) return;
  const mediaId = assertMediaId(input.mediaId, "imageMediaId");
  const [media] = await tx
    .select({
      id: mediaAssets.id,
      kind: mediaAssets.kind,
      productId: mediaAssets.productId,
      storeId: mediaAssets.storeId,
    })
    .from(mediaAssets)
    .where(and(eq(mediaAssets.id, mediaId), eq(mediaAssets.storeId, input.storeId)))
    .for("update")
    .limit(1);
  if (!media || media.kind !== "product_image" || (media.productId && media.productId !== input.productId)) {
    throw new AppError("invalid_input", 400, { field: "imageMediaId" });
  }
  await tx
    .update(mediaAssets)
    .set({
      productId: input.productId,
      visibility: input.publish ? "public" : "private",
      publishedAt: input.publish ? input.now : null,
    })
    .where(and(eq(mediaAssets.id, mediaId), eq(mediaAssets.storeId, input.storeId)));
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
