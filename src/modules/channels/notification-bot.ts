import { isManagerChildRow, isManagerIdentity } from "./manager-identities";
import { allowsStagingManagedOwner, hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { activeEnrolledManagedOwner, lockManagedBinding, assertManagedConfirmation } from "./managed-bot-binding";
import { randomUUID } from "node:crypto";
import { CANCELLED_MANAGED_PREFIX } from "./historical-managed-recovery";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database, Executor, Transaction } from "@/db/types";
import {
  managedBotAttempts,
  notificationBotAttempts,
  notificationBots,
  operationKeys,
  stores,
  type NotificationBot,
  type NotificationBotAttempt,
} from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  isMerchantWriter,
  type Principal,
} from "../identity";
import {
  activateMerchantTargetTx,
  deactivateMerchantTargetTx,
} from "../notifications";
import {
  claimOperation,
  findOperation,
  lockOperation,
  recordOperation,
  updateOperation,
} from "../operations";
import { isUniqueViolation } from "@/shared/postgres-errors";
import {
  decryptChannelSecret,
  encryptChannelSecret,
  generateChannelSecret,
  hashChannelSecret,
} from "./secret-box";
import { loadMerchantNotificationRecipient } from "./merchant-notification-recipient";
import {
  admitClaimMutation,
  completeClaimMutation,
  handleClaimOnRowRewriteOrDisconnect,
  prepareTargetRowClaim,
  isDefinitePreEffectRejection,
  quarantineStaleClaimCompletion,
  recordClaimMutationFailure,
  recoverClaimAfterCompletionDbFailure,
  releaseReservedClaimBeforeMutation,
  reserveProviderBotClaim,
  type ClaimReservation,
} from "./provider-bot-claim";
import { TelegramProviderError, type TelegramProvider } from "./telegram-provider";
import {
  assertAppOrigin,
  assertBotToken,
  assertLinkToken,
  LINK_ATTEMPT_TTL_MS,
} from "./validation";

export type NotificationAttemptState =
  | "awaiting_telegram"
  | "candidate_recorded"
  | "confirmed"
  | "expired"
  | "ambiguous"
  | "superseded";

export type NotificationBotView = {
  bot: {
    id: string;
    status: "linking" | "active" | "revoked";
    generation: number;
    botUsername: string | null;
    providerBotId: string | null;
    linkedTelegramUsername: string | null;
    activatedAt: Date | null;
    lastTestAt: Date | null;
    lastTestStatus: string | null;
    lastTestErrorCode: string | null;
  } | null;
  attempt: {
    id: string;
    state: NotificationAttemptState;
    expiresAt: Date;
    deepLink: string | null;
    candidate: {
      username: string | null;
      displayName: string | null;
      telegramUserId: string;
    } | null;
  } | null;
};

export type StartedNotificationBot = {
  botId: string;
  attemptId: string;
  botUsername: string;
  state: NotificationAttemptState;
  generation: number;
  expiresAt: Date;
  deepLink: string | null;
  replayed: boolean;
};

export type NotificationBotTestResult = {
  status: "sent" | "failed" | "unknown";
  errorCode: string | null;
  testedAt: Date | null;
  replayed: boolean;
};

function effectiveAttemptState(
  attempt: NotificationBotAttempt,
  now: Date,
): NotificationAttemptState {
  if (
    (attempt.state === "awaiting_telegram" || attempt.state === "candidate_recorded") &&
    attempt.expiresAt.getTime() <= now.getTime()
  ) {
    return "expired";
  }
  return attempt.state;
}

function deepLinkFor(
  bot: NotificationBot,
  attempt: NotificationBotAttempt,
): string | null {
  if (isManagerChildRow(bot) || !bot.botUsername || !attempt.secretCiphertext) return null;
  if (attempt.state !== "awaiting_telegram" && attempt.state !== "candidate_recorded") {
    return null;
  }
  try {
    const secret = decryptChannelSecret(attempt.secretCiphertext);
    assertLinkToken(secret);
    return `https://t.me/${bot.botUsername}?start=${secret}`;
  } catch {
    return null;
  }
}

function attemptView(
  attempt: NotificationBotAttempt | null,
  bot: NotificationBot,
  now: Date,
  canManageLink: boolean,
): NotificationBotView["attempt"] {
  if (!attempt) return null;
  return {
    id: attempt.id,
    state: effectiveAttemptState(attempt, now),
    expiresAt: attempt.expiresAt,
    deepLink: canManageLink ? deepLinkFor(bot, attempt) : null,
    candidate:
      canManageLink && attempt.candidateTelegramUserId && attempt.candidateChatId
        ? {
            telegramUserId: attempt.candidateTelegramUserId,
            username: attempt.candidateUsername,
            displayName: attempt.candidateDisplayName,
          }
        : null,
  };
}

export async function loadNotificationBot(
  executor: Executor,
  storeId: string,
): Promise<NotificationBot | null> {
  const [bot] = await executor
    .select()
    .from(notificationBots)
    .where(
      and(
        eq(notificationBots.storeId, storeId),
        eq(notificationBots.provider, "telegram"),
      ),
    )
    .limit(1);
  return bot ?? null;
}

