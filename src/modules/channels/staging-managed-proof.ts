import { and, eq, isNull } from "drizzle-orm";
import { managedBotAttempts } from "@/db/schema";
import type { Executor } from "@/db/types";
import { hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { managedBotConfig, type ManagedBotPurpose } from "./managed-bot-config";
import { activeManagedOwner } from "./managed-bot-binding";

/** Only an authenticated, non-revoked manager challenge binding can admit a Stage child. */
export async function stagingChildProof(db: Executor, purpose: ManagedBotPurpose, botId: string, storeId?: string) {
  const scope = stagingManagedEnrollment();
  if (!scope || (storeId !== undefined && storeId !== scope.storeId)) return false;
  let manager;
  try { manager = managedBotConfig(purpose); } catch { return false; }
  const [attempt] = await db.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(and(
    eq(managedBotAttempts.storeId, scope.storeId), eq(managedBotAttempts.ownerId, scope.ownerId),
    eq(managedBotAttempts.purpose, purpose), eq(managedBotAttempts.managerBotId, manager.botId),
    eq(managedBotAttempts.childBotId, botId), eq(managedBotAttempts.telegramUserId, scope.ownerTelegramId),
    isNull(managedBotAttempts.revokedAt),
  )).limit(1);
  return !!attempt && await activeManagedOwner(db, scope.storeId, scope.ownerId);
}

export async function permitsStagingChildIngress(db: Executor, input: {
  purpose: ManagedBotPurpose; botId: string | null; rowId: string; storeId: string;
  webhookUrl: string; linking: boolean; userId: string;
}) {
  if (!hasStageManagedPolicy()) return true;
  const scope = stagingManagedEnrollment();
  if (!scope || !input.botId || input.storeId !== scope.storeId ||
      (input.userId !== scope.ownerTelegramId &&
       (input.purpose !== "storefront" || input.linking || input.userId !== scope.buyerTelegramId))) return false;
  const prefix = input.purpose === "merchant" ? "/api/channels/notification/telegram/" : "/api/channels/telegram/";
  if (input.webhookUrl !== scope.origin + prefix + input.rowId + "/webhook") return false;
  return stagingChildProof(db, input.purpose, input.botId, input.storeId);
}
