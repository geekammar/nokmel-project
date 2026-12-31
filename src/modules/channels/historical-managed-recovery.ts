import { and, desc, eq, gt, isNotNull, isNull, lt, ne, notLike, or } from "drizzle-orm";
import { channelConnections, channelLinkAttempts, managedBotAttempts, notificationBotAttempts, notificationBots, providerBotClaims, stores, type ManagedBotAttempt } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { activeEnrolledManagedOwner, managedTelegramIdentityMatches } from "./managed-bot-binding";
import { isManagerIdentity } from "./manager-identities";
import { LINK_ATTEMPT_TTL_MS } from "./validation";
import { isDiscoveryProductionEnabled } from "@/shared/staging-discovery";
import { stagingManagedEnrollment } from "@/shared/staging-managed";
import type { ManagedBotPurpose } from "./managed-bot-config";

export function historicalRecoveryEnabled() {
  return isDiscoveryProductionEnabled() || stagingManagedEnrollment()?.mode === "discovery";
}

// This is a pending recovery proof marker, not a manager Start delivery marker.
// Keep the previous revoked attempt and its globally unique child identity intact
// until a new manager-authenticated update proves that exact child and owner.
export const CANCELLED_MANAGED_PREFIX = "cancelled:";
export const HISTORICAL_RECOVERY_PREFIX = "historical-recovery:";
const markerPattern = /^historical-recovery:([0-9a-f-]{36}):([a-z][a-z0-9_]{1,28}bot):((?:sent:|ambiguous:)?[0-9]+)(:requested)?$/;
export function parseHistoricalRecovery(raw: string | null) {
  const match = raw && markerPattern.exec(raw);
  return match ? { attemptId: match[1], username: match[2], startProof: match[3], rotationRequested: Boolean(match[4]) } : null;
}
export function historicalRecoveryMarker(old: ManagedBotAttempt, current: ManagedBotAttempt) {
  const proof = current.managerStartUpdateId;
  if (!proof || !/^(?:sent:|ambiguous:)?[0-9]+$/.test(proof)) return null;
  return HISTORICAL_RECOVERY_PREFIX + old.id + ":" + old.suggestedUsername + ":" + proof;
}

export function isSameHistoricalOwner(old: ManagedBotAttempt, current: ManagedBotAttempt) {
  return old.id !== current.id && old.storeId === current.storeId && old.ownerId === current.ownerId &&
    old.purpose === current.purpose && old.managerBotId === current.managerBotId &&
    !!old.revokedAt && !!old.childBotId && !old.provisionedAt && !current.childBotId && !current.provisionedAt &&
    !!old.telegramUserId && old.telegramUserId === current.telegramUserId && !!old.managerStartUpdateId &&
    !old.managerStartUpdateId.startsWith(CANCELLED_MANAGED_PREFIX) && old.createdAt < current.createdAt && !isManagerIdentity(old.childBotId, old.suggestedUsername);
}

// Caller holds the store and attempt locks. Reject prior confirmed/claimed
// identities, including those owned by other stores or by the merchant bot lane.
export async function historicalRecoveryTargetSafe(tx: Transaction, old: ManagedBotAttempt, now: Date) {
  if (!old.childBotId) return false;
  const bots = old.purpose === "storefront" ? channelConnections : notificationBots;
  const links = old.purpose === "storefront" ? channelLinkAttempts : notificationBotAttempts;
  const [target] = await tx.select({
    id: bots.id, status: bots.status, botId: bots.providerBotId,
    verified: bots.providerVerifiedAt, activated: bots.activatedAt,
  }).from(bots).where(and(eq(bots.storeId, old.storeId), eq(bots.provider, "telegram"))).for("update").limit(1);
  // Before installation there may be no target at all. Stage can pre-bind
  // the verified identity on a fresh insert, but cannot update a legacy
  // identity-free row (the Stage runtime deliberately lacks that privilege).
  if (target && (stagingManagedEnrollment()?.mode === "discovery" ||
      target.status !== "linking" || target.botId || target.verified || target.activated)) return false;
  const [claim] = await tx.select({ id: providerBotClaims.providerBotId }).from(providerBotClaims).where(and(
    eq(providerBotClaims.provider, "telegram"), or(eq(providerBotClaims.providerBotId, old.childBotId),
      target ? eq(providerBotClaims.targetRowId, target.id) : undefined, and(eq(providerBotClaims.storeId, old.storeId), eq(providerBotClaims.role, old.purpose))),
  )).limit(1);
  const [storefront] = await tx.select({ id: channelConnections.id }).from(channelConnections).where(and(eq(channelConnections.provider, "telegram"), eq(channelConnections.providerBotId, old.childBotId))).limit(1);
  const [merchant] = await tx.select({ id: notificationBots.id }).from(notificationBots).where(and(eq(notificationBots.provider, "telegram"), eq(notificationBots.providerBotId, old.childBotId))).limit(1);
  const [link] = await tx.select({ id: links.id }).from(links).where(or(
    and(eq(links.storeId, old.storeId), gt(links.expiresAt, now),
      or(eq(links.state, "awaiting_telegram"), eq(links.state, "candidate_recorded"))),
    and(eq(links.managedProvisioningId, old.id),
      or(ne(links.state, "superseded"), isNotNull(links.confirmedAt), isNotNull(links.candidateTelegramUserId))),
  )).limit(1);
  return !claim && !storefront && !merchant && !link;
}