export async function loadNotificationBotForTarget(
  executor: Executor,
  input: { storeId: string; botId: string; generation: number },
): Promise<NotificationBot | null> {
  const [bot] = await executor
    .select()
    .from(notificationBots)
    .where(
      and(
        eq(notificationBots.id, input.botId),
        eq(notificationBots.storeId, input.storeId),
        eq(notificationBots.provider, "telegram"),
        eq(notificationBots.status, "active"),
        eq(notificationBots.generation, input.generation),
      ),
    )
    .limit(1);
  return bot ?? null;
}

export function notificationBotToken(bot: NotificationBot): string {
  if (isManagerChildRow(bot)) throw new AppError("notification_bot_taken", 409);
  return decryptChannelSecret(bot.botTokenCiphertext);
}

export function notificationBotWebhookSecret(bot: NotificationBot): string {
  return decryptChannelSecret(bot.webhookSecretCiphertext);
}

async function botView(
  executor: Executor,
  storeId: string,
  now: Date,
  canManageLink: boolean,
): Promise<NotificationBotView> {
  const bot = await loadNotificationBot(executor, storeId);
  if (!bot) return { bot: null, attempt: null };
  const [attempt] = await executor
    .select()
    .from(notificationBotAttempts)
    .where(eq(notificationBotAttempts.botId, bot.id))
    .orderBy(desc(notificationBotAttempts.createdAt), desc(notificationBotAttempts.id))
    .limit(1);
  return {
    bot: {
      id: bot.id,
      status: bot.status,
      generation: bot.generation,
      botUsername: isManagerChildRow(bot) ? null : bot.botUsername,
      providerBotId: bot.providerBotId,
      linkedTelegramUsername: bot.linkedTelegramUsername,
      activatedAt: bot.activatedAt,
      lastTestAt: bot.lastTestAt,
      lastTestStatus: bot.lastTestStatus,
      lastTestErrorCode: bot.lastTestErrorCode,
    },
    attempt: attemptView(attempt ?? null, bot, now, canManageLink),
  };
}

export async function getNotificationBotStatus(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  now = new Date(),
): Promise<NotificationBotView> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  return botView(db, storeId, now, isMerchantWriter(access.role));
}

