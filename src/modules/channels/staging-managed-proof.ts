import { and, eq, isNull } from "drizzle-orm";
import { managedBotAttempts } from "@/db/schema";
import type { Executor } from "@/db/types";
import { hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { managedBotConfig, type ManagedBotPurpose } from "./managed-bot-config";
import { activeEnrolledManagedOwner } from "./managed-bot-binding";

/** Only an authenticated, non-revoked manager challenge binding can admit a Stage child. */
export async function stagingChildProof(db: Executor, purpose: ManagedBotPurpose, botId: string, storeId?: string) {
  const scope = stagingManagedEnrollment();
  if (!scope) return false;
  let manager;
  try { manager = managedBotConfig(purpose); } catch { return false; }
  const [attempt] = await db.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(and(
    ...(storeId ? [eq(managedBotAttempts.storeId, storeId)] : []),
    eq(managedBotAttempts.purpose, purpose), eq(managedBotAttempts.managerBotId, manager.botId),
    eq(managedBotAttempts.childBotId, botId), eq(managedBotAttempts.telegramUserId, scope.ownerTelegramId),
    isNull(managedBotAttempts.revokedAt),
  )).limit(1);
  if (!attempt) return false;
  const [binding] = await db.select({ storeId: managedBotAttempts.storeId, ownerId: managedBotAttempts.ownerId }).from(managedBotAttempts)
    .where(and(eq(managedBotAttempts.purpose, purpose), eq(managedBotAttempts.childBotId, botId), isNull(managedBotAttempts.revokedAt))).limit(1);
  return !!binding && await activeEnrolledManagedOwner(db, binding.storeId, binding.ownerId);
}

export async function permitsStagingChildIngress(db: Executor, input: {
  purpose: ManagedBotPurpose; botId: string | null; rowId: string; storeId: string;
  webhookUrl: string; linking: boolean; userId: string;
}) {
  if (!hasStageManagedPolicy()) return true;
  const scope = stagingManagedEnrollment();
  if (!scope || !input.botId ||
      (input.userId !== scope.ownerTelegramId &&
       (input.purpose !== "storefront" || input.linking || input.userId !== scope.buyerTelegramId))) return false;
  const prefix = input.purpose === "merchant" ? "/api/channels/notification/telegram/" : "/api/channels/telegram/";
  if (input.webhookUrl !== scope.origin + prefix + input.rowId + "/webhook") return false;
  return stagingChildProof(db, input.purpose, input.botId, input.storeId);
}
