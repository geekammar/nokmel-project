import { eq, sql } from "drizzle-orm";
import { stores } from "@/db/schema";
import type { Database } from "@/db/types";
import { AppError, assertUuid, requireMerchantWorkspaceAccess, type Principal } from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { assertShippingFeeMinor } from "./validation";

/**
 * Merchant-configured coverage for "Other / my area is not listed" delivery.
 *
 * `null` means no configured coverage: selecting Other can never produce a
 * payable quote and the buyer is offered a shipping inquiry instead. `0` is an
 * explicit free-shipping grant and any positive value is the authoritative fee.
 */
export async function setOtherAreaShippingFee(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    feeMinor: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<{ feeMinor: number | null; replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const feeMinor = input.feeMinor === null ? null : assertShippingFeeMinor(input.feeMinor);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `store.otherAreaShipping:${access.storeId}`;
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      const [row] = await tx.select({ feeMinor: stores.otherAreaShippingFeeMinor })
        .from(stores).where(eq(stores.id, access.storeId)).limit(1);
      if (!row) throw new AppError("conflict", 409);
      return { feeMinor: row.feeMinor, replayed: true };
    }
    const [updated] = await tx.update(stores).set({
      otherAreaShippingFeeMinor: feeMinor,
      settingsRevision: sql`${stores.settingsRevision} + 1`,
      updatedAt: now,
    }).where(eq(stores.id, access.storeId)).returning({ feeMinor: stores.otherAreaShippingFeeMinor });
    if (!updated) throw new AppError("not_found", 404);
    await recordOperation(tx, actor!.userId, operation, operationKey, { feeMinor, storeId: access.storeId }, now);
    return { feeMinor: updated.feeMinor, replayed: false };
  });
}