// Read-only continuation for the original, still-authorized managed owner.
// The general overview intentionally never includes pairing secrets.
export async function resumeManagedNotificationLink(
  db: Database, actor: Principal, storeId: string, attemptIdValue: unknown, now = new Date(),
): Promise<string> {
  const attemptId = assertUuid(attemptIdValue, "attemptId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  if (access.role !== "owner") throw new AppError("forbidden", 403);
  return db.transaction(async (tx) => {
    const [store] = await tx.select({ status: stores.status }).from(stores)
      .where(eq(stores.id, storeId)).for("share").limit(1);
    if (!store || store.status === "suspended") throw new AppError("forbidden", 403);
    const bot = await loadNotificationBot(tx, storeId);
    if (!bot || bot.status !== "linking" || !bot.providerVerifiedAt) throw new AppError("conflict", 409);
    const [attempt] = await tx.select().from(notificationBotAttempts)
      .where(eq(notificationBotAttempts.botId, bot.id))
      .orderBy(desc(notificationBotAttempts.createdAt), desc(notificationBotAttempts.id)).limit(1);
    if (!attempt || attempt.id !== attemptId || !attempt.managedProvisioningId ||
        effectiveAttemptState(attempt, now) !== "awaiting_telegram") {
      throw new AppError("conflict", 409);
    }
    await assertManagedConfirmation(tx, attempt.managedProvisioningId, storeId, actor.userId);
    const link = deepLinkFor(bot, attempt);
    if (!link) throw new AppError("conflict", 409);
    return link;
  });
}

async function lockActiveStore(tx: Transaction, storeId: string) {
  const [store] = await tx
    .select({ id: stores.id, status: stores.status, locale: stores.defaultLocale })
    .from(stores)
    .where(eq(stores.id, storeId))
    .for("share")
    .limit(1);
  if (!store) throw new AppError("not_found", 404);
  if (store.status === "suspended") throw new AppError("store_suspended", 403);
  return store;
}

export async function startNotificationBotLink(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    botToken: unknown;
    operationKey: unknown;
    appOrigin: unknown;
    provider: TelegramProvider;
    rotate?: boolean;
    now?: Date;
    managedProvisioningId?: string;
    ensureOwnerOnly?: () => Promise<void>;
    recoverExactConfig?: boolean;
  },
): Promise<StartedNotificationBot> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const botToken = assertBotToken(input.botToken);
  if (isManagerIdentity(botToken.split(":")[0])) throw new AppError("notification_bot_taken", 409);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const appOrigin = assertAppOrigin(input.appOrigin);
  const stage = hasStageManagedPolicy();
  if (stage && (!actor || !input.managedProvisioningId || !allowsStagingManagedOwner(storeId, actor.userId) ||
      appOrigin !== stagingManagedEnrollment()?.origin || input.rotate)) throw new AppError("forbidden", 403);
  const now = input.now ?? new Date();
  const rotate = input.rotate === true;
  const operation = `notifications.bot.link:${access.storeId}`;

  type Prepared = {
    bot: NotificationBot;
    attempt: NotificationBotAttempt;
    replayed: boolean;
  };

  const managedInput = input.managedProvisioningId && {
    id: input.managedProvisioningId, storeId, ownerId: actor!.userId, purpose: "merchant" as const, now,
  };
  const prepared = await db.transaction(async (tx): Promise<Prepared> => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existingOperation = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existingOperation) {
      const botId = typeof existingOperation.botId === "string" ? existingOperation.botId : "";
      const attemptId =
        typeof existingOperation.attemptId === "string" ? existingOperation.attemptId : "";
      const [bot] = await tx
        .select()
        .from(notificationBots)
        .where(
          and(
            eq(notificationBots.id, botId),
            eq(notificationBots.storeId, access.storeId),
          ),
        )
        .limit(1);
      const [attempt] = await tx
        .select()
        .from(notificationBotAttempts)
        .where(
          and(
            eq(notificationBotAttempts.id, attemptId),
            eq(notificationBotAttempts.botId, botId),
            eq(notificationBotAttempts.storeId, access.storeId),
          ),
        )
        .limit(1);
      if (!bot || !attempt) throw new AppError("conflict", 409);
      if (isManagerIdentity(bot.providerBotId, bot.botUsername)) throw new AppError("notification_bot_taken", 409);
      return { bot, attempt, replayed: true };
    }

    await lockActiveStore(tx, access.storeId);
    const managed = managedInput ? await lockManagedBinding(tx, managedInput) : null;
    if (managed && managed.botId !== botToken.split(":")[0]) {
      throw new AppError("channel_provider_error", 502);
    }

    const [existingBot] = await tx
      .select()
      .from(notificationBots)
      .where(
        and(
          eq(notificationBots.storeId, access.storeId),
          eq(notificationBots.provider, "telegram"),
        ),
      )
      .for("update")
      .limit(1);

    if (existingBot?.status === "active" && !rotate) {
      throw new AppError("notification_bot_already_active", 409);
    }

    const botId = existingBot?.id ?? randomUUID();
    const expectedWebhookUrl = `${appOrigin}/api/channels/notification/telegram/${botId}/webhook`;
    if (stage && (!managed || (existingBot && (existingBot.providerBotId !== managed.botId ||
        existingBot.webhookUrl !== expectedWebhookUrl || existingBot.status !== "linking")))) throw new AppError("conflict", 409);
    const { reuseExistingWebhookConfig } = await prepareTargetRowClaim(tx, {
      role: "merchant",
      storeId: access.storeId,
      existingRow: existingBot,
      expectedWebhookUrl,
      incomingBotId: botToken.split(":")[0] ?? null,
      allowWidgetQueries: false,
      allowExactConfigRecovery: Boolean(input.managedProvisioningId || input.recoverExactConfig),
      rotate,
      reason: rotate ? "rotated" : "superseded_linking",
      now,
    });

    const generation = existingBot
      ? existingBot.status === "linking" && !rotate
        ? existingBot.generation
        : existingBot.generation + 1
      : 1;
    let webhookUrl = expectedWebhookUrl;
    let webhookSecretHash: string;
    let webhookSecretCiphertext: string;
    if (reuseExistingWebhookConfig && existingBot) {
      webhookUrl = existingBot.webhookUrl;
      webhookSecretHash = existingBot.webhookSecretHash;
      webhookSecretCiphertext = existingBot.webhookSecretCiphertext;
    } else {
      const webhookSecret = generateChannelSecret();
      webhookSecretHash = hashChannelSecret(webhookSecret);
      webhookSecretCiphertext = encryptChannelSecret(webhookSecret);
    }
    const botTokenCiphertext = encryptChannelSecret(botToken);

    let bot: NotificationBot;
    if (existingBot) {
      const [updated] = await tx
        .update(notificationBots)
        .set({
          status: "linking",
          generation,
          ...(stage ? {} : { providerBotId: reuseExistingWebhookConfig ? existingBot.providerBotId : null }),
          botUsername: reuseExistingWebhookConfig ? existingBot.botUsername : null,
          botTokenCiphertext,
          webhookSecretHash,
          webhookSecretCiphertext,
          webhookUrl,
          linkedTelegramUserId: null,
          linkedTelegramChatId: null,
          linkedTelegramUsername: null,
          providerVerifiedAt: null,
          activatedAt: null,
          lastTestAt: null,
          lastTestStatus: null,
          lastTestErrorCode: null,
          updatedAt: now,
        })
        .where(eq(notificationBots.id, existingBot.id))
        .returning();
      bot = updated;
    } else {
      const [created] = await tx
        .insert(notificationBots)
        .values({
          id: botId,
          storeId: access.storeId,
          provider: "telegram",
          status: "linking",
          ...(stage && managed ? { providerBotId: managed.botId } : {}),
          generation,
          botTokenCiphertext,
          webhookSecretHash,
          webhookSecretCiphertext,
          webhookUrl,
          createdByUserId: actor!.userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      bot = created;
    }

    await deactivateMerchantTargetTx(tx, { storeId: access.storeId, now });

    await tx
      .update(notificationBotAttempts)
      .set({ state: "superseded", secretCiphertext: null, updatedAt: now })
      .where(
        and(
          eq(notificationBotAttempts.botId, bot.id),
          inArray(notificationBotAttempts.state, ["awaiting_telegram", "candidate_recorded"]),
        ),
      );

    const attemptSecret = generateChannelSecret();
    const [attempt] = await tx
      .insert(notificationBotAttempts)
      .values({
        storeId: access.storeId,
        botId: bot.id,
        secretHash: hashChannelSecret(attemptSecret),
        secretCiphertext: encryptChannelSecret(attemptSecret),
        state: "awaiting_telegram",
        managedProvisioningId: input.managedProvisioningId,
        expectedTelegramUserId: managed?.telegramUserId,
        expiresAt: new Date(now.getTime() + LINK_ATTEMPT_TTL_MS),
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      {
        botId: bot.id,
        attemptId: attempt.id,
        storeId: access.storeId,
        generation,
      },
      now,
    );
    return { bot, attempt, replayed: false };
  });

  if (prepared.replayed) {
    const state = effectiveAttemptState(prepared.attempt, now);
    if (state === "expired") {
      await db
        .update(notificationBotAttempts)
        .set({ state: "expired", secretCiphertext: null, updatedAt: now })
        .where(
          and(
            eq(notificationBotAttempts.id, prepared.attempt.id),
            inArray(notificationBotAttempts.state, ["awaiting_telegram", "candidate_recorded"]),
          ),
        );
      throw new AppError("notification_bot_link_expired", 409);
    }
    if (prepared.attempt.state === "confirmed") {
      throw new AppError("notification_bot_already_active", 409);
    }
    if (prepared.attempt.state === "ambiguous") {
      throw new AppError("notification_bot_link_ambiguous", 409);
    }
    if (prepared.attempt.state !== "awaiting_telegram") throw new AppError("conflict", 409);
  }

  let currentBot = prepared.bot;
  let currentAttempt = prepared.attempt;

  if (!currentBot.providerVerifiedAt) {
    const token = managedInput ? botToken : notificationBotToken(currentBot);
    if (isManagerIdentity(token.split(":")[0])) throw new AppError("notification_bot_taken", 409);
    const webhookSecret = notificationBotWebhookSecret(currentBot);
    let providerBot: { id: string; username: string };
    try {
      providerBot = await input.provider.getMe({ token });
      if (input.managedProvisioningId && providerBot.id !== botToken.split(":")[0]) {
        throw new AppError("channel_provider_error", 502);
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof TelegramProviderError) {
        throw new AppError("notification_provider_error", 502);
      }
      throw error;
    }

    // Reserve the verified provider identity globally before any external webhook
    // check or configuration.
    let reservation: ClaimReservation;
    try {
      reservation = await db.transaction(async (tx) => {
        if (managedInput) await lockManagedBinding(tx, { ...managedInput, now: input.now ?? new Date() });
        return reserveProviderBotClaim(tx, {
          role: "merchant",
          rowId: currentBot.id,
          storeId: currentBot.storeId,
          preboundProviderIdentity: stage,
          providerBotId: providerBot.id,
          botUsername: providerBot.username,
          webhookUrl: currentBot.webhookUrl,
          webhookSecretHash: currentBot.webhookSecretHash,
          allowWidgetQueries: false,
          generation: currentBot.generation,
          now,
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("notification_bot_taken", 409);
      throw error;
    }

    try {
      const previousUrl = await input.provider.getWebhookUrl({ token });
      if (previousUrl && previousUrl !== currentBot.webhookUrl) {
        throw new AppError("notification_webhook_conflict", 409);
      }
    } catch (error) {
      const errorCode =
        error instanceof AppError
          ? error.code
          : error instanceof TelegramProviderError
            ? error.code
            : "provider_error";
      await db.transaction(async (tx) => {
        await releaseReservedClaimBeforeMutation(tx, {
          role: "merchant",
          rowId: currentBot.id,
          storeId: currentBot.storeId,
          providerBotId: providerBot.id,
          webhookSecretHash: currentBot.webhookSecretHash,
          reservation,
          errorCode,
          clearOwnBotId: !stage,
          now,
        });
      });
      if (error instanceof AppError) throw error;
      if (error instanceof TelegramProviderError) {
        throw new AppError("notification_provider_error", 502);
      }
      throw error;
    }

    await db.transaction(async (tx) => {
      if (managedInput) await lockManagedBinding(tx, { ...managedInput, now: input.now ?? new Date() });
      await admitClaimMutation(tx, {
        role: "merchant",
        rowId: currentBot.id,
        storeId: currentBot.storeId,
        providerBotId: providerBot.id,
        webhookUrl: currentBot.webhookUrl,
        webhookSecretHash: currentBot.webhookSecretHash,
        generation: currentBot.generation,
        reservation,
        now,
      });
    });

    try {
      // Restriction is a provider mutation: only do it after global bot identity
      // reservation and admission, never on a competing store/role claim.
      if (managedInput && input.ensureOwnerOnly) await input.ensureOwnerOnly();
      await input.provider.setWebhook({
        token,
        url: currentBot.webhookUrl,
        secretToken: webhookSecret,
      });
    } catch (error) {
      const definitePreEffectRejection = isDefinitePreEffectRejection(error);
      const errorCode = error instanceof TelegramProviderError ? error.code : "internal";
      await db.transaction(async (tx) => {
        await recordClaimMutationFailure(tx, {
          providerBotId: providerBot.id,
          reservation,
          definitePreEffectRejection,
          errorCode,
          now,
        });
      });
      if (error instanceof AppError) throw error;
      if (error instanceof TelegramProviderError) {
        throw new AppError("notification_provider_error", 502);
      }
      throw error;
    }

    try {
      const completionOutcome = await db.transaction(async (tx) => {
        if (managedInput) await lockManagedBinding(tx, { ...managedInput, now: input.now ?? new Date() });
        const [bot] = await tx
          .select()
          .from(notificationBots)
          .where(eq(notificationBots.id, currentBot.id))
          .for("update")
          .limit(1);
        const [attempt] = await tx
          .select()
          .from(notificationBotAttempts)
          .where(eq(notificationBotAttempts.id, currentAttempt.id))
          .for("update")
          .limit(1);
        const claimCompleted = await completeClaimMutation(tx, {
          providerBotId: providerBot.id,
          reservation,
          now,
        });
        if (
          !claimCompleted ||
          !attempt ||
          !bot ||
          bot.webhookSecretHash !== currentBot.webhookSecretHash ||
          bot.generation !== currentBot.generation ||
          bot.providerBotId !== providerBot.id
        ) {
          await quarantineStaleClaimCompletion(tx, {
            providerBotId: providerBot.id,
            reservation,
            errorCode: "stale_completion",
            now,
          });
          return "conflict" as const;
        }
        if (bot.providerVerifiedAt || attempt.state !== "awaiting_telegram") {
          return "done" as const;
        }
        if (attempt.expiresAt.getTime() <= now.getTime()) {
          await tx
            .update(notificationBotAttempts)
            .set({ state: "expired", secretCiphertext: null, updatedAt: now })
            .where(eq(notificationBotAttempts.id, attempt.id));
          return "expired" as const;
        }
        await tx
          .update(notificationBots)
          .set({
            providerVerifiedAt: now,
            ...(managedInput ? { botTokenCiphertext: encryptChannelSecret(token) } : {}),
            updatedAt: now,
          })
          .where(eq(notificationBots.id, bot.id));
        if (managedInput) {
          await tx.update(managedBotAttempts).set({ provisionedAt: now })
            .where(eq(managedBotAttempts.id, managedInput.id));
        }
        return "done" as const;
      });
      if (completionOutcome === "conflict") throw new AppError("conflict", 409);
      if (completionOutcome === "expired") throw new AppError("notification_bot_link_expired", 409);
    } catch (error) {
      if (!(error instanceof AppError)) {
        await db.transaction(async (tx) => {
          await recoverClaimAfterCompletionDbFailure(tx, {
            providerBotId: providerBot.id,
            reservation,
            now,
          });
        }).catch(() => {});
      }
      if (isUniqueViolation(error)) throw new AppError("notification_bot_taken", 409);
      throw error;
    }

    const [bot] = await db
      .select()
      .from(notificationBots)
      .where(eq(notificationBots.id, currentBot.id))
      .limit(1);
    const [attempt] = await db
      .select()
      .from(notificationBotAttempts)
      .where(eq(notificationBotAttempts.id, currentAttempt.id))
      .limit(1);
    if (bot) currentBot = bot;
    if (attempt) currentAttempt = attempt;
  }

  return {
    botId: currentBot.id,
    attemptId: currentAttempt.id,
    botUsername: currentBot.botUsername ?? "",
    state: effectiveAttemptState(currentAttempt, now),
    generation: currentBot.generation,
    expiresAt: currentAttempt.expiresAt,
    deepLink: deepLinkFor(currentBot, currentAttempt),
    replayed: prepared.replayed,
  };
}

export async function rotateNotificationBot(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    botToken: unknown;
    operationKey: unknown;
    appOrigin: unknown;
    provider: TelegramProvider;
    now?: Date;
  },
): Promise<StartedNotificationBot> {
  return startNotificationBotLink(db, actor, { ...input, rotate: true });
}

export async function confirmNotificationBotLink(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    botId: unknown;
    attemptId: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<{ status: NotificationBotView; replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const botId = assertUuid(input.botId, "botId");
  const attemptId = assertUuid(input.attemptId, "attemptId");
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const now = input.now ?? new Date();
  const operation = `notifications.bot.confirm:${access.storeId}`;

  const outcome = await db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      if (existing.botId !== botId || existing.attemptId !== attemptId) {
        throw new AppError("conflict", 409);
      }
      return { replayed: true as const, expired: false as const };
    }

    await lockActiveStore(tx, access.storeId);

    const [bot] = await tx
      .select()
      .from(notificationBots)
      .where(
        and(
          eq(notificationBots.id, botId),
          eq(notificationBots.storeId, access.storeId),
          eq(notificationBots.provider, "telegram"),
        ),
      )
      .for("update")
      .limit(1);
    if (!bot) throw new AppError("not_found", 404);

    const [attempt] = await tx
      .select()
      .from(notificationBotAttempts)
      .where(
        and(
          eq(notificationBotAttempts.id, attemptId),
          eq(notificationBotAttempts.botId, bot.id),
          eq(notificationBotAttempts.storeId, access.storeId),
        ),
      )
      .for("update")
      .limit(1);
    if (!attempt) throw new AppError("not_found", 404);

    await assertManagedConfirmation(tx, attempt.managedProvisioningId, storeId, actor!.userId);
    if (isManagerIdentity(bot.providerBotId, bot.botUsername)) throw new AppError("notification_bot_taken", 409);
    if (attempt.state === "confirmed") {
      return { replayed: true as const, expired: false as const };
    }
    if (bot.status === "active") {
      throw new AppError("notification_bot_already_active", 409);
    }
    if (attempt.state === "ambiguous") {
      throw new AppError("notification_bot_link_ambiguous", 409);
    }
    if (attempt.state === "expired" || attempt.state === "superseded") {
      throw new AppError("notification_bot_link_expired", 409);
    }
    if (attempt.expiresAt.getTime() <= now.getTime()) {
      await tx
        .update(notificationBotAttempts)
        .set({ state: "expired", secretCiphertext: null, updatedAt: now })
        .where(eq(notificationBotAttempts.id, attempt.id));
      return { replayed: false as const, expired: true as const };
    }
    if (
      attempt.state !== "candidate_recorded" ||
      !attempt.candidateTelegramUserId ||
      !attempt.candidateChatId
    ) {
      throw new AppError("notification_bot_link_pending", 409);
    }
    if (!bot.providerVerifiedAt || !bot.providerBotId || !bot.botUsername) {
      throw new AppError("notification_bot_link_pending", 409);
    }

    await tx
      .update(notificationBotAttempts)
      .set({
        state: "confirmed",
        secretCiphertext: null,
        confirmedByUserId: actor!.userId,
        confirmedAt: now,
        updatedAt: now,
      })
      .where(eq(notificationBotAttempts.id, attempt.id));

    await tx
      .update(notificationBots)
      .set({
        status: "active",
        linkedTelegramUserId: attempt.candidateTelegramUserId,
        linkedTelegramChatId: attempt.candidateChatId,
        linkedTelegramUsername: attempt.candidateUsername,
        activatedAt: now,
        updatedAt: now,
      })
      .where(eq(notificationBots.id, bot.id));

    await activateMerchantTargetTx(tx, {
      storeId: access.storeId,
      botId: bot.id,
      generation: bot.generation,
      now,
    });

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      {
        botId: bot.id,
        attemptId: attempt.id,
        storeId: access.storeId,
        generation: bot.generation,
      },
      now,
    );
    return { replayed: false as const, expired: false as const };
  });

  if (outcome.expired) throw new AppError("notification_bot_link_expired", 409);
  return {
    status: await botView(db, storeId, now, isMerchantWriter(access.role)),
    replayed: outcome.replayed,
  };
}

