import { isManagerChildRow, isManagerIdentity } from "./manager-identities";
import { allowsStagingManagedOwner, hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { lockManagedBinding } from "./managed-bot-binding";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "@/db/types";
import {
  channelConnections,
  channelLinkAttempts,
  managedBotAttempts,
  type ChannelConnection,
  type ChannelLinkAttempt,
} from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { isUniqueViolation } from "@/shared/postgres-errors";
import {
  admitClaimMutation,
  completeClaimMutation,
  prepareTargetRowClaim,
  isDefinitePreEffectRejection,
  quarantineStaleClaimCompletion,
  recordClaimMutationFailure,
  recoverClaimAfterCompletionDbFailure,
  releaseReservedClaimBeforeMutation,
  reserveProviderBotClaim,
  type ClaimReservation,
} from "./provider-bot-claim";
import {
  decryptChannelSecret,
  encryptChannelSecret,
  generateChannelSecret,
  hashChannelSecret,
} from "./secret-box";
import { TelegramProviderError, type TelegramProvider } from "./telegram-provider";
import {
  assertAppOrigin,
  assertBotToken,
  assertLinkToken,
  LINK_ATTEMPT_TTL_MS,
} from "./validation";

export type StartedTelegramLink = {
  connectionId: string;
  attemptId: string;
  botUsername: string;
  state: string;
  expiresAt: Date;
  deepLink: string | null;
  replayed: boolean;
};

function linkFor(connection: ChannelConnection, attempt: ChannelLinkAttempt): string | null {
  if (isManagerChildRow(connection) || !connection.botUsername || !attempt.secretCiphertext) return null;
  if (attempt.state !== "awaiting_telegram" && attempt.state !== "candidate_recorded") return null;
  try {
    const secret = decryptChannelSecret(attempt.secretCiphertext);
    assertLinkToken(secret);
    return `https://t.me/${connection.botUsername}?start=${secret}`;
  } catch {
    return null;
  }
}

export async function startTelegramBotLink(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    botToken: unknown;
    operationKey: unknown;
    appOrigin: unknown;
    provider: TelegramProvider;
    now?: Date;
    managedProvisioningId?: string;
    recoverExactConfig?: boolean;
  },
): Promise<StartedTelegramLink> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const botToken = assertBotToken(input.botToken);
  if (isManagerIdentity(botToken.split(":")[0])) throw new AppError("channel_bot_taken", 409);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const appOrigin = assertAppOrigin(input.appOrigin);
  const stage = hasStageManagedPolicy();
  if (stage && (!actor || !input.managedProvisioningId || !allowsStagingManagedOwner(storeId, actor.userId) ||
      appOrigin !== stagingManagedEnrollment()?.origin)) throw new AppError("forbidden", 403);
  const now = input.now ?? new Date();
  const operation = `channel.telegram.link:${access.storeId}`;
  const allowWidgetQueries = process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED === "true";

  type Prepared = {
    connection: ChannelConnection;
    attempt: ChannelLinkAttempt;
    replayed: boolean;
  };

  const managedInput = input.managedProvisioningId && {
    id: input.managedProvisioningId, storeId, ownerId: actor!.userId, purpose: "storefront" as const, now,
  };
  const prepared = await db.transaction(async (tx): Promise<Prepared> => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      const connectionId = typeof existing.connectionId === "string" ? existing.connectionId : "";
      const attemptId = typeof existing.attemptId === "string" ? existing.attemptId : "";
      const [connection] = await tx
        .select()
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.id, connectionId),
            eq(channelConnections.storeId, access.storeId),
          ),
        )
        .limit(1);
      const [attempt] = await tx
        .select()
        .from(channelLinkAttempts)
        .where(
          and(
            eq(channelLinkAttempts.id, attemptId),
            eq(channelLinkAttempts.storeId, access.storeId),
            eq(channelLinkAttempts.connectionId, connectionId),
          ),
        )
        .limit(1);
      if (!connection || !attempt) throw new AppError("conflict", 409);
      if (isManagerIdentity(connection.providerBotId, connection.botUsername)) throw new AppError("channel_bot_taken", 409);
      return { connection, attempt, replayed: true };
    }

    const managed = managedInput ? await lockManagedBinding(tx, managedInput) : null;
    if (managed && managed.botId !== botToken.split(":")[0]) {
      throw new AppError("channel_provider_error", 502);
    }

    const current = await tx
      .select()
      .from(channelConnections)
      .where(
        and(
          eq(channelConnections.storeId, access.storeId),
          eq(channelConnections.provider, "telegram"),
        ),
      )
      .for("update")
      .limit(1);
    const existingConnection = current[0] ?? null;
    if (existingConnection?.status === "active") {
      throw new AppError("channel_already_connected", 409);
    }

    const connectionId = existingConnection?.id ?? randomUUID();
    const expectedWebhookUrl = `${appOrigin}/api/channels/telegram/${connectionId}/webhook`;
    if (stage && (!managed || (existingConnection && (existingConnection.providerBotId !== managed.botId ||
        existingConnection.webhookUrl !== expectedWebhookUrl || existingConnection.status !== "linking")))) throw new AppError("conflict", 409);
    const { reuseExistingWebhookConfig } = await prepareTargetRowClaim(tx, {
      role: "storefront",
      storeId: access.storeId,
      existingRow: existingConnection,
      expectedWebhookUrl,
      incomingBotId: botToken.split(":")[0] ?? null,
      allowWidgetQueries,
      allowExactConfigRecovery: Boolean(input.managedProvisioningId || input.recoverExactConfig),
      reason: "superseded_linking",
      now,
    });

    let webhookUrl = expectedWebhookUrl;
    let webhookSecretHash: string;
    let webhookSecretCiphertext: string;
    if (reuseExistingWebhookConfig && existingConnection) {
      webhookUrl = existingConnection.webhookUrl;
      webhookSecretHash = existingConnection.webhookSecretHash;
      webhookSecretCiphertext = existingConnection.webhookSecretCiphertext;
    } else {
      const webhookSecret = generateChannelSecret();
      webhookSecretHash = hashChannelSecret(webhookSecret);
      webhookSecretCiphertext = encryptChannelSecret(webhookSecret);
    }
    const botTokenCiphertext = encryptChannelSecret(botToken);

    let connection: ChannelConnection;
    if (existingConnection) {
      const [updated] = await tx
        .update(channelConnections)
        .set({
          status: "linking",
          ...(stage ? {} : { providerBotId: reuseExistingWebhookConfig ? existingConnection.providerBotId : null }),
          classicCommandsReady: false,
          botUsername: reuseExistingWebhookConfig ? existingConnection.botUsername : null,
          botTokenCiphertext,
          webhookSecretHash,
          webhookSecretCiphertext,
          webhookUrl,
          providerVerifiedAt: null,
          linkedByUserId: actor!.userId,
          updatedAt: now,
        })
        .where(eq(channelConnections.id, existingConnection.id))
        .returning();
      connection = updated;
    } else {
      const [created] = await tx
        .insert(channelConnections)
        .values({
          id: connectionId,
          storeId: access.storeId,
          provider: "telegram",
          status: "linking",
          ...(stage && managed ? { providerBotId: managed.botId } : {}),
          botTokenCiphertext,
          webhookSecretHash,
          webhookSecretCiphertext,
          webhookUrl,
          linkedByUserId: actor!.userId,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      connection = created;
    }

    await tx
      .update(channelLinkAttempts)
      .set({ state: "superseded", secretCiphertext: null, updatedAt: now })
      .where(
        and(
          eq(channelLinkAttempts.connectionId, connection.id),
          inArray(channelLinkAttempts.state, ["awaiting_telegram", "candidate_recorded"]),
        ),
      );

    const attemptSecret = generateChannelSecret();
    const [attempt] = await tx
      .insert(channelLinkAttempts)
      .values({
        storeId: access.storeId,
        connectionId: connection.id,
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
      { connectionId: connection.id, attemptId: attempt.id, storeId: access.storeId },
      now,
    );
    return { connection, attempt, replayed: false };
  });

  if (
    prepared.replayed &&
    (prepared.attempt.state === "awaiting_telegram" ||
      prepared.attempt.state === "candidate_recorded") &&
    prepared.attempt.expiresAt.getTime() <= now.getTime()
  ) {
    await db
      .update(channelLinkAttempts)
      .set({ state: "expired", secretCiphertext: null, updatedAt: now })
      .where(
        and(
          eq(channelLinkAttempts.id, prepared.attempt.id),
          inArray(channelLinkAttempts.state, ["awaiting_telegram", "candidate_recorded"]),
        ),
      );
    throw new AppError("channel_link_expired", 409);
  }
  if (prepared.replayed && prepared.attempt.state !== "awaiting_telegram") {
    if (prepared.attempt.state === "confirmed") {
      throw new AppError("channel_already_connected", 409);
    }
    if (prepared.attempt.state === "expired") {
      throw new AppError("channel_link_expired", 409);
    }
    if (prepared.attempt.state === "ambiguous") {
      throw new AppError("channel_link_ambiguous", 409);
    }
    throw new AppError("conflict", 409);
  }

  let currentConnection = prepared.connection;
  let currentAttempt = prepared.attempt;

  if (!currentConnection.providerVerifiedAt) {
    const token = managedInput ? botToken : decryptChannelSecret(currentConnection.botTokenCiphertext);
    if (isManagerIdentity(token.split(":")[0])) throw new AppError("channel_bot_taken", 409);
    const webhookSecret = decryptChannelSecret(currentConnection.webhookSecretCiphertext);
    let bot: { id: string; username: string };
    try {
      bot = await input.provider.getMe({ token });
      if (input.managedProvisioningId && bot.id !== botToken.split(":")[0]) {
        throw new AppError("channel_provider_error", 502);
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof TelegramProviderError) {
        throw new AppError("channel_provider_error", 502);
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
          role: "storefront",
          rowId: currentConnection.id,
          storeId: currentConnection.storeId,
          preboundProviderIdentity: stage,
          providerBotId: bot.id,
          botUsername: bot.username,
          webhookUrl: currentConnection.webhookUrl,
          webhookSecretHash: currentConnection.webhookSecretHash,
          allowWidgetQueries,
          generation: 1,
          now,
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new AppError("channel_bot_taken", 409);
      throw error;
    }

    try {
      const previousUrl = await input.provider.getWebhookUrl({ token });
      if (previousUrl && previousUrl !== currentConnection.webhookUrl) {
        throw new AppError("channel_webhook_conflict", 409);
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
          role: "storefront",
          rowId: currentConnection.id,
          storeId: currentConnection.storeId,
          providerBotId: bot.id,
          webhookSecretHash: currentConnection.webhookSecretHash,
          reservation,
          errorCode,
          clearOwnBotId: !stage,
          now,
        });
      });
      if (error instanceof AppError) throw error;
      if (error instanceof TelegramProviderError) {
        throw new AppError("channel_provider_error", 502);
      }
      throw error;
    }

    await db.transaction(async (tx) => {
      if (managedInput) await lockManagedBinding(tx, { ...managedInput, now: input.now ?? new Date() });
      await admitClaimMutation(tx, {
        role: "storefront",
        rowId: currentConnection.id,
        storeId: currentConnection.storeId,
        providerBotId: bot.id,
        webhookUrl: currentConnection.webhookUrl,
        webhookSecretHash: currentConnection.webhookSecretHash,
        generation: 1,
        reservation,
        now,
      });
    });

    try {
      await input.provider.setWebhook({
        token,
        url: currentConnection.webhookUrl,
        secretToken: webhookSecret,
        allowWidgetQueries,
      });
    } catch (error) {
      const definitePreEffectRejection = isDefinitePreEffectRejection(error);
      const errorCode = error instanceof TelegramProviderError ? error.code : "internal";
      await db.transaction(async (tx) => {
        await recordClaimMutationFailure(tx, {
          providerBotId: bot.id,
          reservation,
          definitePreEffectRejection,
          errorCode,
          now,
        });
      });
      if (error instanceof AppError) throw error;
      if (error instanceof TelegramProviderError) {
        throw new AppError("channel_provider_error", 502);
      }
      throw error;
    }

    try {
      const completionOutcome = await db.transaction(async (tx) => {
        if (managedInput) await lockManagedBinding(tx, { ...managedInput, now: input.now ?? new Date() });
        const [connection] = await tx
          .select()
          .from(channelConnections)
          .where(eq(channelConnections.id, currentConnection.id))
          .for("update")
          .limit(1);
        const [attempt] = await tx
          .select()
          .from(channelLinkAttempts)
          .where(eq(channelLinkAttempts.id, currentAttempt.id))
          .for("update")
          .limit(1);
        const claimCompleted = await completeClaimMutation(tx, {
          providerBotId: bot.id,
          reservation,
          now,
        });
        if (
          !claimCompleted ||
          !attempt ||
          !connection ||
          connection.webhookSecretHash !== currentConnection.webhookSecretHash ||
          connection.providerBotId !== bot.id
        ) {
          await quarantineStaleClaimCompletion(tx, {
            providerBotId: bot.id,
            reservation,
            errorCode: "stale_completion",
            now,
          });
          return "conflict" as const;
        }
        if (connection.providerVerifiedAt || attempt.state !== "awaiting_telegram") {
          return "done" as const;
        }
        if (attempt.expiresAt.getTime() <= now.getTime()) {
          await tx
            .update(channelLinkAttempts)
            .set({ state: "expired", secretCiphertext: null, updatedAt: now })
            .where(eq(channelLinkAttempts.id, attempt.id));
          return "expired" as const;
        }
        await tx
          .update(channelConnections)
          .set({
            providerVerifiedAt: now,
            ...(managedInput ? { botTokenCiphertext: encryptChannelSecret(token) } : {}),
            updatedAt: now,
          })
          .where(eq(channelConnections.id, connection.id));
        if (managedInput) {
          await tx.update(managedBotAttempts).set({ provisionedAt: now })
            .where(eq(managedBotAttempts.id, managedInput.id));
        }
        return "done" as const;
      });
      if (completionOutcome === "conflict") throw new AppError("conflict", 409);
      if (completionOutcome === "expired") throw new AppError("channel_link_expired", 409);
    } catch (error) {
      if (!(error instanceof AppError)) {
        await db.transaction(async (tx) => {
          await recoverClaimAfterCompletionDbFailure(tx, {
            providerBotId: bot.id,
            reservation,
            now,
          });
        }).catch(() => {});
      }
      if (isUniqueViolation(error)) throw new AppError("channel_bot_taken", 409);
      throw error;
    }

    const [connection] = await db
      .select()
      .from(channelConnections)
      .where(eq(channelConnections.id, currentConnection.id))
      .limit(1);
    const [attempt] = await db
      .select()
      .from(channelLinkAttempts)
      .where(eq(channelLinkAttempts.id, currentAttempt.id))
      .limit(1);
    if (connection) currentConnection = connection;
    if (attempt) currentAttempt = attempt;
  }

  return {
    connectionId: currentConnection.id,
    attemptId: currentAttempt.id,
    botUsername: currentConnection.botUsername ?? "",
    state: currentAttempt.state,
    expiresAt: currentAttempt.expiresAt,
    deepLink: linkFor(currentConnection, currentAttempt),
    replayed: prepared.replayed,
  };
}
