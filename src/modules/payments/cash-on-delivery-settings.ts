import { and, eq, ne, sql } from "drizzle-orm";
import { stores } from "@/db/schema";
import type { Database } from "@/db/types";
import { AppError, assertUuid, requireMerchantWorkspaceAccess, type Principal } from "../identity";
import { assertPaymentSettingsRevision } from "./validation";

export async function updateCashOnDeliverySettings(
  db: Database,
  actor: Principal | null,
  input: { storeId: unknown; enabled: unknown; expectedRevision: unknown },
): Promise<{ enabled: boolean; revision: number }> {
  const storeId = assertUuid(input.storeId, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  if (typeof input.enabled !== "boolean") throw new AppError("invalid_input", 400, { field: "enabled" });
  const expectedRevision = assertPaymentSettingsRevision(input.expectedRevision);
  const [settings] = await db.update(stores).set({
    cashOnDeliveryEnabled: input.enabled,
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
  return settings;
}