export async function disconnectNotificationBot(
  db: Database,
  actor: Principal | null,
  input: { storeId: unknown; operationKey: unknown; now?: Date; expected?: { botId: unknown; generation: unknown; status: unknown } },
): Promise<{ disconnected: boolean; replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const now = input.now ?? new Date();
  const operation = `notifications.bot.disconnect:${access.storeId}`;

  const result = await db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) return { replayed: true as const };
    await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, access.storeId)).for("update").limit(1);
    await lockActiveStore(tx, access.storeId);

    const managed = await tx.select().from(managedBotAttempts).where(and(
      eq(managedBotAttempts.storeId, access.storeId), eq(managedBotAttempts.purpose, "merchant"),
      isNull(managedBotAttempts.revokedAt),
    )).for("update");
    const [bot] = await tx
      .select()
      .from(notificationBots)
      .where(
        and(
          eq(notificationBots.storeId, access.storeId),
          eq(notificationBots.provider, "telegram"),
        ),
      )
      .for("update")
      .limit(1);
    if (!bot) throw new AppError("not_found", 404);
    if (input.expected && (input.expected.botId !== bot.id || input.expected.generation !== bot.generation ||
        input.expected.status !== bot.status)) throw new AppError("conflict", 409);
    if (bot.status === "revoked" && !bot.providerBotId) {
      await recordOperation(tx, actor!.userId, operation, operationKey, { botId: bot.id, storeId: access.storeId }, now);
      return { replayed: false as const };
    }
    // A manually rotated current bot is not the older managed child.
    // Preserve that separate, unrevoked recovery proof for the legacy path.
    const [latest] = await tx.select({ managedId: notificationBotAttempts.managedProvisioningId })
      .from(notificationBotAttempts).where(eq(notificationBotAttempts.botId, bot.id))
      .orderBy(desc(notificationBotAttempts.createdAt), desc(notificationBotAttempts.id)).limit(1);
    const matching = managed.filter(row => row.id === latest?.managedId || (bot.providerBotId && row.childBotId === bot.providerBotId));
    if (matching.length && !(await activeEnrolledManagedOwner(tx, access.storeId, actor!.userId))) {
      throw new AppError("forbidden", 403);
    }
    for (const attempt of matching) {
      await tx.update(managedBotAttempts).set({
        revokedAt: now, challengeCiphertext: null,
        managerStartUpdateId: CANCELLED_MANAGED_PREFIX + (attempt.managerStartUpdateId ?? ""),
      }).where(eq(managedBotAttempts.id, attempt.id));
    }


    await clearNotificationBotTx(tx, access.storeId, bot, now);

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      { botId: bot.id, storeId: access.storeId },
      now,
    );
    return { replayed: false as const };
  });
  return { disconnected: true, replayed: result.replayed };
}

