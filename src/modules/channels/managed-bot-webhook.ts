import { and, eq, gt, isNull, or } from "drizzle-orm";
import { channelConnections, managedBotAttempts, notificationBots, stores } from "@/db/schema";
import type { Database } from "@/db/types";
import { isUniqueViolation } from "@/shared/postgres-errors";
import { AppError } from "../identity";
import { deactivateMerchantTargetTx } from "../notifications";
import { activeManagedOwner } from "./managed-bot-binding";
import { managedBotConfig, type ManagedBotPurpose } from "./managed-bot-config";
import { parseManagedBotUpdate } from "./managed-bot-update";
import {
  decryptChannelSecret, encryptChannelSecret, generateChannelSecret, hashChannelSecret,
  verifyChannelSecret,
} from "./secret-box";
import { TelegramProviderError, type TelegramManagerProvider, type TelegramProvider } from "./telegram-provider";
import { assertAppOrigin, assertWebhookSecretHeader } from "./validation";

export async function handleManagedBotWebhook(db: Database, input: {
  purpose: ManagedBotPurpose;
  secretHeader: string | undefined;
  rawBody: Buffer;
  managerProvider: TelegramManagerProvider;
  provider: TelegramProvider;
  now?: Date;
}) {
  const manager = managedBotConfig(input.purpose);
  const provided = assertWebhookSecretHeader(input.secretHeader);
  if (!verifyChannelSecret(provided, hashChannelSecret(manager.secret))) {
    throw new AppError("webhook_unauthorized", 401);
  }
  const event = parseManagedBotUpdate(input.rawBody);
  if (!event) return;
  const now = input.now ?? new Date();
  const scope = and(
    eq(managedBotAttempts.managerBotId, manager.botId),
    eq(managedBotAttempts.purpose, input.purpose),
    isNull(managedBotAttempts.revokedAt),
  );

  if (event.type === "updated") {
    // These updates are also emitted on creation. Only the separate private
    // managed_bot_created service message may establish a new binding.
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
    await db.transaction(async (tx) => {
      const [attempt] = await tx.select().from(managedBotAttempts)
        .where(and(scope, match, eq(managedBotAttempts.id, known.id))).for("update").limit(1);
      if (!attempt?.telegramUserId) return;
      const revoke = attempt.telegramUserId !== event.userId;
      if (revoke) {
        await tx.update(managedBotAttempts).set({ revokedAt: now, challengeCiphertext: null })
          .where(eq(managedBotAttempts.id, attempt.id));
      }
      if (!attempt.childBotId) return;
      const where = and(eq(bots.storeId, attempt.storeId), eq(bots.providerBotId, event.botId));
      const [bot] = await tx.select({
        status: bots.status,
        token: bots.botTokenCiphertext,
        webhookUrl: bots.webhookUrl,
        webhookSecret: bots.webhookSecretCiphertext,
      }).from(bots).where(where).for("update").limit(1);
      if (!bot || bot.status === "revoked" || bot.status === "suspended") return;
      if (revoke) {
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
        return;
      }

      // Serialize refresh with ownership changes. Provider calls have bounded timeouts.
      let token: string;
      try {
        token = await input.managerProvider.getManagedBotToken({ token: manager.token, botId: event.botId });
        if (token === decryptChannelSecret(bot.token)) return;
        if (token.split(":")[0] !== event.botId ||
            (await input.provider.getMe({ token })).id !== event.botId) {
          throw new AppError("channel_provider_error", 502);
        }
        const previous = await input.provider.getWebhookUrl({ token });
        if (previous && previous !== bot.webhookUrl) throw new AppError("channel_webhook_conflict", 409);
        await input.provider.setWebhook({
          token,
          url: bot.webhookUrl,
          secretToken: decryptChannelSecret(bot.webhookSecret),
          allowWidgetQueries: input.purpose === "storefront" && process.env.TELEGRAM_QUANTITY_WIDGET_ENABLED === "true",
        });
      } catch (error) {
        if (error instanceof TelegramProviderError) throw new AppError("channel_provider_error", 502);
        throw error;
      }
      await tx.update(bots).set({ botTokenCiphertext: encryptChannelSecret(token), updatedAt: now })
        .where(where);
    });
    return;
  }

  if (event.type === "created") {
    const destination = await db.transaction(async (tx) => {
      const [result] = await tx.select({ attempt: managedBotAttempts, locale: stores.defaultLocale })
        .from(managedBotAttempts)
        .innerJoin(stores, eq(stores.id, managedBotAttempts.storeId)).where(and(
        scope,
        gt(managedBotAttempts.expiresAt, now),
        eq(managedBotAttempts.telegramUserId, event.userId),
        eq(managedBotAttempts.suggestedUsername, event.username),
        isNull(managedBotAttempts.childBotId),
      )).for("update", { of: managedBotAttempts }).limit(1);
      const attempt = result?.attempt;
      if (!attempt || event.botId === manager.botId ||
          !(await activeManagedOwner(tx, attempt.storeId, attempt.ownerId))) return;
      // The generated username disambiguates concurrent requests from the same
      // Telegram user. The authenticated manager and numeric user/bot IDs bind it.
      await tx.update(managedBotAttempts).set({
        childBotId: event.botId, challengeCiphertext: null,
      }).where(eq(managedBotAttempts.id, attempt.id));
      return { storeId: attempt.storeId, locale: result.locale };
    }).catch((error: unknown) => {
      if (!isUniqueViolation(error)) throw error;
    });
    if (destination) {
      const anchor = input.purpose === "storefront" ? "channel-title" : "notifications-title";
      const ar = destination.locale === "ar";
      try {
        const origin = assertAppOrigin(process.env.APP_ORIGIN);
        await input.provider.sendMessage({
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

  const request = await db.transaction(async (tx) => {
    const [attempt] = await tx.select({
      attempt: managedBotAttempts,
      name: stores.name,
      locale: stores.defaultLocale,
    }).from(managedBotAttempts)
      .innerJoin(stores, eq(stores.id, managedBotAttempts.storeId))
      .where(and(
        scope,
        gt(managedBotAttempts.expiresAt, now),
        eq(managedBotAttempts.challengeHash, hashChannelSecret(event.challenge)),
        isNull(managedBotAttempts.childBotId),
      )).for("update", { of: managedBotAttempts }).limit(1);
    if (!attempt || attempt.attempt.managerStartUpdateId === event.updateId ||
        (attempt.attempt.telegramUserId && attempt.attempt.telegramUserId !== event.userId) ||
        !(await activeManagedOwner(tx, attempt.attempt.storeId, attempt.attempt.ownerId))) return null;
    if (!attempt.attempt.telegramUserId) {
      await tx.update(managedBotAttempts).set({
        telegramUserId: event.userId,
        telegramUsername: event.username,
      }).where(eq(managedBotAttempts.id, attempt.attempt.id));
    }
    return attempt;
  });
  if (!request) return;

  await db.transaction(async (tx) => {
    const [attempt] = await tx.select().from(managedBotAttempts).where(and(
      scope,
      eq(managedBotAttempts.id, request.attempt.id),
      isNull(managedBotAttempts.childBotId),
    )).for("update").limit(1);
    if (!attempt || attempt.managerStartUpdateId === event.updateId) return;
    const ar = request.locale === "ar";
    try {
      await input.managerProvider.requestManagedBot({
        token: manager.token,
        chatId: event.userId,
        text: ar
          ? "أنشئ البوت بالاسم المقترح، وسيظهر في لوحة نكمل لإكمال الربط."
          : "Create the bot with the suggested username, then return to Nokmel to finish linking.",
        label: ar ? "إنشاء البوت" : "Create bot",
        requestId: Buffer.from(attempt.id.slice(0, 8), "hex").readInt32BE(),
        suggestedName: Array.from(request.name).slice(0, 48).join(""),
        suggestedUsername: attempt.suggestedUsername,
      });
    } catch (error) {
      if (error instanceof TelegramProviderError) throw new AppError("channel_provider_error", 502);
      throw error;
    }
    await tx.update(managedBotAttempts).set({
      managerStartUpdateId: event.updateId,
    }).where(eq(managedBotAttempts.id, attempt.id));
  });
}
