import "server-only";

import type { Database, Transaction } from "@/db/types";
import { authenticateSession, databaseTime, requirePlatformAdmin } from "@/modules/identity";

/** Accept the signed-in request's session cookie value, never a caller-provided principal. */
export function founderRead<T>(
  db: Database,
  sessionToken: string | undefined,
  read: (tx: Transaction, now: Date) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const now = await databaseTime(tx);
    requirePlatformAdmin(await authenticateSession(tx, sessionToken, now));
    return read(tx, now);
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
