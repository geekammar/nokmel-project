import { eq } from "drizzle-orm";
import { notificationBotUpdates, stores } from "@/db/schema";
import type { Database } from "@/db/types";
import { decryptChannelSecret } from "./secret-box";
import { sendTelegramDelivery, type TelegramProvider } from "./telegram-provider";
import { parseStartCommand, type TelegramUpdate } from "./telegram-update";
import { activeNotificationBot } from "./conversations/existing-owner-proof";
import { relayCopy } from "./conversations/relay-copy";
import { loadRelayBots, recipientReader } from "./conversations/relay-storage";
import { currentRecipient, privateEndpoint, sameActivation, type BotActivation } from "./conversations/recipients";
import { loadMerchantNotificationRecipient } from "./merchant-notification-recipient";
import { loadNotificationBotForTarget } from "./notification-bot";

export type MerchantAssistantInteractionOutcome = "processed" | "duplicate" | "ignored";

/**
 * Deterministic Merchant Assistant help for unmatched assistant-directed input.
 *
 * Confined to the notification_bot (Merchant Assistant) route. The Store Bot
 * keeps its commerce ingress and gets no catch-all handler. Help is answered
 * ONLY for either:
 * - the current, verified conversation recipient of the exact assistant
 *   activation (`currentRecipient`), OR
 * - the current, verified operational notification recipient (`C1` gate via
 *   `loadMerchantNotificationRecipient`, preserving independent conversation
 *   consent and never creating conversation bindings or routing to customers).
 *
 * A bot row, chat existence, a username or a successful webhook check alone is
 * never permission. Pairing `/start conv_…` and linking `/start` tokens keep
 * their existing precedence: this intercept returns "ignored" for every start
 * command. The update is claimed in the dedup table before any external send;
 * redelivered updates return "duplicate" so help cannot repeat or storm.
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
    let authorized: { ciphertext: string; locale: "ar" | "en" } | null = null;

    const destination = await currentRecipient(recipientReader(tx), bot);
    if (
      destination &&
      destination.telegramUserId === endpoint.telegramUserId &&
      destination.telegramChatId === endpoint.telegramChatId
    ) {
      const rows = await loadRelayBots(tx, bot.storeId);
      const currentBot = rows?.notificationBot ? activeNotificationBot(rows.notificationBot) : null;
      if (rows?.notificationBot && currentBot && sameActivation(currentBot, destination)) {
        authorized = {
          ciphertext: rows.notificationBot.botTokenCiphertext,
          locale: rows.store.locale,
        };
      }
    }

    if (!authorized && bot.route === "notification_bot" && bot.generation !== null) {
      const operational = await loadMerchantNotificationRecipient(tx, {
        storeId: bot.storeId,
        botId: bot.botId,
        generation: bot.generation,
        purpose: "deliver",
      });
      if (
        operational &&
        operational.telegramUserId === endpoint.telegramUserId &&
        operational.telegramChatId === endpoint.telegramChatId
      ) {
        const currentBotRow = await loadNotificationBotForTarget(tx, {
          storeId: operational.storeId,
          botId: operational.botId,
          generation: operational.generation,
        });
        if (
          currentBotRow &&
          currentBotRow.providerBotId === operational.providerBotId &&
          currentBotRow.activatedAt?.getTime() === operational.activatedAt.getTime() &&
          operational.providerBotId === bot.providerBotId &&
          operational.activatedAt.getTime() === bot.activatedAt.getTime()
        ) {
          const [store] = await tx
            .select({ locale: stores.defaultLocale })
            .from(stores)
            .where(eq(stores.id, operational.storeId))
            .limit(1);
          if (store) {
            authorized = {
              ciphertext: currentBotRow.botTokenCiphertext,
              locale: store.locale === "en" ? "en" : "ar",
            };
          }
        }
      }
    }

    if (!authorized) return null;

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
    return authorized;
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
