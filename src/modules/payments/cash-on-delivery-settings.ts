import { and, eq, ne, sql } from "drizzle-orm";
import { stores } from "@/db/schema";
import type { Database } from "@/db/types";
import { AppError, assertUuid, requireMerchantWorkspaceAccess, type Principal } from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { assertPaymentOperationKey, assertPaymentSettingsRevision } from "./validation";

export async function updateCashOnDeliverySettings(
  db: Database,
  actor: Principal | null,
  input: { storeId: unknown; enabled: unknown; expectedRevision: unknown; operationKey?: unknown },
): Promise<{ enabled: boolean; revision: number }> {
  const storeId = assertUuid(input.storeId, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  if (typeof input.enabled !== "boolean") throw new AppError("invalid_input", 400, { field: "enabled" });
  const expectedRevision = assertPaymentSettingsRevision(input.expectedRevision);
  const enabled = input.enabled;
  const operationKey = input.operationKey === undefined ? null : assertPaymentOperationKey(input.operationKey);
  const operation = `payments.cod:${storeId}`;
  return db.transaction(async (tx) => {
    if (operationKey !== null) {
      await lockOperation(tx, actor!.userId, operation, operationKey);
      const receipt = await findOperation(tx, actor!.userId, operation, operationKey);
      if (receipt) {
        const [live] = await tx.select({ enabled: stores.cashOnDeliveryEnabled, revision: stores.settingsRevision })
          .from(stores).where(and(eq(stores.id, storeId), ne(stores.status, "suspended"))).for("share").limit(1);
        if (receipt.storeId !== storeId || receipt.revision !== expectedRevision + 1 ||
            live?.revision !== receipt.revision || live?.enabled !== enabled) throw new AppError("conflict", 409);
        return live;
      }
    }
    const [settings] = await tx.update(stores).set({
      cashOnDeliveryEnabled: enabled,
      settingsRevision: sql`${stores.settingsRevision} + 1`,
      updatedAt: new Date(),
    }).where(and(
      eq(stores.id, storeId),
      eq(stores.settingsRevision, expectedRevision),
      ne(stores.status, "suspended"),
    )).returning({
      enabled: stores.cashOnDeliveryEnabled,
      revision: stores.settingsRevision,
    });
    if (!settings) throw new AppError("stale_revision", 409);
    if (operationKey !== null) {
      await recordOperation(tx, actor!.userId, operation, operationKey, { storeId, revision: settings.revision });
    }
    return settings;
  });
}
