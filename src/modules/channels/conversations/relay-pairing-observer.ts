import { conversationsEnabled } from "@/modules/conversations";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { conversationTelegramChallenges as challenges } from "@/db/schema";
import type { Database } from "@/db/types";
import { activeManagedOwner } from "../managed-bot-binding";
import { decryptChannelSecret, hashChannelSecret } from "../secret-box";
import { sendTelegramDelivery, type TelegramProvider } from "../telegram-provider";
import type { TelegramUpdate } from "../telegram-update";
import { activePairingRow, challengeActivation, pairingStorage } from "./pairing-storage";
import { isRecipientPairingStart, observeRecipientPairing } from "./pairing";
import { privateEndpoint, sameActivation, type BotActivation } from "./recipients";
import { recipientReader } from "./relay-storage";

export async function interceptConversationPairing(
  db: Database, bot: BotActivation | null, update: TelegramUpdate, provider: TelegramProvider,
) {
  const message = update.message;
  if (!message?.text || !isRecipientPairingStart(message.text)) return false;
  if (!bot || !conversationsEnabled(bot.storeId)) return false;
  const sender = message && privateEndpoint(message);
  if (!sender) return true;
  const port = pairingStorage(db, bot.storeId, bot.route);
  const result = await observeRecipientPairing(port, bot, update);
  if (typeof result === "string") return true;
  const delivery = await db.transaction(async (tx) => {
    const current = await activePairingRow(tx, bot.storeId, bot.route);
    if (!current || !sameActivation(bot, current.bot) || (await recipientReader(tx).loadRecipientState(bot.storeId))?.preference?.enabled === false) return null;
    const [challenge] = await tx.select({ ownerId: challenges.ownerUserId }).from(challenges)
      .where(and(challengeActivation(bot), eq(challenges.confirmationHash, hashChannelSecret(result.confirmationCode)),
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
