import { isDiscoveryProductionEnabled, isDiscoveryProductionService } from "@/shared/staging-discovery";
import { isManagerIdentity } from "./manager-identities";
import { and, eq, isNull } from "drizzle-orm";
import { managedBotAttempts } from "@/db/schema";
import type { Executor } from "@/db/types";
import { hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { managedBotConfig, type ManagedBotPurpose } from "./managed-bot-config";
import { activeEnrolledManagedOwner, managedTelegramIdentityMatches } from "./managed-bot-binding";

/** Production uses the same persisted binding, but never Stage identities or pins. */
export function managedChildScope() {
  const stage = stagingManagedEnrollment();
  if (stage) return stage;
  if (!isDiscoveryProductionEnabled()) return null;
  try {
    return { mode: "discovery" as const, origin: managedBotConfig("storefront").origin };
  } catch { return null; }
}

/** Only an authenticated, non-revoked manager challenge binding can admit a managed child. */
export async function stagingChildBinding(db: Executor, purpose: ManagedBotPurpose, botId: string, storeId?: string) {
  if (isManagerIdentity(botId)) return null;
  const scope = managedChildScope();
  if (!scope) return null;
  let manager;
  try { manager = managedBotConfig(purpose); } catch { return null; }
  // The exact verified attempt is the sole authority for the admitted store and
  // owner. Never re-resolve the binding through a second lookup that could
  // match an unrelated non-revoked attempt sharing the child bot ID, and treat
  // zero or multiple candidate attempts as ambiguous state that fails closed.
  const attempts = await db.select({
    storeId: managedBotAttempts.storeId,
    ownerId: managedBotAttempts.ownerId,
    telegramUserId: managedBotAttempts.telegramUserId,
  }).from(managedBotAttempts).where(and(
    ...(storeId ? [eq(managedBotAttempts.storeId, storeId)] : []),
    eq(managedBotAttempts.purpose, purpose), eq(managedBotAttempts.managerBotId, manager.botId),
    eq(managedBotAttempts.childBotId, botId),
    ...(scope.mode === "discovery" ? [] : [eq(managedBotAttempts.telegramUserId, scope.ownerTelegramId)]),
    isNull(managedBotAttempts.revokedAt),
  )).limit(2);
  const attempt = attempts[0];
  if (attempts.length !== 1 || !attempt?.telegramUserId ||
      !await activeEnrolledManagedOwner(db, attempt.storeId, attempt.ownerId)) return null;
  if (scope.mode === "discovery" &&
      !await managedTelegramIdentityMatches(db, attempt.storeId, attempt.ownerId, attempt.telegramUserId)) return null;
  return { ...attempt, telegramUserId: attempt.telegramUserId };
}

export async function stagingChildProof(db: Executor, purpose: ManagedBotPurpose, botId: string, storeId?: string) {
  return !!await stagingChildBinding(db, purpose, botId, storeId);
}

export async function permitsStagingChildIngress(db: Executor, input: {
  purpose: ManagedBotPurpose; botId: string | null; botUsername: string | null; rowId: string; storeId: string;
  webhookUrl: string; linking: boolean; userId: string;
}) {
  if (isManagerIdentity(input.botId, input.botUsername)) return false;
  if (!hasStageManagedPolicy() && !isDiscoveryProductionService()) return true;
  const scope = managedChildScope();
  if (!scope || !input.botId) return false;
  if (scope.mode !== "discovery" && input.userId !== scope.ownerTelegramId &&
      (input.purpose !== "storefront" || input.linking || input.userId !== scope.buyerTelegramId)) return false;
  const prefix = input.purpose === "merchant" ? "/api/channels/notification/telegram/" : "/api/channels/telegram/";
  if (input.webhookUrl !== scope.origin + prefix + input.rowId + "/webhook") return false;
  const binding = await stagingChildBinding(db, input.purpose, input.botId, input.storeId);
  if (!binding) return false;
  if (scope.mode !== "discovery") return true;
  // Only the storefront's already-authenticated private buyers become public.
  // Owner linking and all assistant conversations stay private to the proven actor.
  return /^[1-9]\d{0,19}$/.test(input.userId) &&
    (input.userId === binding.telegramUserId || (input.purpose === "storefront" && !input.linking));
}
