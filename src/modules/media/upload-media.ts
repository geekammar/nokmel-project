import { and, eq } from "drizzle-orm";
import { AppError, assertUuid, requireMerchantWorkspaceAccess, type Principal } from "../identity";
import type { Database } from "@/db/types";
import { mediaAssets } from "@/db/schema";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { databaseObjectStore } from "./database-object-store";
import { assertProductImageDimensions } from "./product-image-dimensions";
import {
  assertMediaKind,
  assertMediaUpload,
  mediaUploadsEnabled,
} from "./validation";

export type UploadedMedia = {
  id: string;
  storeId: string;
  kind: "store_cover" | "product_image";
  visibility: "private" | "public";
  contentType: string;
  byteSize: number;
  replayed: boolean;
};

export async function uploadMedia(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    kind: unknown;
    contentType: unknown;
    filename: unknown;
    dataBase64: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<UploadedMedia> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  if (!mediaUploadsEnabled()) throw new AppError("upload_disabled", 503);
  const kind = assertMediaKind(input.kind);
  const file = assertMediaUpload(input);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `media.upload:${access.storeId}`;
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      const mediaId = typeof existing.mediaId === "string" ? existing.mediaId : "";
      const [row] = await tx
        .select({
          id: mediaAssets.id,
          storeId: mediaAssets.storeId,
          kind: mediaAssets.kind,
          visibility: mediaAssets.visibility,
          contentType: mediaAssets.contentType,
          byteSize: mediaAssets.byteSize,
        })
        .from(mediaAssets)
        .where(
          and(
            eq(mediaAssets.id, mediaId),
            eq(mediaAssets.storeId, access.storeId),
          ),
        )
        .limit(1);
      if (!row) throw new AppError("conflict", 409);
      return { ...row, replayed: true };
    }

    // Apply dimension limits to new product assets while allowing legacy uploads to replay.
    if (kind === "product_image") assertProductImageDimensions(file.bytes, file.contentType);
    const [created] = await tx
      .insert(mediaAssets)
      .values({
        storeId: access.storeId,
        ownerUserId: actor!.userId,
        kind,
        visibility: "private",
        contentType: file.contentType,
        byteSize: file.bytes.length,
        originalName: file.originalName,
        createdAt: now,
      })
      .returning({
        id: mediaAssets.id,
        storeId: mediaAssets.storeId,
        kind: mediaAssets.kind,
        visibility: mediaAssets.visibility,
        contentType: mediaAssets.contentType,
        byteSize: mediaAssets.byteSize,
      });

    await databaseObjectStore.put(tx, {
      mediaId: created.id,
      storeId: access.storeId,
      bytes: file.bytes,
    });

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      { mediaId: created.id, kind, storeId: access.storeId },
      now,
    );

    return { ...created, replayed: false };
  });
}
