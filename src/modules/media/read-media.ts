import { eq } from "drizzle-orm";
import { AppError, assertUuid, requireMerchantWorkspaceAccess, type Principal } from "../identity";
import type { Database } from "@/db/types";
import { mediaAssets, stores } from "@/db/schema";
import { databaseObjectStore } from "./database-object-store";

export type ReadableMedia = {
  id: string;
  storeId: string;
  visibility: "private" | "public";
  contentType: string;
  byteSize: number;
  bytes: Buffer;
};

export async function readMediaForViewer(
  db: Database,
  actor: Principal | null,
  mediaIdValue: unknown,
): Promise<ReadableMedia> {
  const mediaId = assertUuid(mediaIdValue, "mediaId");
  const [asset] = await db
    .select({
      id: mediaAssets.id,
      storeId: mediaAssets.storeId,
      visibility: mediaAssets.visibility,
      contentType: mediaAssets.contentType,
      byteSize: mediaAssets.byteSize,
      storeStatus: stores.status,
    })
    .from(mediaAssets)
    .innerJoin(stores, eq(stores.id, mediaAssets.storeId))
    .where(eq(mediaAssets.id, mediaId))
    .limit(1);
  if (!asset) throw new AppError("not_found", 404);

  const { storeStatus, ...media } = asset;
  if (media.visibility !== "public" || storeStatus !== "active") {
    await requireMerchantWorkspaceAccess(db, actor, asset.storeId, "read");
  }

  const bytes = await databaseObjectStore.get(db, asset.id);
  if (!bytes) throw new AppError("not_found", 404);
  return { ...media, bytes };
}
