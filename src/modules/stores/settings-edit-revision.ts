import { eq } from "drizzle-orm";
import { stores } from "@/db/schema";
import type { Database } from "@/db/types";
import { AppError, assertUuid, requireMerchantWorkspaceAccess, type Principal } from "../identity";

/** Private, read-only readiness check for an editable merchant settings scope. */
export async function getEditableSettingsRevision(db: Database, actor: Principal | null, value: unknown) {
  const storeId = assertUuid(value, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const [row] = await db.select({ id: stores.id, revision: stores.settingsRevision })
    .from(stores).where(eq(stores.id, access.storeId)).limit(1);
  if (!row) throw new AppError("not_found", 404);
  return { ...row, storeId: row.id };
}
