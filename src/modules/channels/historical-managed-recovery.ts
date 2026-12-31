import { and, desc, eq, gt, isNotNull, isNull, ne, or } from "drizzle-orm";
import { channelConnections, channelLinkAttempts, managedBotAttempts, notificationBots, providerBotClaims, stores, type ManagedBotAttempt } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { activeEnrolledManagedOwner, managedTelegramIdentityMatches } from "./managed-bot-binding";
import { isManagerIdentity } from "./manager-identities";
import { LINK_ATTEMPT_TTL_MS } from "./validation";
import { isDiscoveryProductionEnabled } from "@/shared/staging-discovery";

// This is a pending recovery proof marker, not a manager Start delivery marker.
// Keep the previous revoked attempt and its globally unique child identity intact
// until a new manager-authenticated update proves that exact child and owner.
export const HISTORICAL_RECOVERY_PREFIX = "historical-recovery:";
const markerPattern = /^historical-recovery:([0-9a-f-]{36}):([a-z][a-z0-9_]{1,28}bot):((?:sent:|ambiguous:)?[0-9]+)$/;
export function parseHistoricalRecovery(raw: string | null) {
  const match = raw && markerPattern.exec(raw);
  return match ? { attemptId: match[1], username: match[2], startProof: match[3] } : null;
}
export function historicalRecoveryMarker(old: ManagedBotAttempt, current: ManagedBotAttempt) {
  const proof = current.managerStartUpdateId;
  if (!proof || !/^(?:sent:|ambiguous:)?[0-9]+$/.test(proof)) return null;
  return HISTORICAL_RECOVERY_PREFIX + old.id + ":" + old.suggestedUsername + ":" + proof;
}

export function isSameHistoricalOwner(old: ManagedBotAttempt, current: ManagedBotAttempt) {
  return old.id !== current.id && old.storeId === current.storeId && old.ownerId === current.ownerId &&
    old.purpose === "storefront" && current.purpose === "storefront" && old.managerBotId === current.managerBotId &&
    !!old.revokedAt && !!old.childBotId && !old.provisionedAt && !current.childBotId && !current.provisionedAt &&
    !!old.telegramUserId && old.telegramUserId === current.telegramUserId && !!old.managerStartUpdateId &&
    old.createdAt < current.createdAt && !isManagerIdentity(old.childBotId, old.suggestedUsername);
}

// Caller holds the store and attempt locks. Reject prior confirmed/claimed
// identities, including those owned by other stores or by the merchant bot lane.
export async function historicalRecoveryTargetSafe(tx: Transaction, old: ManagedBotAttempt, now: Date) {
  if (!old.childBotId) return false;
  const [target] = await tx.select({
    id: channelConnections.id, status: channelConnections.status, botId: channelConnections.providerBotId,
    verified: channelConnections.providerVerifiedAt, activated: channelConnections.activatedAt,
  }).from(channelConnections).where(and(eq(channelConnections.storeId, old.storeId), eq(channelConnections.provider, "telegram"))).for("update").limit(1);
  if (!target || target.status !== "linking" || target.botId || target.verified || target.activated) return false;
  const [claim] = await tx.select({ id: providerBotClaims.providerBotId }).from(providerBotClaims).where(and(
    eq(providerBotClaims.provider, "telegram"), or(eq(providerBotClaims.providerBotId, old.childBotId),
      eq(providerBotClaims.targetRowId, target.id), and(eq(providerBotClaims.storeId, old.storeId), eq(providerBotClaims.role, "storefront"))),
  )).limit(1);
  const [storefront] = await tx.select({ id: channelConnections.id }).from(channelConnections).where(and(eq(channelConnections.provider, "telegram"), eq(channelConnections.providerBotId, old.childBotId))).limit(1);
  const [merchant] = await tx.select({ id: notificationBots.id }).from(notificationBots).where(and(eq(notificationBots.provider, "telegram"), eq(notificationBots.providerBotId, old.childBotId))).limit(1);
  const [link] = await tx.select({ id: channelLinkAttempts.id }).from(channelLinkAttempts).where(or(
    and(eq(channelLinkAttempts.storeId, old.storeId), gt(channelLinkAttempts.expiresAt, now),
      or(eq(channelLinkAttempts.state, "awaiting_telegram"), eq(channelLinkAttempts.state, "candidate_recorded"))),
    and(eq(channelLinkAttempts.managedProvisioningId, old.id),
      or(ne(channelLinkAttempts.state, "superseded"), isNotNull(channelLinkAttempts.confirmedAt), isNotNull(channelLinkAttempts.candidateTelegramUserId))),
  )).limit(1);
  return !claim && !storefront && !merchant && !link;
}

