import { lockManagedBinding, assertManagedConfirmation } from "./managed-bot-binding";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, lt, ne, or } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import {
  channelConnections,
  managedBotAttempts,
  notificationBotAttempts,
  notificationBots,
  stores,
  type NotificationBot,
  type NotificationBotAttempt,
} from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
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
import { reserveProviderBotClaim } from "./provider-bot-claim";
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
  testedAt: Date;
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
  if (!bot.botUsername || !attempt.secretCiphertext) return null;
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
): NotificationBotView["attempt"] {
  if (!attempt) return null;
  return {
    id: attempt.id,
    state: effectiveAttemptState(attempt, now),
    expiresAt: attempt.expiresAt,
    deepLink: deepLinkFor(bot, attempt),
    candidate:
      attempt.candidateTelegramUserId && attempt.candidateChatId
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
  return decryptChannelSecret(bot.botTokenCiphertext);
}

export function notificationBotWebhookSecret(bot: NotificationBot): string {
  return decryptChannelSecret(bot.webhookSecretCiphertext);
}

async function botView(
  executor: Executor,
  storeId: string,
  now: Date,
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
      botUsername: bot.botUsername,
      providerBotId: bot.providerBotId,
      linkedTelegramUsername: bot.linkedTelegramUsername,
      activatedAt: bot.activatedAt,
      lastTestAt: bot.lastTestAt,
      lastTestStatus: bot.lastTestStatus,
      lastTestErrorCode: bot.lastTestErrorCode,
    },
    attempt: attemptView(attempt ?? null, bot, now),
  };
}

export async function getNotificationBotStatus(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  now = new Date(),
): Promise<NotificationBotView> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  return botView(db, storeId, now);
}

