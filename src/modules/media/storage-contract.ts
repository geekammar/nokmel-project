import type { Database, Executor } from "@/db/types";

export type StoredMediaObject = {
  mediaId: string;
  storeId: string;
  bytes: Buffer;
};

export type MediaObjectStore = {
  put(executor: Executor, object: StoredMediaObject): Promise<void>;
  get(db: Database, mediaId: string): Promise<Buffer | null>;
};