/** Return a single server-known, unconfirmed child. No provider operation or write.
 * Caller holds the store lock; a pending marker fixes the exact historical row. */
export async function findKnownHistoricalRecovery(tx: Transaction, current: ManagedBotAttempt, now: Date) {
  if (!historicalRecoveryEnabled() || current.revokedAt || current.childBotId || current.provisionedAt ||
      !current.telegramUserId || !current.managerStartUpdateId ||
      !(await activeEnrolledManagedOwner(tx, current.storeId, current.ownerId)) ||
      !(await managedTelegramIdentityMatches(tx, current.storeId, current.ownerId, current.telegramUserId))) return null;
  const marker = parseHistoricalRecovery(current.managerStartUpdateId);
  if (!marker && !/^(?:sent:|ambiguous:)?[0-9]+$/.test(current.managerStartUpdateId)) return null;
  const rows = await tx.select().from(managedBotAttempts).where(and(
    eq(managedBotAttempts.storeId, current.storeId), eq(managedBotAttempts.ownerId, current.ownerId),
    eq(managedBotAttempts.purpose, current.purpose), eq(managedBotAttempts.managerBotId, current.managerBotId),
    eq(managedBotAttempts.telegramUserId, current.telegramUserId), isNotNull(managedBotAttempts.revokedAt),
    isNotNull(managedBotAttempts.childBotId), isNull(managedBotAttempts.provisionedAt),
    isNotNull(managedBotAttempts.managerStartUpdateId), notLike(managedBotAttempts.managerStartUpdateId, CANCELLED_MANAGED_PREFIX + "%"), lt(managedBotAttempts.createdAt, current.createdAt),
    marker ? eq(managedBotAttempts.id, marker.attemptId) : undefined,
  )).limit(2);
  if (rows.length !== 1) return null;
  const old = rows[0];
  if (!isSameHistoricalOwner(old, current) || (marker && marker.username !== old.suggestedUsername) ||
      !(await historicalRecoveryTargetSafe(tx, old, now))) return null;
  return old;
}

/** Last-mile Stage-only authority for read-only exact child checks or a singly
 * requested token refresh. Does not authorize child delivery or webhook writes. */
export async function historicalRecoveryTransportProof(db: Database, purpose: ManagedBotPurpose, managerBotId: string, botId: string, requireRequested: boolean) {
  if (stagingManagedEnrollment()?.mode !== "discovery" || isManagerIdentity(botId)) return false;
  const [old] = await db.select().from(managedBotAttempts).where(and(
    eq(managedBotAttempts.childBotId, botId), eq(managedBotAttempts.purpose, purpose),
    eq(managedBotAttempts.managerBotId, managerBotId), isNotNull(managedBotAttempts.revokedAt),
  )).limit(1);
  if (!old) return false;
  return db.transaction(async tx => {
    const [store] = await tx.select({ status: stores.status }).from(stores)
      .where(eq(stores.id, old.storeId)).for("update").limit(1);
    if (!store || store.status === "suspended") return false;
    const [current] = await tx.select().from(managedBotAttempts).where(and(
      eq(managedBotAttempts.storeId, old.storeId), eq(managedBotAttempts.purpose, purpose),
      eq(managedBotAttempts.managerBotId, managerBotId), isNull(managedBotAttempts.revokedAt),
    )).orderBy(desc(managedBotAttempts.createdAt)).for("update").limit(1);
    const marker = parseHistoricalRecovery(current?.managerStartUpdateId ?? null);
    const now = new Date();
    if (!current || !marker || marker.attemptId !== old.id || current.expiresAt <= now ||
        current.challengeCiphertext !== null || (requireRequested && !marker.rotationRequested)) return false;
    return (await findKnownHistoricalRecovery(tx, current, now))?.childBotId === botId;
  });
}

export async function completeHistoricalRecovery(db: Database, input: {
  purpose: ManagedBotPurpose; managerBotId: string; userId: string; botId: string; username: string; updateId: string; now: Date;
}) {
  if (!historicalRecoveryEnabled() || isManagerIdentity(input.botId, input.username)) return false;
  const [candidate] = await db.select({ id: managedBotAttempts.id, storeId: managedBotAttempts.storeId }).from(managedBotAttempts).where(and(
    eq(managedBotAttempts.childBotId, input.botId), eq(managedBotAttempts.suggestedUsername, input.username),
    eq(managedBotAttempts.purpose, input.purpose), eq(managedBotAttempts.managerBotId, input.managerBotId),
    eq(managedBotAttempts.telegramUserId, input.userId), isNotNull(managedBotAttempts.revokedAt),
  )).limit(1);
  if (!candidate) return false;
  return db.transaction(async (tx) => {
    const [store] = await tx.select({ status: stores.status }).from(stores).where(eq(stores.id, candidate.storeId)).for("update").limit(1);
    if (!store || store.status === "suspended") return false;
    const [current] = await tx.select().from(managedBotAttempts).where(and(
      eq(managedBotAttempts.storeId, candidate.storeId), eq(managedBotAttempts.purpose, input.purpose),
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