async function assertProviderBotUnused(
  executor: Executor,
  input: { botId: string | null; providerBotId: string },
): Promise<void> {
  const [otherNotification] = await executor
    .select({ id: notificationBots.id })
    .from(notificationBots)
    .where(
      and(
        eq(notificationBots.provider, "telegram"),
        eq(notificationBots.providerBotId, input.providerBotId),
        input.botId ? ne(notificationBots.id, input.botId) : undefined,
      ),
    )
    .limit(1);
  if (otherNotification) throw new AppError("notification_bot_taken", 409);
  const [otherStore] = await executor
    .select({ id: channelConnections.id })
    .from(channelConnections)
    .where(
      and(
        eq(channelConnections.provider, "telegram"),
        eq(channelConnections.providerBotId, input.providerBotId),
      ),
    )
    .limit(1);
  if (otherStore) throw new AppError("notification_bot_taken", 409);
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
  },
): Promise<StartedNotificationBot> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const botToken = assertBotToken(input.botToken);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const appOrigin = assertAppOrigin(input.appOrigin);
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
    const managed = managedInput ? await lockManagedBinding(tx, managedInput) : null;
    if (managed && managed.botId !== botToken.split(":")[0]) {
      throw new AppError("channel_provider_error", 502);
    }
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existingOperation = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existingOperation) {
      const botId = typeof existingOperation.botId === "string" ? existingOperation.botId : "";
      const attemptId =
        typeof existingOperation.attemptId === "string" ? existingOperation.attemptId : "";
      // Lock store before bot row to match the global store -> channel lock order.
    const [store] = await tx
      .select({ id: stores.id, status: stores.status })
      .from(stores)
      .where(eq(stores.id, access.storeId))
      .for("share")
      .limit(1);
    if (!store) throw new AppError("not_found", 404);
    if (store.status === "suspended") throw new AppError("store_suspended", 403);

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
      return { bot, attempt, replayed: true };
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

    const generation = existingBot
      ? existingBot.status === "linking" && !rotate
        ? existingBot.generation
        : existingBot.generation + 1
      : 1;
    const botId = existingBot?.id ?? randomUUID();
    const webhookUrl = `${appOrigin}/api/channels/notification/telegram/${botId}/webhook`;
    const webhookSecret = generateChannelSecret();
    const webhookSecretHash = hashChannelSecret(webhookSecret);
    const webhookSecretCiphertext = encryptChannelSecret(webhookSecret);
    const botTokenCiphertext = encryptChannelSecret(botToken);

    let bot: NotificationBot;
    if (existingBot) {
      const [updated] = await tx
        .update(notificationBots)
        .set({
          status: "linking",
          generation,
          providerBotId: null,
          botUsername: null,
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

    // Reserve the verified provider identity before any external webhook
    // configuration, under the same shared claim contract as storefront
    // start-link. The reservation is fenced by the row's webhook secret.
    try {
      await db.transaction(async (tx) => {
        if (managedInput) await lockManagedBinding(tx, { ...managedInput, now: input.now ?? new Date() });
        await reserveProviderBotClaim(tx, {
          role: "merchant",
          rowId: currentBot.id,
          storeId: currentBot.storeId,
          providerBotId: providerBot.id,
          botUsername: providerBot.username,
          webhookSecretHash: currentBot.webhookSecretHash,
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
      await input.provider.setWebhook({
        token,
        url: currentBot.webhookUrl,
        secretToken: webhookSecret,
      });
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof TelegramProviderError) {
        throw new AppError("notification_provider_error", 502);
      }
      throw error;
    }

    try {
      await db.transaction(async (tx) => {
        if (managedInput) await lockManagedBinding(tx, { ...managedInput, now: input.now ?? new Date() });
        // Lock store before bot row to match the global store -> channel lock order.
    const [store] = await tx
      .select({ id: stores.id, status: stores.status })
      .from(stores)
      .where(eq(stores.id, access.storeId))
      .for("share")
      .limit(1);
    if (!store) throw new AppError("not_found", 404);
    if (store.status === "suspended") throw new AppError("store_suspended", 403);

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
        if (!attempt || !bot) throw new AppError("conflict", 409);
        if (bot.webhookSecretHash !== currentBot.webhookSecretHash) {
          throw new AppError("conflict", 409);
        }
        if (bot.providerVerifiedAt || attempt.state !== "awaiting_telegram") return;
        if (attempt.expiresAt.getTime() <= now.getTime()) {
          await tx
            .update(notificationBotAttempts)
            .set({ state: "expired", secretCiphertext: null, updatedAt: now })
            .where(eq(notificationBotAttempts.id, attempt.id));
          throw new AppError("notification_bot_link_expired", 409);
        }
        // Completion is fenced by the current attempt, generation, identity and
        // webhook secret: a rotated or rewritten row never verifies a stale
        // reservation and no other role or store may hold the identity.
        if (
          bot.generation !== currentBot.generation ||
          bot.providerBotId !== providerBot.id ||
          bot.webhookSecretHash !== currentBot.webhookSecretHash
        ) {
          throw new AppError("conflict", 409);
        }
        await assertProviderBotUnused(tx, {
          botId: bot.id,
          providerBotId: providerBot.id,
        });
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
      });
    } catch (error) {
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

    // Lock store before bot row to match the global store -> channel lock order.
    const [store] = await tx
      .select({ id: stores.id, status: stores.status })
      .from(stores)
      .where(eq(stores.id, access.storeId))
      .for("share")
      .limit(1);
    if (!store) throw new AppError("not_found", 404);
    if (store.status === "suspended") throw new AppError("store_suspended", 403);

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
    status: await botView(db, storeId, now),
    replayed: outcome.replayed,
  };
}

export async function disconnectNotificationBot(
  db: Database,
  actor: Principal | null,
  input: { storeId: unknown; operationKey: unknown; now?: Date },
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
    // Lock store before bot row to match the global store -> channel lock order.
    const [store] = await tx
      .select({ id: stores.id, status: stores.status })
      .from(stores)
      .where(eq(stores.id, access.storeId))
      .for("share")
      .limit(1);
    if (!store) throw new AppError("not_found", 404);
    if (store.status === "suspended") throw new AppError("store_suspended", 403);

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

    await deactivateMerchantTargetTx(tx, { storeId: access.storeId, now });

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
  const requestNow = input.now ?? new Date();
  const operation = `notifications.bot.test:${access.storeId}`;

  type PreparedTest =
    | { kind: "replay"; result: NotificationBotTestResult }
    | {
        kind: "send";
        botId: string;
        providerBotId: string;
        generation: number;
        activatedAt: Date;
        token: string;
        chatId: string;
        locale: string;
        testedAt: Date;
      };

  const prepared = await db.transaction(async (tx): Promise<PreparedTest> => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      const testedAt =
        typeof existing.testedAt === "string" ? new Date(existing.testedAt) : requestNow;
      if (existing.status === "sending") {
        // An in-flight operation has not failed; report an indeterminate
        // status with the original timestamp without issuing a duplicate send.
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

    // Lock store before bot row to match the global store -> channel lock order.
    const [store] = await tx
      .select({ status: stores.status, locale: stores.defaultLocale })
      .from(stores)
      .where(eq(stores.id, storeId))
      .for("share")
      .limit(1);
    if (!store) throw new AppError("not_found", 404);
    if (store.status === "suspended") throw new AppError("store_suspended", 403);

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

    // Assign a monotonic test timestamp when `now` is not explicitly pinned so
    // concurrent tests in the same millisecond remain strictly ordered.
    const testedAt =
      input.now ??
      new Date(
        Math.max(
          Date.now(),
          (bot.lastTestAt?.getTime() ?? 0) + 1,
          bot.updatedAt.getTime() + 1,
          recipient.activatedAt.getTime(),
        ),
      );
    if (testedAt.getTime() > bot.updatedAt.getTime()) {
      await tx
        .update(notificationBots)
        .set({ updatedAt: testedAt })
        .where(eq(notificationBots.id, bot.id));
    }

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
    // The completion is fenced by bot identity, active status, generation,
    // activation timestamp, and monotonic test timestamp so a delayed older
    // test can never overwrite newer evidence or a replacement generation.
    await tx
      .update(notificationBots)
      .set({
        lastTestAt: prepared.testedAt,
        lastTestStatus: status,
        lastTestErrorCode: errorCode,
        updatedAt: prepared.testedAt,
      })
      .where(
        and(
          eq(notificationBots.id, prepared.botId),
          eq(notificationBots.storeId, storeId),
          eq(notificationBots.status, "active"),
          eq(notificationBots.generation, prepared.generation),
          eq(notificationBots.activatedAt, prepared.activatedAt),
          eq(notificationBots.providerBotId, prepared.providerBotId),
          or(
            isNull(notificationBots.lastTestAt),
            lt(notificationBots.lastTestAt, prepared.activatedAt),
            lt(notificationBots.lastTestAt, prepared.testedAt),
          ),
        ),
      );
    await updateOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      {
        botId: prepared.botId,
        storeId,
        generation: prepared.generation,
        status,
        errorCode,
        testedAt: prepared.testedAt.toISOString(),
      },
    );
  });
  return { status, errorCode, testedAt: prepared.testedAt, replayed: false };
}