export async function completeHistoricalRecovery(db: Database, input: {
  managerBotId: string; userId: string; botId: string; username: string; updateId: string; now: Date;
}) {
  if (!isDiscoveryProductionEnabled() || isManagerIdentity(input.botId, input.username)) return false;
  const [candidate] = await db.select({ id: managedBotAttempts.id, storeId: managedBotAttempts.storeId }).from(managedBotAttempts).where(and(
    eq(managedBotAttempts.childBotId, input.botId), eq(managedBotAttempts.suggestedUsername, input.username),
    eq(managedBotAttempts.purpose, "storefront"), eq(managedBotAttempts.managerBotId, input.managerBotId),
    eq(managedBotAttempts.telegramUserId, input.userId), isNotNull(managedBotAttempts.revokedAt),
  )).limit(1);
  if (!candidate) return false;
  return db.transaction(async (tx) => {
    const [store] = await tx.select({ status: stores.status }).from(stores).where(eq(stores.id, candidate.storeId)).for("update").limit(1);
    if (!store || store.status === "suspended") return false;
    const [current] = await tx.select().from(managedBotAttempts).where(and(
      eq(managedBotAttempts.storeId, candidate.storeId), eq(managedBotAttempts.purpose, "storefront"),
      eq(managedBotAttempts.managerBotId, input.managerBotId), isNull(managedBotAttempts.revokedAt),
    )).orderBy(desc(managedBotAttempts.createdAt)).for("update").limit(1);
    const marker = parseHistoricalRecovery(current?.managerStartUpdateId ?? null);
    if (!current || !marker || marker.attemptId !== candidate.id || marker.username !== input.username) return false;
    // A stale or invalid update cannot revive a revoked attempt or fall
    // through to a different pending creation.
    const proofId = Number(marker.startProof.replace(/^(sent:|ambiguous:)/, ""));
    const updateId = Number(input.updateId);
    if (!Number.isSafeInteger(proofId) || !Number.isSafeInteger(updateId) || updateId <= proofId || current.expiresAt <= input.now ||
        current.challengeCiphertext !== null || current.telegramUserId !== input.userId) return true;
    const [old] = await tx.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, candidate.id)).for("update").limit(1);
    if (!old || old.childBotId !== input.botId || old.suggestedUsername !== input.username ||
        !isSameHistoricalOwner(old, current) || !(await activeEnrolledManagedOwner(tx, current.storeId, current.ownerId)) ||
        !(await managedTelegramIdentityMatches(tx, current.storeId, current.ownerId, input.userId)) ||
        !(await historicalRecoveryTargetSafe(tx, old, input.now))) return true;
    // Preserve the original reservation/child ID; only the new signed manager
    // event can restore the canonical unconfirmed attempt.
    await tx.update(managedBotAttempts).set({ revokedAt: input.now, challengeCiphertext: null, managerStartUpdateId: marker.startProof }).where(eq(managedBotAttempts.id, current.id));
    await tx.update(managedBotAttempts).set({
      revokedAt: null, challengeCiphertext: null, managerStartUpdateId: marker.startProof,
      expiresAt: new Date(input.now.getTime() + LINK_ATTEMPT_TTL_MS),
    }).where(eq(managedBotAttempts.id, old.id));
    return true;
  });
}
