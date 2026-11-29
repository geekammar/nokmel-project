import { eq } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { mediaBlobs } from "@/db/schema";
import type { MediaObjectStore, StoredMediaObject } from "./storage-contract";

export const databaseObjectStore: MediaObjectStore = {
  async put(executor: Executor, object: StoredMediaObject): Promise<void> {
    await executor.insert(mediaBlobs).values({
      mediaId: object.mediaId,
      storeId: object.storeId,
      bytes: object.bytes,
    });
  },

  async get(db: Database, mediaId: string): Promise<Buffer | null> {
    const [row] = await db
      .select({ bytes: mediaBlobs.bytes })
      .from(mediaBlobs)
      .where(eq(mediaBlobs.mediaId, mediaId))
      .limit(1);
    return row ? Buffer.from(row.bytes) : null;
  },
};