/** Shared transactional local teardown; never calls Telegram or deletes history. */
export async function clearNotificationBotTx(tx: Transaction, storeId: string,
  bot: { id: string; providerBotId: string | null }, now: Date) {
    await handleClaimOnRowRewriteOrDisconnect(tx, {
      role: "merchant",
      storeId,
      rowId: bot.id,
      existingProviderBotId: bot.providerBotId,
      incomingBotId: null,
      reason: "disconnected",
      now,
    });

    const revokedWebhookSecret = generateChannelSecret();
    await tx
      .update(notificationBots)
      .set({
        status: "revoked",
        providerBotId: null,
        botUsername: null,
        botTokenCiphertext: encryptChannelSecret(generateChannelSecret()),
        webhookSecretHash: hashChannelSecret(revokedWebhookSecret),
        webhookSecretCiphertext: encryptChannelSecret(revokedWebhookSecret),
        linkedTelegramUserId: null,
        linkedTelegramChatId: null,
        linkedTelegramUsername: null,
        providerVerifiedAt: null,
        activatedAt: null,
        lastTestAt: null,
        lastTestStatus: null,
        lastTestErrorCode: null,
        updatedAt: now,
      })
      .where(eq(notificationBots.id, bot.id));

    await tx
      .update(notificationBotAttempts)
      .set({ state: "superseded", secretCiphertext: null, updatedAt: now })
      .where(
        and(
          eq(notificationBotAttempts.botId, bot.id),
          inArray(notificationBotAttempts.state, ["awaiting_telegram", "candidate_recorded"]),
        ),
      );

    await deactivateMerchantTargetTx(tx, { storeId, now });

}

