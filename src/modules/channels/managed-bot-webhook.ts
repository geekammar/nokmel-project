import { creationUsername } from "./managed-bot-username";
import { SWITCH_PENDING, switchSafe } from "./managed-account-switch";
import { isManagerIdentity } from "./manager-identities";
import { isDiscoveryProductionEnabled } from "@/shared/staging-discovery";
import { hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { and, eq, gt, isNotNull, isNull, notLike, or, sql } from "drizzle-orm";
import { completeHistoricalRecovery, HISTORICAL_RECOVERY_PREFIX } from "./historical-managed-recovery";
import {
  channelConnections, managedBotAttempts, managedBotEnrollments, notificationBots, providerBotClaims, stores,
} from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { isUniqueViolation } from "@/shared/postgres-errors";
import { AppError } from "../identity";
import { deactivateMerchantTargetTx } from "../notifications";
import { activeEnrolledManagedOwner, managedTelegramIdentityMatches, preProofManagedOwnerEligible } from "./managed-bot-binding";
import { managedBotConfig, type ManagedBotPurpose } from "./managed-bot-config";
import { creationCandidateMarker, freshManagedCreationProof, parseManagedCreationCandidate, unreservedManagedCreationBot } from "./managed-creation-candidate";
import { parseManagedBotUpdate } from "./managed-bot-update";
import {
  admitClaimMutation, completeClaimMutation, isDefinitePreEffectRejection,
  quarantineStaleClaimCompletion, recordClaimMutationFailure,
  recoverClaimAfterCompletionDbFailure, releaseReservedClaimBeforeMutation,
  reserveProviderBotClaim, webhookConfigFingerprint, type ClaimReservation,
} from "./provider-bot-claim";
import {
  decryptChannelSecret, encryptChannelSecret, generateChannelSecret, hashChannelSecret,
  verifyChannelSecret,
} from "./secret-box";
import { TelegramProviderError, type TelegramManagerProvider, type TelegramProvider } from "./telegram-provider";
import { assertAppOrigin, assertWebhookSecretHeader } from "./validation";

const START_IN_FLIGHT_LEASE_MS = 15_000;

type ManagerStartMarker =
  | { kind: "none" }
  | { kind: "pending"; updateId: string; leaseUntilMs: number }
  | { kind: "sent" | "ambiguous"; updateId: string }
  | { kind: "legacy"; updateId: string };

function parseManagerStartMarker(raw: string | null): ManagerStartMarker {
  if (!raw) return { kind: "none" };
  const pending = /^pending:([^:]+):(\d+)$/.exec(raw);
  if (pending) {
    return {
      kind: "pending",
      updateId: pending[1],
      leaseUntilMs: Number(pending[2]),
    };
  }
  const sent = /^sent:(.+)$/.exec(raw);
  if (sent) return { kind: "sent", updateId: sent[1] };
  const ambiguous = /^ambiguous:(.+)$/.exec(raw);
  if (ambiguous) return { kind: "ambiguous", updateId: ambiguous[1] };
  return { kind: "legacy", updateId: raw };
}

async function lockManagedTargetBot(
  tx: Transaction,
  purpose: ManagedBotPurpose,
  storeId: string,
  botId: string,
) {
  if (purpose === "storefront") {
    const [row] = await tx.select({
      id: channelConnections.id,
      status: channelConnections.status,
      token: channelConnections.botTokenCiphertext,
      webhookUrl: channelConnections.webhookUrl,
      webhookSecret: channelConnections.webhookSecretCiphertext,
      webhookSecretHash: channelConnections.webhookSecretHash,
      botUsername: channelConnections.botUsername,
    }).from(channelConnections).where(and(
      eq(channelConnections.storeId, storeId),
      eq(channelConnections.provider, "telegram"),
      eq(channelConnections.providerBotId, botId),
    )).for("update").limit(1);
    return row ? { ...row, generation: 1 } : null;
  }

  const [row] = await tx.select({
    id: notificationBots.id,
    status: notificationBots.status,
    token: notificationBots.botTokenCiphertext,
    webhookUrl: notificationBots.webhookUrl,
    webhookSecret: notificationBots.webhookSecretCiphertext,
    webhookSecretHash: notificationBots.webhookSecretHash,
    botUsername: notificationBots.botUsername,
    generation: notificationBots.generation,
  }).from(notificationBots).where(and(
    eq(notificationBots.storeId, storeId),
    eq(notificationBots.provider, "telegram"),
    eq(notificationBots.providerBotId, botId),
  )).for("update").limit(1);
  return row ?? null;
}

export async function handleManagedBotWebhook(db: Database, input: {
  purpose: ManagedBotPurpose;
  secretHeader: string | undefined;
  rawBody: Buffer;
  managerProvider: TelegramManagerProvider;
  managerNotice?: Pick<TelegramProvider, "sendMessage">;
  provider: TelegramProvider;
  now?: Date;
}) {
  const manager = managedBotConfig(input.purpose);
  const provided = assertWebhookSecretHeader(input.secretHeader);
  if (!verifyChannelSecret(provided, hashChannelSecret(manager.secret))) {
    throw new AppError("webhook_unauthorized", 401);
  }
  const originalEvent = parseManagedBotUpdate(input.rawBody);
  if (!originalEvent || (originalEvent.type !== "start" && isManagerIdentity(originalEvent.botId, originalEvent.username))) return;
  const stage = stagingManagedEnrollment();
  if (hasStageManagedPolicy() && (!stage || (stage.mode !== "discovery" && originalEvent.type !== "updated" && originalEvent.userId !== stage.ownerTelegramId))) return;
  let resolvedEvent = originalEvent;
  const now = input.now ?? new Date();
  const scope = and(
    ...(stage?.storeId && stage.ownerId ? [eq(managedBotAttempts.storeId, stage.storeId), eq(managedBotAttempts.ownerId, stage.ownerId)] : []),
    eq(managedBotAttempts.managerBotId, manager.botId),
    eq(managedBotAttempts.purpose, input.purpose),
    isNull(managedBotAttempts.revokedAt),
  );

  const discovery = stage?.mode === "discovery" || isDiscoveryProductionEnabled();
  if (originalEvent.type === "updated" && originalEvent.username &&
      await completeHistoricalRecovery(db, {
        purpose: input.purpose, managerBotId: manager.botId, userId: originalEvent.userId, botId: originalEvent.botId,
        username: originalEvent.username, updateId: originalEvent.updateId, now,
      })) return;
  // A pending historical recovery can only be completed using the exact
  // historical child ID; never correlate it to a different new bot.
  const notHistoricalRecovery = or(isNull(managedBotAttempts.managerStartUpdateId),
    notLike(managedBotAttempts.managerStartUpdateId, HISTORICAL_RECOVERY_PREFIX + "%"));
  let recoveryUpdate = false;
  let discoveryCreationUpdate = false;
  // Discovery also accepts Telegram’s managed_bot creation update, but only
  // for a uniquely matching owner-proven live request. Explicit recovery
  // requires the exact username and a fresh authenticated manager update.
  if (originalEvent.type === "updated" && (input.purpose === "merchant" || discovery) && originalEvent.username) {
    const possible = await db.select({ id: managedBotAttempts.id, challenge: managedBotAttempts.challengeCiphertext }).from(managedBotAttempts).where(and(
      scope, gt(managedBotAttempts.expiresAt, now),
      eq(managedBotAttempts.telegramUserId, originalEvent.userId),
      sql`split_part(${managedBotAttempts.suggestedUsername}, ':', 1) = ${originalEvent.username}`,
      isNull(managedBotAttempts.childBotId), notHistoricalRecovery,
      discovery ? undefined : isNull(managedBotAttempts.challengeCiphertext),
      isNotNull(managedBotAttempts.managerStartUpdateId),
    )).limit(2);
    const fallback = !possible.length && discovery ? await db.select({ id: managedBotAttempts.id, challenge: managedBotAttempts.challengeCiphertext }).from(managedBotAttempts).where(and(
      scope, gt(managedBotAttempts.expiresAt, now),
      eq(managedBotAttempts.telegramUserId, originalEvent.userId), isNull(managedBotAttempts.childBotId),
      isNotNull(managedBotAttempts.challengeCiphertext), isNotNull(managedBotAttempts.managerStartUpdateId), notHistoricalRecovery,
    )).limit(2) : [];
    const recovering = possible.length === 1 ? possible[0] : fallback.length === 1 ? fallback[0] : undefined;
    const [knownChild] = recovering ? await db.select({ id: managedBotAttempts.id }).from(managedBotAttempts)
      .where(eq(managedBotAttempts.childBotId, originalEvent.botId)).limit(1) : [];
    if (recovering && !knownChild) {
      recoveryUpdate = recovering.challenge === null;
      discoveryCreationUpdate = !recoveryUpdate && discovery;
      resolvedEvent = { type: "created", userId: originalEvent.userId, botId: originalEvent.botId, username: originalEvent.username, updateId: originalEvent.updateId, createdAt: null };
    }
  }
  const event = resolvedEvent;
  if (event.type === "updated") {
    // Without a uniquely correlated Discovery creation or explicit recovery,
    // manager updates can only refresh an already known child.
    const match = or(
      eq(managedBotAttempts.childBotId, event.botId),
      event.username ? and(
        eq(managedBotAttempts.suggestedUsername, event.username),
        isNull(managedBotAttempts.childBotId),
        gt(managedBotAttempts.expiresAt, now),
      ) : undefined,
    );
    const [known] = await db.select({ id: managedBotAttempts.id }).from(managedBotAttempts)
      .where(and(scope, match)).limit(1);
    if (!known) return;
    const bots = input.purpose === "storefront" ? channelConnections : notificationBots;
    const role = input.purpose;
    const allowWidgetQueries =
      input.purpose === "storefront" && process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED === "true";

    const snapshot = await db.transaction(async (tx) => {
      const [candidate] = await tx.select({ id: managedBotAttempts.id, storeId: managedBotAttempts.storeId })
        .from(managedBotAttempts).where(and(scope, match, eq(managedBotAttempts.id, known.id))).limit(1);
      if (!candidate) return null;
      await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, candidate.storeId)).for("share").limit(1);

      const [attempt] = await tx.select().from(managedBotAttempts)
        .where(and(scope, match, eq(managedBotAttempts.id, candidate.id))).for("update").limit(1);
      if (!attempt?.telegramUserId || !attempt.childBotId) return null;
      if (!(await activeEnrolledManagedOwner(tx, attempt.storeId, attempt.ownerId))) return null;
      const revoke = attempt.telegramUserId !== event.userId;
      if (revoke) {
        await tx.update(managedBotAttempts).set({ revokedAt: now, challengeCiphertext: null })
          .where(eq(managedBotAttempts.id, attempt.id));
      }
      const bot = await lockManagedTargetBot(tx, input.purpose, attempt.storeId, event.botId);
      if (!bot || bot.status === "revoked" || bot.status === "suspended") return null;

      const [claim] = await tx.select().from(providerBotClaims).where(and(
        eq(providerBotClaims.provider, "telegram"),
        eq(providerBotClaims.providerBotId, event.botId),
      )).for("update").limit(1);

      if (revoke) {
        const where = and(eq(bots.id, bot.id), eq(bots.storeId, attempt.storeId), eq(bots.providerBotId, event.botId));
        const secret = generateChannelSecret();
        const values = {
          botTokenCiphertext: encryptChannelSecret(generateChannelSecret()),
          webhookSecretHash: hashChannelSecret(secret),
          webhookSecretCiphertext: encryptChannelSecret(secret),
          linkedTelegramUserId: null,
          linkedTelegramChatId: null,
          linkedTelegramUsername: null,
          updatedAt: now,
        };
        if (input.purpose === "storefront") {
          await tx.update(channelConnections).set({ ...values, status: "suspended" }).where(where);
        } else {
          await tx.update(notificationBots).set({ ...values, status: "revoked" }).where(where);
          await deactivateMerchantTargetTx(tx, { storeId: attempt.storeId, now });
        }
        if (claim) {
          await tx.update(providerBotClaims).set({
            phase: "uncertain",
            unresolvedExternalEffect: true,
            lastErrorCode: "owner_revoked",
            updatedAt: now,
          }).where(and(
            eq(providerBotClaims.provider, "telegram"),
            eq(providerBotClaims.providerBotId, event.botId),
            eq(providerBotClaims.claimNonce, claim.claimNonce),
          ));
        }
        return null;
      }

      const configFingerprint = webhookConfigFingerprint({
        role,
        storeId: attempt.storeId,
        targetRowId: bot.id,
        webhookUrl: bot.webhookUrl,
        webhookSecretHash: bot.webhookSecretHash,
        allowWidgetQueries,
      });
      if (claim) {
        if (claim.storeId !== attempt.storeId || claim.role !== role || claim.targetRowId !== bot.id) {
          throw new AppError("conflict", 409);
        }
        if (claim.phase === "mutating" && claim.leaseUntil.getTime() > now.getTime()) {
          throw new AppError("conflict", 409);
        }
        if (
          (claim.phase === "uncertain" || claim.phase === "mutating" || claim.unresolvedExternalEffect) &&
          claim.configFingerprint !== configFingerprint
        ) {
          throw new AppError("conflict", 409);
        }
      }

      return {
        attemptId: attempt.id,
        storeId: attempt.storeId,
        botRowId: bot.id,
        botUsername: bot.botUsername ?? event.botId,
        currentTokenCiphertext: bot.token,
        webhookUrl: bot.webhookUrl,
        webhookSecretCiphertext: bot.webhookSecret,
        webhookSecretHash: bot.webhookSecretHash,
        generation: bot.generation,
      };
    });
    if (!snapshot) return;

    // External provider calls run outside any database transaction or row lock.
    let token: string;
    try {
      token = await input.managerProvider.getManagedBotToken({ token: manager.token, botId: event.botId });
      if (token === decryptChannelSecret(snapshot.currentTokenCiphertext)) return;
      if (token.split(":")[0] !== event.botId ||
          (await input.provider.getMe({ token })).id !== event.botId) {
        throw new AppError("channel_provider_error", 502);
      }
    } catch (error) {
      if (error instanceof TelegramProviderError) throw new AppError("channel_provider_error", 502);
      throw error;
    }

    const reservation: ClaimReservation | null = await db.transaction(async (tx) => {
      await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, snapshot.storeId)).for("share").limit(1);
      const [attempt] = await tx.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(and(
        scope,
        eq(managedBotAttempts.id, snapshot.attemptId),
        eq(managedBotAttempts.childBotId, event.botId),
        eq(managedBotAttempts.telegramUserId, event.userId),
        isNull(managedBotAttempts.revokedAt),
      )).for("update").limit(1);
      if (!attempt) return null;

      const bot = await lockManagedTargetBot(tx, input.purpose, snapshot.storeId, event.botId);
      if (
        !bot ||
        bot.id !== snapshot.botRowId ||
        bot.status === "revoked" ||
        bot.status === "suspended" ||
        bot.token !== snapshot.currentTokenCiphertext ||
        bot.generation !== snapshot.generation ||
        bot.webhookUrl !== snapshot.webhookUrl ||
        bot.webhookSecretHash !== snapshot.webhookSecretHash
      ) {
        return null;
      }

      return reserveProviderBotClaim(tx, {
        role,
        rowId: snapshot.botRowId,
        storeId: snapshot.storeId,
        providerBotId: event.botId,
        botUsername: snapshot.botUsername,
        webhookUrl: snapshot.webhookUrl,
        webhookSecretHash: snapshot.webhookSecretHash,
        allowWidgetQueries,
        generation: snapshot.generation,
        now,
        skipOwnRowUpdate: true,
      });
    });
    if (!reservation) return;

    try {
      const previous = await input.provider.getWebhookUrl({ token });
      if (previous && previous !== snapshot.webhookUrl) {
        throw new AppError("channel_webhook_conflict", 409);
      }
    } catch (error) {
      await db.transaction(async (tx) => {
        await releaseReservedClaimBeforeMutation(tx, {
          role,
          rowId: snapshot.botRowId,
          storeId: snapshot.storeId,
          providerBotId: event.botId,
          webhookSecretHash: snapshot.webhookSecretHash,
          reservation,
          errorCode: error instanceof TelegramProviderError ? error.code : "channel_webhook_conflict",
          clearOwnBotId: false,
          now,
        });
      });
      if (error instanceof TelegramProviderError) throw new AppError("channel_provider_error", 502);
      throw error;
    }

    const admitted = await db.transaction(async (tx) => {
      await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, snapshot.storeId)).for("share").limit(1);
      const [attempt] = await tx.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(and(
        scope,
        eq(managedBotAttempts.id, snapshot.attemptId),
        eq(managedBotAttempts.childBotId, event.botId),
        eq(managedBotAttempts.telegramUserId, event.userId),
        isNull(managedBotAttempts.revokedAt),
      )).for("update").limit(1);
      const bot = await lockManagedTargetBot(tx, input.purpose, snapshot.storeId, event.botId);
      if (
        !attempt ||
        !bot ||
        bot.id !== snapshot.botRowId ||
        bot.status === "revoked" ||
        bot.status === "suspended" ||
        bot.token !== snapshot.currentTokenCiphertext ||
        bot.generation !== snapshot.generation ||
        bot.webhookUrl !== snapshot.webhookUrl ||
        bot.webhookSecretHash !== snapshot.webhookSecretHash
      ) {
        await releaseReservedClaimBeforeMutation(tx, {
          role,
          rowId: snapshot.botRowId,
          storeId: snapshot.storeId,
          providerBotId: event.botId,
          webhookSecretHash: snapshot.webhookSecretHash,
          reservation,
          errorCode: "stale_refresh_pre_mutation",
          clearOwnBotId: false,
          now,
        });
        return false;
      }

      await admitClaimMutation(tx, {
        role,
        rowId: snapshot.botRowId,
        storeId: snapshot.storeId,
        providerBotId: event.botId,
        webhookUrl: snapshot.webhookUrl,
        webhookSecretHash: snapshot.webhookSecretHash,
        generation: snapshot.generation,
        reservation,
        now,
      });
      return true;
    });
    if (!admitted) return;

    try {
      await input.provider.setWebhook({
        token,
        url: snapshot.webhookUrl,
        secretToken: decryptChannelSecret(snapshot.webhookSecretCiphertext),
        allowWidgetQueries,
      });
    } catch (error) {
      await db.transaction(async (tx) => {
        await recordClaimMutationFailure(tx, {
          providerBotId: event.botId,
          reservation,
          definitePreEffectRejection: isDefinitePreEffectRejection(error),
          errorCode: error instanceof TelegramProviderError ? error.code : "unexpected_provider_error",
          now,
        });
      });
      if (error instanceof TelegramProviderError) throw new AppError("channel_provider_error", 502);
      throw error;
    }

    try {
      await db.transaction(async (tx) => {
        await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, snapshot.storeId)).for("share").limit(1);
        const [attempt] = await tx.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(and(
          scope,
          eq(managedBotAttempts.id, snapshot.attemptId),
          eq(managedBotAttempts.childBotId, event.botId),
          eq(managedBotAttempts.telegramUserId, event.userId),
          isNull(managedBotAttempts.revokedAt),
        )).for("update").limit(1);
        const bot = await lockManagedTargetBot(tx, input.purpose, snapshot.storeId, event.botId);

        const rowMatches =
          !!attempt &&
          !!bot &&
          bot.id === snapshot.botRowId &&
          bot.status !== "revoked" &&
          bot.status !== "suspended" &&
          bot.token === snapshot.currentTokenCiphertext &&
          bot.generation === snapshot.generation &&
          bot.webhookUrl === snapshot.webhookUrl &&
          bot.webhookSecret === snapshot.webhookSecretCiphertext;

        if (!rowMatches) {
          await quarantineStaleClaimCompletion(tx, {
            providerBotId: event.botId,
            reservation,
            errorCode: "stale_refresh_completion",
            now,
          });
          return;
        }

        const completed = await completeClaimMutation(tx, {
          providerBotId: event.botId,
          reservation,
          now,
        });
        if (!completed) {
          await quarantineStaleClaimCompletion(tx, {
            providerBotId: event.botId,
            reservation,
            errorCode: "stale_refresh_claim",
            now,
          });
          return;
        }

        const where = and(
          eq(bots.id, snapshot.botRowId),
          eq(bots.storeId, snapshot.storeId),
          eq(bots.providerBotId, event.botId),
          eq(bots.botTokenCiphertext, snapshot.currentTokenCiphertext),
          eq(bots.webhookUrl, snapshot.webhookUrl),
          eq(bots.webhookSecretCiphertext, snapshot.webhookSecretCiphertext),
          ...(role === "merchant" ? [eq(notificationBots.generation, snapshot.generation)] : []),
        );
        await tx.update(bots).set({ botTokenCiphertext: encryptChannelSecret(token), updatedAt: now })
          .where(where);
      });
    } catch (error) {
      await db.transaction(async (tx) => {
        await recoverClaimAfterCompletionDbFailure(tx, {
          providerBotId: event.botId,
          reservation,
          now,
        });
      });
      throw error;
    }
    return;
  }

  if (event.type === "created") {
    const destination = await db.transaction(async (tx) => {
      // The service message has no request_id. A changed username is only a
      // candidate for the sole live request already proven by the same user.
      // Serialize with authenticated starts for this manager/account.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${manager.botId + ":" + event.userId}, 0))`);
      const eligible = and(scope, gt(managedBotAttempts.expiresAt, now),
        eq(managedBotAttempts.telegramUserId, event.userId),
        isNull(managedBotAttempts.childBotId), notHistoricalRecovery);
      const updateProof = recoveryUpdate
        ? and(isNull(managedBotAttempts.challengeCiphertext), isNotNull(managedBotAttempts.managerStartUpdateId))
        : discoveryCreationUpdate
          ? and(isNotNull(managedBotAttempts.challengeCiphertext), isNotNull(managedBotAttempts.managerStartUpdateId))
          : undefined;
      const exactMatches = await tx.select().from(managedBotAttempts).where(and(
        eligible, sql`split_part(${managedBotAttempts.suggestedUsername}, ':', 1) = ${event.username}`, updateProof,
      )).limit(2);
      if (exactMatches.length > 1) return;
      let candidate = exactMatches[0];
      // A repeated public suggestion is not a unique correlation token.
      // For a previously started, unclaimed attempt with the same actor,
      // require the same fresh proof / explicit selection as an edited name.
      let changedUsername = !candidate;
      if (candidate && discovery && !recoveryUpdate && candidate.challengeCiphertext) {
        const [previous] = await tx.select({ id: managedBotAttempts.id }).from(managedBotAttempts).where(and(
          eq(managedBotAttempts.managerBotId, manager.botId),
          eq(managedBotAttempts.purpose, input.purpose),
          eq(managedBotAttempts.telegramUserId, event.userId),
          sql`${managedBotAttempts.id} <> ${candidate.id}`,
          isNull(managedBotAttempts.childBotId), isNotNull(managedBotAttempts.managerStartUpdateId),
          sql`split_part(${managedBotAttempts.suggestedUsername}, ':', 1) = ${event.username}`,
        )).limit(1);
        if (previous) {
          if (event.createdAt && (event.createdAt.getTime() < Math.floor(candidate.createdAt.getTime() / 1000) * 1000 ||
              event.createdAt > candidate.expiresAt || event.createdAt > now)) return;
          changedUsername = true;
        }
      }
      if (!candidate && (input.purpose === "merchant" || discovery) && (event.createdAt || discoveryCreationUpdate)) {
        // Telegram does not echo request_id. Match only one fresh, owner-proven
        // request; a cancellation does not permanently disable custom usernames.
        const possible = await tx.select().from(managedBotAttempts).where(and(
          eligible, isNotNull(managedBotAttempts.managerStartUpdateId), isNotNull(managedBotAttempts.challengeCiphertext),
        )).limit(2);
        const only = possible[0];
        if (possible.length === 1 && only && freshManagedCreationProof(only.managerStartUpdateId, event.updateId) &&
          (!event.createdAt || (event.createdAt.getTime() >= Math.floor(only.createdAt.getTime() / 1000) * 1000 &&
            event.createdAt <= only.expiresAt && event.createdAt <= now))) candidate = only;
      }
      if (!candidate ||
          !(await activeEnrolledManagedOwner(tx, candidate.storeId, candidate.ownerId)) ||
          (discovery && !(await managedTelegramIdentityMatches(tx, candidate.storeId, candidate.ownerId, event.userId)))) return;

      const [result] = await tx.select({ attempt: managedBotAttempts, locale: stores.defaultLocale })
        .from(managedBotAttempts)
        .innerJoin(stores, eq(stores.id, managedBotAttempts.storeId)).where(and(
          scope,
          eq(managedBotAttempts.id, candidate.id),
          gt(managedBotAttempts.expiresAt, now),
          eq(managedBotAttempts.telegramUserId, event.userId),
          eq(managedBotAttempts.suggestedUsername, candidate.suggestedUsername),
          updateProof, notHistoricalRecovery,
          isNull(managedBotAttempts.childBotId),
        )).for("update", { of: managedBotAttempts }).limit(1);
      const attempt = result?.attempt;
      if (!attempt || !(await unreservedManagedCreationBot(tx, event.botId, event.username, attempt.id))) return;
      if ((recoveryUpdate || discoveryCreationUpdate || changedUsername) &&
          !freshManagedCreationProof(attempt.managerStartUpdateId, event.updateId)) return;
      if (changedUsername && !event.createdAt) {
        // A general update is not proof of creation. Show only a tentative
        // candidate for the owner to explicitly select; no child claim or token.
        if (!attempt.challengeCiphertext || !attempt.managerStartUpdateId) return;
        await tx.update(managedBotAttempts).set({
          managerStartUpdateId: creationCandidateMarker(attempt.managerStartUpdateId, event),
        }).where(eq(managedBotAttempts.id, attempt.id));
        return;
      }
      // Never persist the provisional key as the verified child identity.
      await tx.update(managedBotAttempts).set({
        childBotId: event.botId, suggestedUsername: event.username, challengeCiphertext: null,
        managerStartUpdateId: parseManagedCreationCandidate(attempt.managerStartUpdateId)?.proof ?? attempt.managerStartUpdateId,
      }).where(eq(managedBotAttempts.id, attempt.id));
      return { storeId: attempt.storeId, locale: result.locale };
    }).catch((error: unknown) => {
      if (!isUniqueViolation(error)) throw error;
    });
    if (!destination && discovery) console.info("Managed bot creation not correlated.", { purpose: input.purpose });
    if (destination) {
      const anchor = input.purpose === "storefront" ? "channel-title" : "notifications-title";
      const ar = destination.locale === "ar";
      try {
        const origin = assertAppOrigin(process.env.APP_ORIGIN);
        // A caller without a manager-notice client stays in the default child lane (fail closed).
        await (input.managerNotice ?? input.provider).sendMessage({
          token: manager.token,
          chatId: event.userId,
          text: ar ? "تم إنشاء البوت. ارجع إلى نكمل لإكمال الربط." : "Bot created. Return to Nokmel to finish linking.",
          keyboard: [[{
            text: ar ? "العودة إلى نكمل" : "Back to Nokmel",
            // The query carries the section through the login redirect when the
            // owner has no session; the hash keeps native in-page scrolling for
            // authenticated returns. Both derive from store, locale and purpose.
            // The bot panels moved to the Telegram settings destination in UX-02.
            url: `${origin}/${destination.locale}/app/stores/${destination.storeId}/settings/telegram?return=${input.purpose}#${anchor}`,
          }]],
        });
      } catch (error) {
        if (!(error instanceof TelegramProviderError) && !(error instanceof AppError)) throw error;
        // The creation record is committed and remains resumable in the dashboard.
        console.warn("Managed bot return link could not be sent.");
      }
    }
    return;
  }

  // Fixed categories only. Do not log the command, challenge, sender or store.
  const guide = (reason: string) => ({ reason });
  const pendingMarker = `pending:${event.updateId}:${now.getTime() + START_IN_FLIGHT_LEASE_MS}`;
  const request = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${manager.botId + ":" + event.userId}, 0))`);
    // A deep-link challenge is still required for initial identity binding.
    // A *bare* Start may only resume an already verified owner with exactly
    // one active enrollment and one live creation attempt for this manager.
    // Never use the fallback for an invalid, expired or cancelled challenge.
    let fallbackOwner: { storeId: string; ownerId: string } | undefined;
    if (!event.challenge) {
      if (!event.bare || !event.date || event.date > now) return guide("invalid_or_undated");
      const enrolled = await tx.select({
        storeId: managedBotEnrollments.storeId,
        ownerId: managedBotEnrollments.ownerId,
      }).from(managedBotEnrollments).where(and(
        eq(managedBotEnrollments.status, "active"),
        eq(managedBotEnrollments.telegramUserId, event.userId),
      )).limit(2);
      if (enrolled.length !== 1) return guide("enrollment_not_unique");
      fallbackOwner = enrolled[0];
    }
    const proofScope = event.challenge
      ? eq(managedBotAttempts.challengeHash, hashChannelSecret(event.challenge))
      : and(eq(managedBotAttempts.storeId, fallbackOwner!.storeId),
        eq(managedBotAttempts.ownerId, fallbackOwner!.ownerId),
        or(isNull(managedBotAttempts.telegramUserId), eq(managedBotAttempts.telegramUserId, event.userId)),
        notHistoricalRecovery);
    const candidates = await tx.select({
      id: managedBotAttempts.id,
      storeId: managedBotAttempts.storeId,
      ownerId: managedBotAttempts.ownerId,
    }).from(managedBotAttempts).where(and(
      scope,
      gt(managedBotAttempts.expiresAt, now),
      proofScope,
      isNotNull(managedBotAttempts.challengeCiphertext),
      isNull(managedBotAttempts.childBotId),
    )).limit(2);
    const candidate = candidates[0];
    if (candidates.length !== 1 || !candidate) {
      if (!event.challenge || candidates.length) return guide("attempt_not_unique");
      const [priorAttempt] = await tx.select({
        revoked: managedBotAttempts.revokedAt, expires: managedBotAttempts.expiresAt,
      }).from(managedBotAttempts).where(and(
        eq(managedBotAttempts.managerBotId, manager.botId),
        eq(managedBotAttempts.purpose, input.purpose),
        eq(managedBotAttempts.challengeHash, hashChannelSecret(event.challenge)),
      )).limit(1);
      return guide(!priorAttempt ? "challenge_unknown" : priorAttempt.revoked ? "challenge_cancelled"
        : priorAttempt.expires <= now ? "challenge_expired" : "challenge_consumed");
    }
    if (!(await preProofManagedOwnerEligible(tx, candidate.storeId, candidate.ownerId))) return guide("owner_ineligible");

    const [attempt] = await tx.select({
      attempt: managedBotAttempts,
      name: stores.name,
      locale: stores.defaultLocale,
    }).from(managedBotAttempts)
      .innerJoin(stores, eq(stores.id, managedBotAttempts.storeId))
      .where(and(
        scope,
        eq(managedBotAttempts.id, candidate.id),
        gt(managedBotAttempts.expiresAt, now),
        proofScope,
        isNotNull(managedBotAttempts.challengeCiphertext),
        isNull(managedBotAttempts.childBotId),
      )).for("update", { of: managedBotAttempts }).limit(1);
    if (!attempt ||
        (attempt.attempt.telegramUserId && attempt.attempt.telegramUserId !== event.userId)) return guide("attempt_changed_or_actor_mismatch");
    // Telegram message dates have second precision. Do not let an old bare
    // Start from before this attempt select its replacement after cancellation.
    if (!event.challenge && (!event.date || event.date < attempt.attempt.createdAt)) return guide("stale_or_same_second");

    if (parseManagedCreationCandidate(attempt.attempt.managerStartUpdateId)) return guide("candidate_waiting");
    const prior = parseManagerStartMarker(attempt.attempt.managerStartUpdateId);
    if (prior.kind === "pending" && prior.leaseUntilMs > now.getTime()) return null;
    if ((prior.kind === "sent" || prior.kind === "ambiguous" || prior.kind === "legacy") &&
        prior.updateId === event.updateId) {
      return null;
    }

    const priorRawMarker = attempt.attempt.managerStartUpdateId;
    // Bind the enrollment to the merchant identity proven by this manager's
    // authenticated challenge. A later owner/Telegram identity cannot replace it.
    const [enrollment] = await tx.select().from(managedBotEnrollments).where(and(
      eq(managedBotEnrollments.storeId, candidate.storeId),
      eq(managedBotEnrollments.ownerId, candidate.ownerId),
      eq(managedBotEnrollments.status, "active"),
    )).for("update").limit(1);
    if (priorRawMarker === SWITCH_PENDING) {
      if (!discovery || !event.challenge || !enrollment?.telegramUserId || attempt.attempt.telegramUserId ||
          attempt.attempt.provisionedAt || !(await switchSafe(tx, candidate.storeId, candidate.id, now))) {
        return guide("switch_unavailable");
      }
      if (enrollment.telegramUserId === event.userId) return guide("switch_same_account");
      await tx.update(managedBotEnrollments).set({ telegramUserId: event.userId }).where(and(
        eq(managedBotEnrollments.storeId, candidate.storeId), eq(managedBotEnrollments.ownerId, candidate.ownerId),
        eq(managedBotEnrollments.status, "active"), eq(managedBotEnrollments.telegramUserId, enrollment.telegramUserId),
      ));
    } else if (!enrollment || (enrollment.telegramUserId && enrollment.telegramUserId !== event.userId) ||
        (!event.challenge && enrollment.telegramUserId !== event.userId)) return guide("enrollment_or_actor_mismatch");
    if (!enrollment.telegramUserId) await tx.update(managedBotEnrollments).set({ telegramUserId: event.userId })
      .where(and(eq(managedBotEnrollments.storeId, candidate.storeId), eq(managedBotEnrollments.ownerId, candidate.ownerId), isNull(managedBotEnrollments.telegramUserId)));
    await tx.update(managedBotAttempts).set({
      ...(attempt.attempt.telegramUserId ? {} : {
        telegramUserId: event.userId,
        telegramUsername: event.username,
      }),
      managerStartUpdateId: pendingMarker,
    }).where(eq(managedBotAttempts.id, attempt.attempt.id));
    return { ...attempt, priorRawMarker: priorRawMarker === SWITCH_PENDING ? null : priorRawMarker };
  });
  if (request && "reason" in request) {
    // A private, authenticated manager update requested Start but did not
    // uniquely identify a valid attempt. No store identity or token is shared.
    console.info("Managed bot start needs dashboard continuation.", {
      purpose: input.purpose, reason: request.reason, kind: event.challenge ? "challenge" : event.bare ? "bare" : "malformed",
    });
    const ar = event.locale === "ar";
    try {
      await (input.managerNotice ?? input.provider).sendMessage({
        token: manager.token, chatId: event.userId,
        text: request.reason === "switch_same_account"
          ? (ar ? "اختر الحساب الجديد في Telegram ثم افتح الرابط الجديد من نكمل." : "Select the new Telegram account and open the new link from Nokmel.")
          : discovery && request.reason === "enrollment_or_actor_mismatch" && event.challenge
          ? (ar ? "الحساب مختلف. اختر «استخدام حساب Telegram آخر» في نكمل ثم افتح الرابط الجديد." : "Different account. Choose “Use another Telegram account” in Nokmel and open the new link.")
          : event.challenge
          ? (ar
            ? "إن سبق لك الربط، استخدم حساب Telegram نفسه واضغط /resume هنا. للربط أول مرة أو إذا تعذّر الاستئناف، اختر «تعذّر فتح الإنشاء؟» في نكمل وانسخ أمر الربط إلى هذه المحادثة فقط."
            : "If you linked before, use the same Telegram account and tap /resume here. For first setup or if resume fails, choose “Can’t open creation?” in Nokmel and copy the linking command into this chat only.")
          : (ar
            ? "افتح إعدادات Telegram في نكمل واختر «تعذّر فتح الإنشاء؟». انسخ أمر الربط الحالي وأرسله هنا فقط من حسابك الأصلي. إذا انتهت المحاولة اختر إعادة المحاولة."
            : "In Nokmel’s Telegram settings, choose “Can’t open creation?”. Copy the current linking command and send it here only from your original account. If expired, choose Try again."),
        keyboard: [[{ text: ar ? "العودة إلى نكمل" : "Back to Nokmel", url: assertAppOrigin(process.env.APP_ORIGIN) }]],
      });
    } catch (error) {
      if (!(error instanceof TelegramProviderError) && !(error instanceof AppError)) throw error;
      console.warn("Managed bot start guidance could not be sent.", { purpose: input.purpose });
    }
    return;
  }
  if (!request) return;

  const ar = request.locale === "ar";
  try {
    await input.managerProvider.requestManagedBot({
      token: manager.token,
      chatId: event.userId,
      text: ar
        ? (input.purpose === "merchant" ? "أنشئ مساعدك، ويمكنك تعديل الاسم واسم المستخدم. بعد الإنشاء اضغط العودة إلى نكمل لتأكيد الربط." : "أنشئ بوت متجرك. يمكنك تعديل الاسم والمعرّف المقترحين، ثم عد إلى نكمل لإكمال الربط.")
        : (input.purpose === "merchant" ? "Create your assistant. You can edit its name and username, then return to Nokmel to confirm." : "Create your store bot. You can edit the suggested name and username, then return to Nokmel to finish linking."),
      label: ar ? "إنشاء البوت" : "Create bot",
      requestId: Buffer.from(request.attempt.id.slice(0, 8), "hex").readInt32BE(),
      suggestedName: input.purpose === "merchant"
        ? `${Array.from(request.name.trim()).slice(0, 39).join("").trim()} AgentBot`
        : Array.from(request.name).slice(0, 48).join(""),
      suggestedUsername: creationUsername(request.attempt.suggestedUsername),
    });
    console.info("Managed bot creation request sent.", { purpose: input.purpose, kind: event.challenge ? "challenge" : "verified-resume" });
    await db.update(managedBotAttempts).set({
      managerStartUpdateId: `sent:${event.updateId}`,
    }).where(and(
      eq(managedBotAttempts.id, request.attempt.id),
      eq(managedBotAttempts.managerStartUpdateId, pendingMarker),
    ));
  } catch (error) {
    // Definite pre-effect rejections restore the prior marker so Telegram can retry
    // safely; ambiguous/timeout failures leave an `ambiguous:` marker so a retry of
    // the same update_id does not re-emit blindly while explicit retries remain safe.
    await db.update(managedBotAttempts).set({
      managerStartUpdateId: isDefinitePreEffectRejection(error)
        ? request.priorRawMarker
        : `ambiguous:${event.updateId}`,
    }).where(and(
      eq(managedBotAttempts.id, request.attempt.id),
      eq(managedBotAttempts.managerStartUpdateId, pendingMarker),
    ));
    if (error instanceof TelegramProviderError) throw new AppError("channel_provider_error", 502);
    throw error;
  }
}

