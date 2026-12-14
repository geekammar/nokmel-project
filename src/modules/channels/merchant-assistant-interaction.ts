import { notificationBotUpdates } from "@/db/schema";
import type { Database } from "@/db/types";
import { decryptChannelSecret } from "./secret-box";
import { sendTelegramDelivery, type TelegramProvider } from "./telegram-provider";
import { parseStartCommand, type TelegramUpdate } from "./telegram-update";
import { activeNotificationBot } from "./conversations/existing-owner-proof";
import { relayCopy } from "./conversations/relay-copy";
import { loadRelayBots, recipientReader } from "./conversations/relay-storage";
import { currentRecipient, privateEndpoint, sameActivation, type BotActivation } from "./conversations/recipients";

export type MerchantAssistantInteractionOutcome = "processed" | "duplicate" | "ignored";

/**
 * Deterministic Merchant Assistant help for unmatched assistant-directed input.
 *
 * Confined to the notification_bot (Merchant Assistant) route. The Store Bot
 * keeps its commerce ingress and gets no catch-all handler. Help is answered
 * ONLY for the current, verified conversation recipient of the exact assistant
 * activation, using the existing verified recipient reader. A bot row, chat
 * existence, a username or a successful webhook check is never permission.
 *
 * Pairing `/start conv_…` and linking `/start` tokens keep their existing
 * precedence: this intercept returns "ignored" for every start command. The
 * update is claimed in the dedup table before any external send; redelivered
 * updates return "duplicate" so help cannot repeat or storm. The external
 * delivery outcome is not retried or inferred: no exactly-once guarantee.
 */
export async function interceptMerchantAssistantInteraction(
  db: Database,
  input: {
    bot: BotActivation | null;
    update: TelegramUpdate;
    provider: TelegramProvider;
    now?: Date;
  },
): Promise<MerchantAssistantInteractionOutcome> {
  const { bot, update, provider } = input;
  const now = input.now ?? new Date();
  if (!bot || update.callbackQuery) return "ignored";
  const message = update.message;
  const endpoint = message && privateEndpoint(message);
  if (!message || !endpoint) return "ignored";
  // Pairing and linking starts are handled by their own observers and by the
  // existing link transaction. Never answer a start command here.
  if (message.text && parseStartCommand(message.text)) return "ignored";

  const delivery = await db.transaction(async (tx) => {
    const destination = await currentRecipient(recipientReader(tx), bot);
    if (!destination || destination.telegramUserId !== endpoint.telegramUserId) return null;
    const rows = await loadRelayBots(tx, bot.storeId);
    if (!rows?.notificationBot) return null;
    const currentBot = activeNotificationBot(rows.notificationBot);
    if (!currentBot || !sameActivation(currentBot, destination)) return null;

    const [claimed] = await tx
      .insert(notificationBotUpdates)
      .values({
        botId: bot.botId,
        updateId: update.updateId,
        storeId: bot.storeId,
        receivedAt: now,
      })
      .onConflictDoNothing()
      .returning({ updateId: notificationBotUpdates.updateId });
    if (!claimed) return "duplicate";
    return { ciphertext: rows.notificationBot.botTokenCiphertext, locale: rows.store.locale };
  });
  if (delivery === null) return "ignored";
  if (delivery === "duplicate") return "duplicate";
  await sendTelegramDelivery(provider, {
    token: decryptChannelSecret(delivery.ciphertext),
    chatId: endpoint.telegramChatId,
    text: relayCopy[delivery.locale].assistantHelp,
  });
  return "processed";
}
