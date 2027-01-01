import { SWITCH_PENDING, switchEnabled, switchSafe } from "./managed-account-switch";
import { isManagerIdentity } from "./manager-identities";
import { isUniqueViolation } from "@/shared/postgres-errors";
import { CANCELLED_MANAGED_PREFIX, findKnownHistoricalRecovery, historicalRecoveryEnabled, historicalRecoveryMarker, historicalRecoveryTargetSafe, isSameHistoricalOwner, parseHistoricalRecovery } from "./historical-managed-recovery";
import { freshManagedCreationProof, parseManagedCreationCandidate, unreservedManagedCreationBot } from "./managed-creation-candidate";
import { suggestedStoreBotUsername } from "./managed-bot-username";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, inArray, isNotNull, isNull, or } from "drizzle-orm";
import {
  managedBotEnrollments, channelConnections, channelLinkAttempts, managedBotAttempts, notificationBotAttempts, notificationBots, providerBotClaims, stores,
  type ManagedBotAttempt,
} from "@/db/schema";
import type { Database, Executor } from "@/db/types";
import { AppError, assertUuid, type Principal } from "../identity";
import { ensureStagingInviteEnrollment, pendingStagingInviteEnrollment } from "./staging-invite-enrollment";
import { activeEnrolledManagedOwner, managedTelegramIdentityMatches, preProofManagedOwnerEligible } from "./managed-bot-binding";
import { isDiscoveryProductionEnabled } from "@/shared/staging-discovery";
import { allowsStagingManagedOwner, hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { managedBotConfig, type ManagedBotPurpose } from "./managed-bot-config";
import { clearNotificationBotTx, startNotificationBotLink } from "./notification-bot";
import {
  decryptChannelSecret, encryptChannelSecret, generateChannelSecret, hashChannelSecret,
} from "./secret-box";
import { clearStorefrontConnectionTx } from "./disconnect-storefront-bot";
import { startTelegramBotLink } from "./start-link";
import {
  TelegramProviderError, type TelegramManagerProvider, type TelegramProvider,
} from "./telegram-provider";
import { LINK_ATTEMPT_TTL_MS } from "./validation";

type ManagedRequest = {
  storeId: string;
  purpose: ManagedBotPurpose;
  owner: Principal;
  now?: Date;
};

function findAttempt(db: Executor, input: ManagedRequest, managerBotId: string, now: Date, id?: string) {
  return db.select().from(managedBotAttempts).where(and(
    eq(managedBotAttempts.storeId, input.storeId),
    eq(managedBotAttempts.purpose, input.purpose),
    eq(managedBotAttempts.managerBotId, managerBotId),
    gt(managedBotAttempts.expiresAt, now),
    isNull(managedBotAttempts.revokedAt),
    id ? eq(managedBotAttempts.id, id) : isNull(managedBotAttempts.provisionedAt),
  )).orderBy(desc(managedBotAttempts.createdAt)).limit(1);
}

function supportsExistingRecovery(purpose: ManagedBotPurpose) {
  return purpose === "merchant" || stagingManagedEnrollment()?.mode === "discovery" || isDiscoveryProductionEnabled();
}

function knownRecoveryView(attempt: ManagedBotAttempt, known: ManagedBotAttempt | null = null) {
  return {
    knownRecoveryUsername: known?.suggestedUsername ?? null,
    knownRecoveryRequested: Boolean(known && parseHistoricalRecovery(attempt.managerStartUpdateId)?.rotationRequested),
  };
}

function ownerView(attempt: ManagedBotAttempt, username: string, known: ManagedBotAttempt | null = null) {
  const historical = parseHistoricalRecovery(attempt.managerStartUpdateId);
  return {
    id: attempt.id,
    expiresAt: attempt.expiresAt,
    telegramUserId: attempt.telegramUserId,
    telegramUsername: attempt.telegramUsername,
    botUsername: attempt.childBotId ? attempt.suggestedUsername : null,
    candidateUsername: attempt.childBotId || !attempt.challengeCiphertext ? null : parseManagedCreationCandidate(attempt.managerStartUpdateId)?.username ?? null,
    canRecover: supportsExistingRecovery(attempt.purpose) && Boolean(attempt.telegramUserId && attempt.managerStartUpdateId && !attempt.childBotId),
    recoveryPending: supportsExistingRecovery(attempt.purpose) && Boolean(attempt.telegramUserId && !attempt.childBotId && !attempt.challengeCiphertext),
    recoveryUsername: historical?.username ?? attempt.suggestedUsername,
    ...knownRecoveryView(attempt, known),
    // Only a delivered creation request may expose the direct newbot shortcut.
    // It carries no proof and cannot authorize provisioning on its own.
    ...(!known && attempt.challengeCiphertext && !attempt.childBotId && attempt.telegramUserId &&
      !attempt.revokedAt && !attempt.provisionedAt && /^sent:\d+$/.test(attempt.managerStartUpdateId ?? "") &&
      (isDiscoveryProductionEnabled() || stagingManagedEnrollment()?.mode === "discovery")
      ? { creationUsername: attempt.suggestedUsername } : {}),
    managerLink: !known && attempt.challengeCiphertext
      ? `https://t.me/${username}?start=${decryptChannelSecret(attempt.challengeCiphertext)}`
      : null,
  };
}

function expiredView(attempt: ManagedBotAttempt, known: ManagedBotAttempt | null = null) {
  // A reload after the deadline must explain the state instead of looking fresh.
  return {
    id: attempt.id,
    expiresAt: attempt.expiresAt,
    telegramUserId: null,
    telegramUsername: null,
    botUsername: null,
    managerLink: null,
    expired: true,
    ...knownRecoveryView(attempt, known),
    canRecover: supportsExistingRecovery(attempt.purpose) && Boolean(attempt.telegramUserId && attempt.managerStartUpdateId && !attempt.childBotId),
  };
}

function assertOwner(attempt: ManagedBotAttempt, ownerId: string) {
  if (attempt.ownerId !== ownerId) throw new AppError("forbidden", 403);
}

export async function managedBotAttempt(db: Database, input: ManagedRequest & { start: boolean; switchAttemptId?: string }) {
  const manager = managedBotConfig(input.purpose);
  const now = input.now ?? new Date();
  const result = await db.transaction(async (tx) => {
    // Serialize creation for both purposes and check membership after locking the store.
    const [store] = await tx.select({ status: stores.status, name: stores.name, nameEn: stores.nameEn }).from(stores)
      .where(eq(stores.id, input.storeId)).for("update").limit(1);
    // Do not create enrollment from a page read. Previously invited owners
    // can enroll on their first explicit link attempt; revoked rows stay revoked.
    if (store && allowsStagingManagedOwner(input.storeId, input.owner.userId)) {
      if (input.start) {
        await ensureStagingInviteEnrollment(tx, input.storeId, input.owner.userId, now);
      } else if (await pendingStagingInviteEnrollment(tx, input.storeId, input.owner.userId)) {
        return { kind: "none", attempt: null } as const;
      }
    }
    if (!store || !(await preProofManagedOwnerEligible(tx, input.storeId, input.owner.userId))) {
      throw new AppError("forbidden", 403);
    }
    if (store.status === "suspended") throw new AppError("store_suspended", 403);

    const bots = input.purpose === "storefront" ? channelConnections : notificationBots;
    const [bot] = await tx.select({ status: bots.status, verified: bots.providerVerifiedAt }).from(bots)
      .where(and(eq(bots.storeId, input.storeId), eq(bots.provider, "telegram"))).limit(1);
    if (bot?.status === "active") {
      if (input.start) throw new AppError("conflict", 409);
      return { kind: "none", attempt: null } as const;
    }

    const canOfferSwitch = async () => {
      if (!switchEnabled()) return false;
      const [binding] = await tx.select({ actor: managedBotEnrollments.telegramUserId }).from(managedBotEnrollments)
        .where(and(eq(managedBotEnrollments.storeId, input.storeId), eq(managedBotEnrollments.ownerId, input.owner.userId),
          eq(managedBotEnrollments.status, "active"))).limit(1);
      return !!binding?.actor;
    };
    const [current] = await findAttempt(tx, input, manager.botId, now);
    if (input.switchAttemptId !== undefined) {
      if (input.start || !current || current.id !== assertUuid(input.switchAttemptId, "attemptId")) throw new AppError("conflict", 409);
      assertOwner(current, input.owner.userId);
      const [locked] = await tx.select().from(managedBotAttempts).where(and(
        eq(managedBotAttempts.id, current.id), isNull(managedBotAttempts.revokedAt),
        isNull(managedBotAttempts.provisionedAt), isNull(managedBotAttempts.childBotId),
        isNull(managedBotAttempts.telegramUserId), isNotNull(managedBotAttempts.challengeCiphertext),
        gt(managedBotAttempts.expiresAt, now),
      )).for("update");
      if (!locked || (locked.managerStartUpdateId !== null && locked.managerStartUpdateId !== SWITCH_PENDING) ||
          !(await switchSafe(tx, input.storeId, locked.id, now))) throw new AppError("conflict", 409);
      const [binding] = await tx.select().from(managedBotEnrollments).where(and(
        eq(managedBotEnrollments.storeId, input.storeId), eq(managedBotEnrollments.ownerId, input.owner.userId),
        eq(managedBotEnrollments.status, "active"),
      )).for("update");
      if (!binding?.telegramUserId) throw new AppError("conflict", 409);
      if (locked.managerStartUpdateId === SWITCH_PENDING) return { kind: "live", attempt: locked } as const;
      // Invalidate every previously copied link. Consent alone never clears the old account.
      const secret = generateChannelSecret();
      const [rotated] = await tx.update(managedBotAttempts).set({
        challengeHash: hashChannelSecret(secret), challengeCiphertext: encryptChannelSecret(secret),
        managerStartUpdateId: SWITCH_PENDING,
      }).where(eq(managedBotAttempts.id, locked.id)).returning();
      return { kind: "live", attempt: rotated } as const;
    }
    if (current) {
      assertOwner(current, input.owner.userId);
      const known = await findKnownHistoricalRecovery(tx, current, now);
      const canSwitch = !current.telegramUserId && !!current.challengeCiphertext && !current.managerStartUpdateId && await canOfferSwitch();
      return { kind: "live", attempt: current, known, canSwitch } as const;
    }
    // A proven child bound to this store, purpose and owner resumes the same
    // bot for either role instead of creating a duplicate on retry.
    const [created] = await tx.select().from(managedBotAttempts).where(and(
      eq(managedBotAttempts.storeId, input.storeId),
      eq(managedBotAttempts.ownerId, input.owner.userId),
      eq(managedBotAttempts.purpose, input.purpose),
      eq(managedBotAttempts.managerBotId, manager.botId),
      isNotNull(managedBotAttempts.childBotId),
      isNotNull(managedBotAttempts.telegramUserId),
      isNull(managedBotAttempts.revokedAt),
    )).orderBy(desc(managedBotAttempts.createdAt)).limit(1);
    if (created) return { kind: "recover", attempt: created } as const;
    {
      const [latest] = await tx.select().from(managedBotAttempts).where(and(
        eq(managedBotAttempts.storeId, input.storeId),
        eq(managedBotAttempts.purpose, input.purpose),
        eq(managedBotAttempts.managerBotId, manager.botId),
        isNull(managedBotAttempts.revokedAt),
        isNull(managedBotAttempts.provisionedAt),
      )).orderBy(desc(managedBotAttempts.createdAt)).limit(1);
      if (latest && latest.expiresAt <= now) {
        assertOwner(latest, input.owner.userId);
        const known = await findKnownHistoricalRecovery(tx, latest, now);
        // Never create another bot when an exact recoverable child already exists.
        if (!input.start || known) return { kind: "expired", attempt: latest, known } as const;
      }
      if (!input.start) return { kind: "none", attempt: null } as const;
    }
    if (bot?.status === "linking" && bot.verified) {
      const links = input.purpose === "storefront" ? channelLinkAttempts : notificationBotAttempts;
      const [pending] = await tx.select({ id: links.id }).from(links).where(and(
        eq(links.storeId, input.storeId),
        gt(links.expiresAt, now),
        inArray(links.state, ["awaiting_telegram", "candidate_recorded"]),
      )).limit(1);
      if (pending) throw new AppError("conflict", 409);
    }

    const challenge = generateChannelSecret();
    // The username index covers historical attempts too. Prefer the readable
    // name, then retry with a short discriminator on an internal collision.
    // The atomic insert prevents races between two independent stores.
    for (let retry = 0; retry < 5; retry++) {
      const suffix = randomBytes(10).toString("hex");
      const stem = (store.nameEn || store.name).normalize("NFKD").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").toLowerCase().slice(0, 12).replace(/_+$/, "");
      const merchantUsername = `${/^[a-z]/.test(stem) ? stem : "nokmel"}_${suffix.slice(0, 8)}_agent_bot`;
      const suggestedUsername = input.purpose === "merchant" ? merchantUsername : suggestedStoreBotUsername(store.name, store.nameEn, retry, suffix.slice(0, 6));
      if (isManagerIdentity(null, suggestedUsername)) continue;
      const [next] = await tx.insert(managedBotAttempts).values({
        storeId: input.storeId,
        ownerId: input.owner.userId,
        purpose: input.purpose,
        managerBotId: manager.botId,
        suggestedUsername,
        challengeHash: hashChannelSecret(challenge),
        challengeCiphertext: encryptChannelSecret(challenge),
        createdAt: now,
        expiresAt: new Date(now.getTime() + LINK_ATTEMPT_TTL_MS),
      }).onConflictDoNothing({ target: managedBotAttempts.suggestedUsername }).returning();
      if (next) return { kind: "live", attempt: next, canSwitch: await canOfferSwitch() } as const;
    }
    throw new AppError("conflict", 409);
  });
  if (result.kind === "none") return null;
  if (isManagerIdentity(result.attempt.childBotId, result.attempt.suggestedUsername)) return null;
  if (result.kind === "recover") {
    return { ...ownerView(result.attempt, manager.username), managerLink: null, recover: true };
  }
  const known = "known" in result ? result.known ?? null : null;
  return result.kind === "expired"
    ? expiredView(result.attempt, known)
    : { ...ownerView(result.attempt, manager.username, known),
        ...("canSwitch" in result && result.canSwitch ? { canSwitch: true } : {}),
        ...(result.attempt.managerStartUpdateId === SWITCH_PENDING ? { switching: true } : {}) };
}

/** Cancel the exact unfinished manager attempt without touching a provider or
 * releasing bot identity. An exact installed but unconfirmed child uses
 * the existing local teardown transaction. A stale retry cannot cancel a newer attempt. */
export async function cancelManagedBotAttempt(db: Database, input: ManagedRequest & { attemptId: unknown }) {
  const manager = managedBotConfig(input.purpose);
  const attemptId = assertUuid(input.attemptId, "attemptId");
  const now = input.now ?? new Date();
  await db.transaction(async tx => {
    const [store] = await tx.select({ status: stores.status }).from(stores)
      .where(eq(stores.id, input.storeId)).for("update").limit(1);
    if (!store || store.status === "suspended" || !(await preProofManagedOwnerEligible(tx, input.storeId, input.owner.userId))) {
      throw new AppError("forbidden", 403);
    }
    const scope = and(eq(managedBotAttempts.storeId, input.storeId),
      eq(managedBotAttempts.purpose, input.purpose), eq(managedBotAttempts.managerBotId, manager.botId));
    const [attempt] = await tx.select().from(managedBotAttempts).where(and(scope,
      eq(managedBotAttempts.id, attemptId))).for("update").limit(1);
    if (!attempt || attempt.ownerId !== input.owner.userId) throw new AppError("not_found", 404);
    if (attempt.revokedAt && attempt.managerStartUpdateId?.startsWith(CANCELLED_MANAGED_PREFIX)) return;
    const live = await tx.select().from(managedBotAttempts).where(and(scope,
      isNull(managedBotAttempts.revokedAt))).orderBy(desc(managedBotAttempts.createdAt)).for("update");
    if (attempt.revokedAt || live[0]?.id !== attempt.id ||
        live.some(row => row.ownerId !== input.owner.userId)) throw new AppError("conflict", 409);
    const bots = input.purpose === "storefront" ? channelConnections : notificationBots;
    const links = input.purpose === "storefront" ? channelLinkAttempts : notificationBotAttempts;
    const [target] = await tx.select({ id: bots.id, status: bots.status, providerBotId: bots.providerBotId, verified: bots.providerVerifiedAt })
      .from(bots).where(and(eq(bots.storeId, input.storeId), eq(bots.provider, "telegram"))).for("update").limit(1);
    const [latestLink] = await tx.select({ id: links.id, managedId: links.managedProvisioningId, state: links.state })
      .from(links).where(eq(links.storeId, input.storeId))
      .orderBy(desc(links.createdAt), desc(links.id)).limit(1);
    if (target?.status === "active") throw new AppError("conflict", 409);
    const ownChild = latestLink?.managedId === attempt.id && target?.status === "linking";
    const hasPendingLink = latestLink?.state === "awaiting_telegram" || latestLink?.state === "candidate_recorded";
    if (ownChild && target) {
      // Stage post-installation disconnect is not authorized by the existing
      // runtime identity permissions. Leave the existing policy fail-closed.
      if (hasStageManagedPolicy()) throw new AppError("linking_disabled", 503);
      if (!(await activeEnrolledManagedOwner(tx, input.storeId, input.owner.userId)) ||
          (target.providerBotId && target.providerBotId !== attempt.childBotId)) throw new AppError("conflict", 409);
    } else if (target?.providerBotId || target?.verified || hasPendingLink || attempt.provisionedAt) {
      throw new AppError("conflict", 409);
    }
    // Retain every historical reservation. Explicit abandonment must not be
    // interpreted as automatic historical recovery on the next request.
    const known = await findKnownHistoricalRecovery(tx, attempt, now);
    const rows = known ? [...live, known] : live;
    for (const row of rows) {
      await tx.update(managedBotAttempts).set({
        revokedAt: row.revokedAt ?? now, challengeCiphertext: null,
        managerStartUpdateId: CANCELLED_MANAGED_PREFIX + (row.managerStartUpdateId ?? ""),
      }).where(eq(managedBotAttempts.id, row.id));
    }
    if (ownChild && target) {
      const clear = input.purpose === "storefront" ? clearStorefrontConnectionTx : clearNotificationBotTx;
      await clear(tx, input.storeId, target, now);
    }
  });
  return managedBotAttempt(db, { ...input, start: false });
}

// Re-arm an already proven request for an exact existing bot username.
 // This is never a creation request; a new manager-authenticated update must prove the child ID and original Telegram owner.
export async function prepareManagedMerchantRecovery(db: Database, input: ManagedRequest & { attemptId: unknown; username: unknown }) {
  if (!supportsExistingRecovery(input.purpose)) throw new AppError("invalid_input", 400);
  const manager = managedBotConfig(input.purpose);
  const now = input.now ?? new Date();
  const attemptId = assertUuid(input.attemptId, "attemptId");
  const username = typeof input.username === "string" ? input.username.trim().replace(/^@/, "").toLowerCase() : "";
  if (!/^[a-z][a-z0-9_]{1,28}bot$/.test(username) || isManagerIdentity(null, username)) throw new AppError("invalid_input", 400);
  const attempt = await db.transaction(async (tx) => {
    const [store] = await tx.select({ status: stores.status }).from(stores)
      .where(eq(stores.id, input.storeId)).for("update").limit(1);
    if (!store || store.status === "suspended" || !(await activeEnrolledManagedOwner(tx, input.storeId, input.owner.userId))) throw new AppError("forbidden", 403);
    const [latest] = await tx.select().from(managedBotAttempts).where(and(
      eq(managedBotAttempts.storeId, input.storeId), eq(managedBotAttempts.purpose, input.purpose),
      eq(managedBotAttempts.managerBotId, manager.botId), isNull(managedBotAttempts.revokedAt),
    )).orderBy(desc(managedBotAttempts.createdAt)).for("update").limit(1);
    if (!latest || latest.id !== attemptId || latest.ownerId !== input.owner.userId ||
        latest.childBotId || latest.provisionedAt || !latest.telegramUserId || !latest.managerStartUpdateId) {
      throw new AppError("conflict", 409);
    }
    if (!(await managedTelegramIdentityMatches(tx, input.storeId, input.owner.userId, latest.telegramUserId))) {
      throw new AppError("forbidden", 403);
    }
    const pendingHistorical = parseHistoricalRecovery(latest.managerStartUpdateId);
    if (pendingHistorical && pendingHistorical.username !== username) throw new AppError("conflict", 409);
    const [reserved] = await tx.select().from(managedBotAttempts).where(eq(managedBotAttempts.suggestedUsername, username)).limit(1);
    if (reserved && reserved.id !== latest.id) {
      // A globally reserved username is never reassigned. Only an explicit
      // same-owner recovery of a never-provisioned, revoked child is eligible.
      if (!historicalRecoveryEnabled() || !isSameHistoricalOwner(reserved, latest)) {
        throw new AppError("conflict", 409);
      }
      const [old] = await tx.select().from(managedBotAttempts).where(eq(managedBotAttempts.id, reserved.id)).for("update").limit(1);
      if (!old || old.suggestedUsername !== username || !isSameHistoricalOwner(old, latest) ||
          !(await historicalRecoveryTargetSafe(tx, old, now))) throw new AppError("conflict", 409);
      const marker = pendingHistorical?.attemptId === old.id
        ? latest.managerStartUpdateId
        : historicalRecoveryMarker(old, latest);
      if (!marker) throw new AppError("conflict", 409);
      const [next] = await tx.update(managedBotAttempts).set({
        managerStartUpdateId: marker, challengeCiphertext: null, challengeHash: hashChannelSecret(generateChannelSecret()),
        expiresAt: new Date(now.getTime() + LINK_ATTEMPT_TTL_MS),
      }).where(eq(managedBotAttempts.id, latest.id)).returning();
      if (!next) throw new AppError("conflict", 409);
      return next;
    }
    if (pendingHistorical) throw new AppError("conflict", 409);
    // Lock in the same order as managed provisioning: store, attempt, target.
    // Production may leave an identity-free storefront row after a failed
    // installation. It is not an owned bot; only recover it when there is no
    // provider claim, previous activation, or outstanding child-link proof.
    if (input.purpose === "storefront") {
      const [bot] = await tx.select({
        id: channelConnections.id, status: channelConnections.status,
        providerBotId: channelConnections.providerBotId, verified: channelConnections.providerVerifiedAt,
        activated: channelConnections.activatedAt,
      }).from(channelConnections).where(and(
        eq(channelConnections.storeId, input.storeId), eq(channelConnections.provider, "telegram"),
      )).for("update").limit(1);
      if (bot?.status === "active") throw new AppError("conflict", 409);
      if (bot?.status === "linking") {
        if (!isDiscoveryProductionEnabled() || bot.providerBotId || bot.verified || bot.activated) {
          throw new AppError("conflict", 409);
        }
        const [claim] = await tx.select({ id: providerBotClaims.providerBotId }).from(providerBotClaims).where(and(
          eq(providerBotClaims.provider, "telegram"),
          or(eq(providerBotClaims.targetRowId, bot.id), and(
            eq(providerBotClaims.storeId, input.storeId), eq(providerBotClaims.role, "storefront"),
          )),
        )).limit(1);
        const [pending] = await tx.select({ id: channelLinkAttempts.id }).from(channelLinkAttempts).where(and(
          eq(channelLinkAttempts.storeId, input.storeId),
          inArray(channelLinkAttempts.state, ["awaiting_telegram", "candidate_recorded"]),
          gt(channelLinkAttempts.expiresAt, now),
        )).limit(1);
        if (claim || pending) throw new AppError("conflict", 409);
      }
    } else {
      const [bot] = await tx.select({ status: notificationBots.status }).from(notificationBots)
        .where(and(eq(notificationBots.storeId, input.storeId), eq(notificationBots.provider, "telegram"))).limit(1);
      if (bot?.status === "active" || bot?.status === "linking") throw new AppError("conflict", 409);
    }
    const [next] = await tx.update(managedBotAttempts).set({
      suggestedUsername: username, challengeCiphertext: null, challengeHash: hashChannelSecret(generateChannelSecret()),
      managerStartUpdateId: parseManagedCreationCandidate(latest.managerStartUpdateId)?.proof ?? latest.managerStartUpdateId,
      expiresAt: new Date(now.getTime() + LINK_ATTEMPT_TTL_MS),
    }).where(eq(managedBotAttempts.id, latest.id)).returning();
    if (!next) throw new AppError("conflict", 409);
    return next;
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new AppError("conflict", 409);
    throw error;
  });
  // Use the read-only view so known historical candidates remain available even
  // when the owner first entered the username through the manual fallback.
  return (await managedBotAttempt(db, { ...input, start: false })) ?? ownerView(attempt, manager.username);
}

/** The explicit user action can renew the proof for a single known historical
 * bot, without asking for its username or displaying any token. The manager
 * update, NOT the synchronous token response, grants restoration. */
export async function recoverKnownManagedBot(db: Database, input: ManagedRequest & {
  attemptId: unknown;
  managerProvider: TelegramManagerProvider;
  provider: TelegramProvider;
}) {
  if (!historicalRecoveryEnabled() || !input.managerProvider.replaceManagedBotToken) throw new AppError("invalid_input", 400);
  const manager = managedBotConfig(input.purpose);
  const attemptId = assertUuid(input.attemptId, "attemptId");
  const now = input.now ?? new Date();
  const readStatus = () => managedBotAttempt(db, { ...input, start: false });
  // Only this authenticated explicit action may arm the exact historical row.
  // Store + latest attempt + unclaimed target are rechecked before both writes.
  const reserve = (requestRefresh: boolean) => db.transaction(async tx => {
    const [store] = await tx.select({ status: stores.status }).from(stores)
      .where(eq(stores.id, input.storeId)).for("update").limit(1);
    if (!store || store.status === "suspended" || !(await activeEnrolledManagedOwner(tx, input.storeId, input.owner.userId))) {
      throw new AppError("forbidden", 403);
    }
    const [current] = await tx.select().from(managedBotAttempts).where(and(
      eq(managedBotAttempts.storeId, input.storeId), eq(managedBotAttempts.purpose, input.purpose),
      eq(managedBotAttempts.managerBotId, manager.botId), isNull(managedBotAttempts.revokedAt),
    )).orderBy(desc(managedBotAttempts.createdAt)).for("update").limit(1);
    if (!current || current.id !== attemptId || current.ownerId !== input.owner.userId) {
      // An authenticated update may already have restored the canonical child.
      return null;
    }
    const historical = await findKnownHistoricalRecovery(tx, current, now);
    if (!historical?.childBotId) throw new AppError("conflict", 409);
    const parsed = parseHistoricalRecovery(current.managerStartUpdateId);
    if (parsed?.rotationRequested) {
      // The merchant may reopen an expired confirmation window, but never
      // automatically repeat a token rotation (even after timeout or reload).
      if (!requestRefresh && current.expiresAt <= now) {
        await tx.update(managedBotAttempts).set({
          expiresAt: new Date(now.getTime() + LINK_ATTEMPT_TTL_MS),
        }).where(eq(managedBotAttempts.id, current.id));
      }
      return null;
    }
    const marker = parsed ? current.managerStartUpdateId : historicalRecoveryMarker(historical, current);
    if (!marker || (requestRefresh && !parsed)) throw new AppError("conflict", 409);
    const challenge = generateChannelSecret();
    await tx.update(managedBotAttempts).set({
      managerStartUpdateId: requestRefresh ? marker + ":requested" : marker,
      challengeCiphertext: null, challengeHash: hashChannelSecret(challenge),
      expiresAt: new Date(now.getTime() + LINK_ATTEMPT_TTL_MS),
    }).where(eq(managedBotAttempts.id, current.id));
    return { botId: historical.childBotId, username: historical.suggestedUsername };
  });

  const armed = await reserve(false);
  if (!armed) return readStatus();
  // Read the current token only to verify that Telegram still delegates this
  // exact bot to the manager. Never persist it, expose it or trust it as owner
  // proof. Foreign webhooks are not ours to disturb.
  try {
    const token = await input.managerProvider.getManagedBotToken({ token: manager.token, botId: armed.botId });
    if (token.split(":")[0] !== armed.botId) throw new AppError("conflict", 409);
    const identity = await input.provider.getMe({ token });
    if (identity.id !== armed.botId || identity.username.toLowerCase() !== armed.username ||
        await input.provider.getWebhookUrl({ token }) !== "") throw new AppError("conflict", 409);
  } catch (error) {
    if (error instanceof TelegramProviderError) throw new AppError("channel_provider_error", 502);
    throw error;
  }
  const requested = await reserve(true);
  if (!requested) return readStatus();
  if (requested.botId !== armed.botId || requested.username !== armed.username) throw new AppError("conflict", 409);
  try {
    // Never automatically retry a mutation that may have succeeded remotely.
    // No new bot, no claim, no webhook and no restored attempt until the
    // separately authenticated, newer exact manager event arrives.
    const replacement = await input.managerProvider.replaceManagedBotToken({ token: manager.token, botId: requested.botId });
    if (replacement.split(":")[0] !== requested.botId) throw new AppError("channel_provider_error", 502);
  } catch {
    // The durable requested marker deliberately survives uncertain outcomes;
    // the owner can recheck status and use the explicit recovery fallback.
  }
  return readStatus();
}

export async function provisionManagedBot(db: Database, input: ManagedRequest & {
  attemptId: unknown;
  candidateUsername?: unknown;
  managerProvider: TelegramManagerProvider;
  provider: TelegramProvider;
}) {
  const manager = managedBotConfig(input.purpose);
  const now = input.now ?? new Date();
  const attemptId = assertUuid(input.attemptId, "attemptId");
  const attempt = await db.transaction(async (tx) => {
    if (input.candidateUsername !== undefined) {
      const [store] = await tx.select({ status: stores.status }).from(stores).where(eq(stores.id, input.storeId)).for("update").limit(1);
      if (!store || store.status === "suspended" || !(await activeEnrolledManagedOwner(tx, input.storeId, input.owner.userId))) throw new AppError("forbidden", 403);
      const [latest] = await tx.select().from(managedBotAttempts).where(and(
        eq(managedBotAttempts.storeId, input.storeId), eq(managedBotAttempts.purpose, input.purpose),
        eq(managedBotAttempts.managerBotId, manager.botId), isNull(managedBotAttempts.revokedAt),
      )).orderBy(desc(managedBotAttempts.createdAt)).for("update").limit(1);
      if (!latest || latest.id !== attemptId || latest.ownerId !== input.owner.userId || latest.expiresAt <= now ||
          !latest.telegramUserId || !(await managedTelegramIdentityMatches(tx, input.storeId, input.owner.userId, latest.telegramUserId))) throw new AppError("conflict", 409);
      // A creation service message may have completed the same candidate while
      // the dashboard was open. Only the explicitly selected username is valid.
      if (latest.childBotId) {
        if (latest.suggestedUsername !== input.candidateUsername) throw new AppError("conflict", 409);
      } else {
        const candidate = parseManagedCreationCandidate(latest.managerStartUpdateId);
        if (!candidate?.username || !candidate.botId || !candidate.updateId || candidate.username !== input.candidateUsername ||
            !latest.challengeCiphertext || latest.provisionedAt || isManagerIdentity(candidate.botId, candidate.username) ||
            !freshManagedCreationProof(candidate.proof, candidate.updateId) ||
            !(await unreservedManagedCreationBot(tx, candidate.botId, candidate.username, latest.id))) throw new AppError("conflict", 409);
        const [selected] = await tx.update(managedBotAttempts).set({
          childBotId: candidate.botId, suggestedUsername: candidate.username, challengeCiphertext: null,
          managerStartUpdateId: candidate.proof,
        }).where(eq(managedBotAttempts.id, latest.id)).returning();
        if (!selected) throw new AppError("conflict", 409);
        return selected;
      }
    }
    const [live] = await findAttempt(tx, input, manager.botId, now, attemptId);
    if (live && isManagerIdentity(live.childBotId, live.suggestedUsername)) throw new AppError("conflict", 409);
    if (live && !live.provisionedAt) return live;
    // A known child resumes the same bot for either role across expiry,
    // interrupted installation and reopened dashboards. The renewal revalidates
    // the owner, manager authority, store and purpose binding and the linking
    // row state before any provider operation.
    const [existing] = await tx.select().from(managedBotAttempts).where(and(
      eq(managedBotAttempts.id, attemptId),
      eq(managedBotAttempts.storeId, input.storeId),
      eq(managedBotAttempts.ownerId, input.owner.userId),
      eq(managedBotAttempts.purpose, input.purpose),
      eq(managedBotAttempts.managerBotId, manager.botId),
      isNull(managedBotAttempts.revokedAt),
    )).for("update").limit(1);
    if (!existing?.childBotId || !existing.telegramUserId) return undefined;
    if (isManagerIdentity(existing.childBotId, existing.suggestedUsername)) throw new AppError("conflict", 409);
    if (!(await activeEnrolledManagedOwner(tx, input.storeId, input.owner.userId))) {
      throw new AppError("forbidden", 403);
    }
    const bots = input.purpose === "storefront" ? channelConnections : notificationBots;
    const [linked] = await tx.select({ status: bots.status }).from(bots)
      .where(and(eq(bots.storeId, input.storeId), eq(bots.provider, "telegram"))).limit(1);
    if (linked?.status === "active") throw new AppError("conflict", 409);
    const links = input.purpose === "storefront" ? channelLinkAttempts : notificationBotAttempts;
    const [pending] = await tx.select({ id: links.id }).from(links).where(and(
      eq(links.storeId, input.storeId),
      gt(links.expiresAt, now),
      inArray(links.state, ["awaiting_telegram", "candidate_recorded"]),
    )).limit(1);
    if (pending && live?.provisionedAt) return live;
    if (pending) throw new AppError("conflict", 409);
    if (!existing.provisionedAt && existing.expiresAt > now) return existing;
    const [renewed] = await tx.update(managedBotAttempts).set({
      expiresAt: new Date(now.getTime() + LINK_ATTEMPT_TTL_MS),
      provisionedAt: null,
      challengeCiphertext: null,
    }).where(eq(managedBotAttempts.id, existing.id)).returning();
    return renewed;
  }).catch((error: unknown) => {
    if (isUniqueViolation(error)) throw new AppError("conflict", 409);
    throw error;
  });
  if (!attempt) throw new AppError("not_found", 404);
  assertOwner(attempt, input.owner.userId);
  if (!attempt.childBotId || !attempt.telegramUserId) throw new AppError("conflict", 409);
  if (hasStageManagedPolicy() && stagingManagedEnrollment()?.mode !== "discovery" && attempt.telegramUserId !== process.env.NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID) throw new AppError("forbidden", 403);
  if (!(await activeEnrolledManagedOwner(db, input.storeId, input.owner.userId))) {
    throw new AppError("forbidden", 403);
  }
  if (!(await managedTelegramIdentityMatches(db, input.storeId, input.owner.userId, attempt.telegramUserId))) {
    throw new AppError("forbidden", 403);
  }
  if (attempt.provisionedAt) return;
  let token: string;
  try {
    token = await input.managerProvider.getManagedBotToken({
      token: manager.token, botId: attempt.childBotId,
    });
    if (token.split(":")[0] !== attempt.childBotId) {
      throw new AppError("channel_provider_error", 502);
    }
  } catch (error) {
    if (error instanceof TelegramProviderError) throw new AppError("channel_provider_error", 502);
    throw error;
  }
  const originalExpiry = attempt.createdAt.getTime() + LINK_ATTEMPT_TTL_MS;
  // A renewed proof must not replay the completed or expired operation.
  const hash = createHash("sha256").update(`${attempt.id}:${attempt.expiresAt.getTime()}`).digest("hex");
  const operationKey = attempt.expiresAt.getTime() === originalExpiry
    ? attemptId
    : `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  const common = {
    storeId: input.storeId,
    botToken: token,
    operationKey,
    managedProvisioningId: attemptId,
    appOrigin: manager.origin,
    provider: input.provider,
    now,
  };
  return input.purpose === "merchant"
    ? startNotificationBotLink(db, input.owner, { ...common, ensureOwnerOnly: () => input.managerProvider.restrictManagedBotToOwner({ token: manager.token, botId: attempt.childBotId! }) })
    : startTelegramBotLink(db, input.owner, common);
}

