import { isManagerIdentity } from "./manager-identities";
import { and, eq, isNull } from "drizzle-orm";
import { managedBotAttempts } from "@/db/schema";
import type { Executor } from "@/db/types";
import { hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { managedBotConfig, type ManagedBotPurpose } from "./managed-bot-config";
import { activeEnrolledManagedOwner } from "./managed-bot-binding";

/** Only an authenticated, non-revoked manager challenge binding can admit a Stage child. */
export async function stagingChildProof(db: Executor, purpose: ManagedBotPurpose, botId: string, storeId?: string) {
  if (isManagerIdentity(botId)) return false;
  const scope = stagingManagedEnrollment();
  if (!scope) return false;
  let manager;
  try { manager = managedBotConfig(purpose); } catch { return false; }
  // The exact verified attempt is the sole authority for the admitted store and
  // owner. Never re-resolve the binding through a second lookup that could
  // match an unrelated non-revoked attempt sharing the child bot ID, and treat
  // zero or multiple candidate attempts as ambiguous state that fails closed.
  const attempts = await db.select({
    storeId: managedBotAttempts.storeId,
    ownerId: managedBotAttempts.ownerId,
  }).from(managedBotAttempts).where(and(
    ...(storeId ? [eq(managedBotAttempts.storeId, storeId)] : []),
    eq(managedBotAttempts.purpose, purpose), eq(managedBotAttempts.managerBotId, manager.botId),
    eq(managedBotAttempts.childBotId, botId), eq(managedBotAttempts.telegramUserId, scope.ownerTelegramId),
    isNull(managedBotAttempts.revokedAt),
  )).limit(2);
  if (attempts.length !== 1) return false;
  return await activeEnrolledManagedOwner(db, attempts[0].storeId, attempts[0].ownerId);
}

export async function permitsStagingChildIngress(db: Executor, input: {
  purpose: ManagedBotPurpose; botId: string | null; botUsername: string | null; rowId: string; storeId: string;
  webhookUrl: string; linking: boolean; userId: string;
}) {
  if (isManagerIdentity(input.botId, input.botUsername)) return false;
  if (!hasStageManagedPolicy()) return true;
  const scope = stagingManagedEnrollment();
  if (!scope || !input.botId ||
      (input.userId !== scope.ownerTelegramId &&
       (input.purpose !== "storefront" || input.linking || input.userId !== scope.buyerTelegramId))) return false;
  const prefix = input.purpose === "merchant" ? "/api/channels/notification/telegram/" : "/api/channels/telegram/";
  if (input.webhookUrl !== scope.origin + prefix + input.rowId + "/webhook") return false;
  return stagingChildProof(db, input.purpose, input.botId, input.storeId);
}
