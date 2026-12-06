import { conversationsEnabled } from "@/modules/conversations";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { conversationTelegramChallenges as challenges } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { activeManagedOwner } from "../managed-bot-binding";
import { decryptChannelSecret, hashChannelSecret } from "../secret-box";
import { sendTelegramDelivery, type TelegramProvider } from "../telegram-provider";
import type { TelegramUpdate } from "../telegram-update";
import { activeNotificationBot, activeStoreBot, loadConfirmedOwnerEvidence } from "./existing-owner-proof";
import { isRecipientPairingStart, observeRecipientPairing } from "./pairing";
import { privateEndpoint, sameActivation, type BotActivation, type RecipientRoute } from "./recipients";
import { loadRelayBots, recipientReader } from "./relay-storage";

async function activeRow(tx: Transaction, storeId: string, route: RecipientRoute) {
  const rows = await loadRelayBots(tx, storeId);
  if (!rows) return null;
  const row = route === "store_bot" ? rows.storeBot : rows.notificationBot;
  const bot = route === "store_bot" ? rows.storeBot && activeStoreBot(rows.storeBot)
    : rows.notificationBot && activeNotificationBot(rows.notificationBot);
  return row && bot ? { row, bot, locale: rows.store.locale } : null;
}

function challengeScope(bot: BotActivation) {
  return and(eq(challenges.storeId, bot.storeId),
    eq(bot.route === "store_bot" ? challenges.storeBotId : challenges.notificationBotId, bot.botId),
    eq(challenges.providerBotId, bot.providerBotId), eq(challenges.activationStamp, bot.activationStamp));
}

export async function interceptConversationPairing(
  db: Database, bot: BotActivation | null, update: TelegramUpdate, provider: TelegramProvider,
) {
  const message = update.message;
  if (!message?.text || !isRecipientPairingStart(message.text)) return false;
  if (!bot || !conversationsEnabled(bot.storeId)) return false;
  const sender = message && privateEndpoint(message);
  if (!sender) return true;
  const reader = (tx: Transaction) => recipientReader(tx).loadRecipientState(bot.storeId);
  const result = await observeRecipientPairing({
    transaction: (callback) => db.transaction(async (tx) => {
      // Take activation locks before reading a challenge; the current binding
      // and preference are checked again before any code leaves the system.
      await loadRelayBots(tx, bot.storeId);
      return callback({
        ownerIsActive: ({ storeId, ownerUserId }) => activeManagedOwner(tx, storeId, ownerUserId),
        loadFeatureEnabled: async (storeId) => conversationsEnabled(storeId),
        loadActiveBot: async (storeId, route) => (await activeRow(tx, storeId, route))?.bot ?? null,
        loadPreference: async () => (await reader(tx))?.preference ?? null,
        loadOwnerEvidence: async (activation, ownerId) => {
          const current = await activeRow(tx, activation.storeId, activation.route);
          return current && sameActivation(current.bot, activation)
            ? loadConfirmedOwnerEvidence(tx, activation, ownerId, current.row) : null;
        },
        loadBinding: async (_storeId, route) => (await reader(tx))?.endpoints
          .find(({ activeBot }) => activeBot.route === route)?.binding ?? null,
        loadChallenge: async (_storeId, key) => {
          const [row] = await tx.select().from(challenges).where(and(challengeScope(bot),
            "id" in key ? eq(challenges.id, key.id) : eq(challenges.tokenHash, key.secretHash),
          )).limit(1);
          if (!row) return null;
          const state = row.revokedAt ? "cancelled" : row.confirmedAt ? "consumed"
            : row.observedAt ? "awaiting_confirmation" : "awaiting_telegram";
          return {
            ...bot, id: row.id, ownerUserId: row.ownerUserId, secretHash: row.tokenHash, state,
            candidate: row.observedChatId && row.observedTelegramUserId ? {
              telegramChatId: row.observedChatId, telegramUserId: row.observedTelegramUserId,
            } : null,
            confirmationHash: row.confirmationHash, confirmedAt: row.confirmedAt,
            expiresAt: row.expiresAt, expectedTelegramUserId: row.expectedTelegramUserId,
          };
        },
        observeChallenge: async (challenge, candidate, confirmationHash) => {
          const [observed] = await tx.update(challenges).set({
            observedAt: sql`clock_timestamp()`, observedChatId: candidate.telegramChatId,
            observedTelegramUserId: candidate.telegramUserId, confirmationHash,
          }).where(and(challengeScope(bot), eq(challenges.id, challenge.id), isNull(challenges.revokedAt),
            isNull(challenges.observedAt), gt(challenges.expiresAt, sql`clock_timestamp()`),
          )).returning({ id: challenges.id });
          return Boolean(observed);
        },
      });
    }),
  }, bot, update);
  if (typeof result === "string") return true;
  const delivery = await db.transaction(async (tx) => {
    const current = await activeRow(tx, bot.storeId, bot.route);
    if (!current || !sameActivation(bot, current.bot) || (await reader(tx))?.preference?.enabled === false) return null;
    const [challenge] = await tx.select({ ownerId: challenges.ownerUserId }).from(challenges)
      .where(and(challengeScope(bot), eq(challenges.confirmationHash, hashChannelSecret(result.confirmationCode)),
        eq(challenges.observedChatId, sender.telegramChatId), eq(challenges.observedTelegramUserId, sender.telegramUserId),
        isNull(challenges.revokedAt), isNull(challenges.confirmedAt), gt(challenges.expiresAt, sql`clock_timestamp()`),
      )).for("share");
    if (!challenge || !(await activeManagedOwner(tx, bot.storeId, challenge.ownerId))) return null;
    return { token: decryptChannelSecret(current.row.botTokenCiphertext), locale: current.locale };
  });
  if (delivery) {
    await sendTelegramDelivery(provider, {
      token: delivery.token, chatId: sender.telegramChatId,
      text: delivery.locale === "ar" ? `أدخل هذا الرمز في لوحة تحكم نكمل:\n${result.confirmationCode}`
        : `Enter this code in your Nokmel dashboard:\n${result.confirmationCode}`,
    });
  }
  return true;
}
