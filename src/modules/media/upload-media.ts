import { and, count, eq, sum } from "drizzle-orm";
import { AppError, assertUuid, requireMerchantWorkspaceAccess, type Principal } from "../identity";
import type { Database } from "@/db/types";
import { mediaAssets } from "@/db/schema";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { databaseObjectStore } from "./database-object-store";
import { assertProductImageDimensions } from "./product-image-dimensions";
import {
  assertMediaKind,
  assertMediaUpload,
  mediaUploadPolicy,
} from "./validation";

// Only protected Staging uses this small synthetic checkout/photo budget.
const STAGING_MEDIA_ASSET_LIMIT = 32;
const STAGING_MEDIA_BYTE_LIMIT = 10_000_000;
// Deliberately small pilot budget; counts orphaned assets too.
const PILOT_STORE_ASSET_LIMIT = 200;
const PILOT_STORE_BYTE_LIMIT = 50_000_000;
const PILOT_TOTAL_ASSET_LIMIT = 600;
const PILOT_TOTAL_BYTE_LIMIT = 150_000_000;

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
  const policy = mediaUploadPolicy(access.storeId);
  if (!policy) throw new AppError("upload_disabled", 503);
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

    if (policy === "protected-staging") {
      // Different users/operation keys share one synthetic store budget. The
      // store-scoped transaction lock serializes the quota read and insert;
      // receipts above replay even after the store reaches its cap.
      await lockOperation(tx, access.storeId, "media.staging-quota", access.storeId);
      const [usage] = await tx.select({ items: count(), bytes: sum(mediaAssets.byteSize) })
        .from(mediaAssets).where(eq(mediaAssets.storeId, access.storeId));
      if (usage.items >= STAGING_MEDIA_ASSET_LIMIT || Number(usage.bytes ?? 0) + file.bytes.length > STAGING_MEDIA_BYTE_LIMIT) {
        throw new AppError("media_quota_reached", 409);
      }
    }

    if (policy === "production-pilot") {
      // One database-wide transaction lock covers all pilot stores, including
      // newly invited stores. No extra tables or external coordination required.
      await lockOperation(tx, "production-pilot", "media.pilot-quota", "global");
      const [storeUsage] = await tx.select({ items: count(), bytes: sum(mediaAssets.byteSize) })
        .from(mediaAssets).where(eq(mediaAssets.storeId, access.storeId));
      const [totalUsage] = await tx.select({ items: count(), bytes: sum(mediaAssets.byteSize) })
        .from(mediaAssets);
      if (
        storeUsage.items >= PILOT_STORE_ASSET_LIMIT ||
        Number(storeUsage.bytes ?? 0) + file.bytes.length > PILOT_STORE_BYTE_LIMIT ||
        totalUsage.items >= PILOT_TOTAL_ASSET_LIMIT ||
        Number(totalUsage.bytes ?? 0) + file.bytes.length > PILOT_TOTAL_BYTE_LIMIT
      ) throw new AppError("media_quota_reached", 409);
    }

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