export async function testNotificationBot(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    operationKey: unknown;
    provider: TelegramProvider;
    now?: Date;
  },
): Promise<NotificationBotTestResult> {
  const storeId = assertUuid(input.storeId, "storeId");
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  if (!actor || !allowsStagingManagedOwner(storeId, actor.userId)) throw new AppError("forbidden", 403);
  const operation = `notifications.bot.test:${access.storeId}`;

  type PreparedTest =
    | { kind: "replay"; result: NotificationBotTestResult }
    | {
        kind: "send";
        botId: string;
        providerBotId: string;
        generation: number;
        activatedAt: Date;
        testSeq: number;
        token: string;
        chatId: string;
        locale: string;
        testedAt: Date;
      };

  const prepared = await db.transaction(async (tx): Promise<PreparedTest> => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      // Preserve persisted original timestamp on replay; never invent one for
      // legacy operation records that did not store `testedAt`.
      const parsedMs =
        typeof existing.testedAt === "string" ? Date.parse(existing.testedAt) : Number.NaN;
      const testedAt = Number.isNaN(parsedMs) ? null : new Date(parsedMs);
      if (existing.status === "sending") {
        return {
          kind: "replay",
          result: {
            status: "unknown",
            errorCode: "in_progress",
            testedAt,
            replayed: true,
          },
        };
      }
      const replayStatus: NotificationBotTestResult["status"] =
        existing.status === "sent" || existing.status === "unknown"
          ? existing.status
          : "failed";
      return {
        kind: "replay",
        result: {
          status: replayStatus,
          errorCode: typeof existing.errorCode === "string" ? existing.errorCode : null,
          testedAt,
          replayed: true,
        },
      };
    }

    const store = await lockActiveStore(tx, storeId);

    const [bot] = await tx
      .select()
      .from(notificationBots)
      .where(
        and(
          eq(notificationBots.storeId, storeId),
          eq(notificationBots.provider, "telegram"),
        ),
      )
      .for("update")
      .limit(1);
    if (
      !bot ||
      bot.status !== "active" ||
      !bot.linkedTelegramChatId ||
      !bot.botUsername
    ) {
      throw new AppError("notification_bot_inactive", 409);
    }

    // Verify current recipient authorization before claiming the operation so
    // denied callers never leave an unresolved "sending" operation record.
    const recipient = await loadMerchantNotificationRecipient(tx, {
      storeId,
      botId: bot.id,
      generation: bot.generation,
      purpose: "test",
      ownerUserId: actor!.userId,
    });
    if (!recipient) throw new AppError("notification_bot_inactive", 409);

    // Derive monotonic admission sequence and timestamp from prior test
    // operations (never `notificationBots.updatedAt`), so delayed completions
    // or unrelated writes can never regress ordering.
    const admittedTests = await tx
      .select({ result: operationKeys.result })
      .from(operationKeys)
      .where(
        and(
          eq(operationKeys.operation, operation),
          sql`${operationKeys.result}->>'botId' = ${bot.id}`,
          sql`(${operationKeys.result}->>'generation')::int = ${recipient.generation}`,
        ),
      );
    let maxSeq = 0;
    let maxAdmittedTestedAtMs = 0;
    for (const row of admittedTests) {
      const seq = Number(row.result.testSeq);
      if (Number.isSafeInteger(seq) && seq > maxSeq) maxSeq = seq;
      const ms =
        typeof row.result.testedAt === "string" ? Date.parse(row.result.testedAt) : Number.NaN;
      if (!Number.isNaN(ms) && ms > maxAdmittedTestedAtMs) maxAdmittedTestedAtMs = ms;
    }
    const testSeq = maxSeq + 1;
    const testedAt =
      input.now ??
      new Date(
        Math.max(
          Date.now(),
          (bot.lastTestAt?.getTime() ?? 0) + 1,
          maxAdmittedTestedAtMs + 1,
          recipient.activatedAt.getTime(),
        ),
      );

    // Snapshot the decrypted bot credential from the same locked row and
    // transaction that authorized the recipient.
    const token = notificationBotToken(bot);
    const claimed = await claimOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      {
        botId: bot.id,
        storeId,
        generation: recipient.generation,
        activatedAt: recipient.activatedAt.toISOString(),
        testSeq,
        status: "sending",
        testedAt: testedAt.toISOString(),
      },
      testedAt,
    );
    if (!claimed) throw new AppError("conflict", 409);

    return {
      kind: "send",
      botId: bot.id,
      providerBotId: recipient.providerBotId,
      generation: recipient.generation,
      activatedAt: recipient.activatedAt,
      testSeq,
      token,
      chatId: recipient.telegramChatId,
      locale: store.locale ?? "ar",
      testedAt,
    };
  });

  if (prepared.kind === "replay") {
    return prepared.result;
  }

  const text =
    prepared.locale === "ar"
      ? "رسالة اختبار من نكمل. تم التحقق من قناة إشعارات المتجر."
      : "Nokmel test message. The merchant notification channel is verified.";
  let status: NotificationBotTestResult["status"];
  let errorCode: string | null = null;
  try {
    // Once sendMessage starts outside the transaction, a subsequent revocation
    // cannot unsend the provider request; completion fencing ensures the DB
    // still reflects the revoked/replacement state.
    await input.provider.sendMessage({
      token: prepared.token,
      chatId: prepared.chatId,
      text,
    });
    status = "sent";
  } catch (error) {
    if (error instanceof TelegramProviderError) {
      status = error.code === "ambiguous" ? "unknown" : "failed";
      errorCode = error.code;
    } else {
      await db.transaction(async (tx) => {
        await updateOperation(
          tx,
          actor!.userId,
          operation,
          operationKey,
          {
            botId: prepared.botId,
            storeId,
            generation: prepared.generation,
            activatedAt: prepared.activatedAt.toISOString(),
            testSeq: prepared.testSeq,
            status: "failed",
            errorCode: "internal",
            testedAt: prepared.testedAt.toISOString(),
          },
        );
      });
      throw error;
    }
  }

  await db.transaction(async (tx) => {
    const [bot] = await tx
      .select()
      .from(notificationBots)
      .where(eq(notificationBots.id, prepared.botId))
      .for("update")
      .limit(1);

    if (
      bot &&
      bot.storeId === storeId &&
      bot.status === "active" &&
      bot.generation === prepared.generation &&
      bot.activatedAt?.getTime() === prepared.activatedAt.getTime() &&
      bot.providerBotId === prepared.providerBotId
    ) {
      const completedTests = await tx
        .select({ result: operationKeys.result })
        .from(operationKeys)
        .where(
          and(
            eq(operationKeys.operation, operation),
            sql`${operationKeys.result}->>'botId' = ${prepared.botId}`,
            sql`(${operationKeys.result}->>'generation')::int = ${prepared.generation}`,
            sql`${operationKeys.result}->>'activatedAt' = ${prepared.activatedAt.toISOString()}`,
            sql`${operationKeys.result}->>'status' in ('sent', 'failed', 'unknown')`,
          ),
        );

      const myTimeMs = prepared.testedAt.getTime();
      const supersededByNewerCompletion =
        (bot.lastTestAt !== null &&
          bot.lastTestAt.getTime() >= prepared.activatedAt.getTime() &&
          bot.lastTestAt.getTime() > myTimeMs) ||
        completedTests.some((row) => {
          const otherMs =
            typeof row.result.testedAt === "string" ? Date.parse(row.result.testedAt) : Number.NaN;
          const otherSeq = Number(row.result.testSeq);
          if (Number.isNaN(otherMs)) return false;
          if (otherMs > myTimeMs) return true;
          return (
            otherMs === myTimeMs &&
            Number.isSafeInteger(otherSeq) &&
            otherSeq > prepared.testSeq
          );
        });

      if (!supersededByNewerCompletion) {
        const nextUpdatedAt = new Date(
          Math.max(bot.updatedAt.getTime(), myTimeMs, Date.now()),
        );
        await tx
          .update(notificationBots)
          .set({
            lastTestAt: prepared.testedAt,
            lastTestStatus: status,
            lastTestErrorCode: errorCode,
            updatedAt: nextUpdatedAt,
          })
          .where(eq(notificationBots.id, bot.id));
      }
    }

    await updateOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      {
        botId: prepared.botId,
        storeId,
        generation: prepared.generation,
        activatedAt: prepared.activatedAt.toISOString(),
        testSeq: prepared.testSeq,
        status,
        errorCode,
        testedAt: prepared.testedAt.toISOString(),
      },
    );
  });
  return { status, errorCode, testedAt: prepared.testedAt, replayed: false };
}

