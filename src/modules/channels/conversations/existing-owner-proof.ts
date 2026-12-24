import { isManagerChildRow } from "../manager-identities";
import { and, eq } from "drizzle-orm";
import { channelLinkAttempts, managedBotAttempts, notificationBotAttempts, type ChannelConnection, type NotificationBot } from "@/db/schema";
import type { Executor } from "@/db/types";
import { activeManagedOwner } from "../managed-bot-binding";
import type { ExistingOwnerEvidence } from "./pairing";
import type { BotActivation, RecipientRoute } from "./recipients";

export function activeStoreBot(connection: ChannelConnection) {
  return activation(connection, "store_bot", null);
}

export function activeNotificationBot(bot: NotificationBot) {
  return activation(bot, "notification_bot", bot.generation);
}

function activation(
  row: ChannelConnection | NotificationBot,
  route: RecipientRoute,
  generation: number | null,
): (BotActivation & { username: string }) | null {
  if (isManagerChildRow(row) || row.status !== "active" || !row.activatedAt || !row.providerBotId || !row.botUsername ||
    !row.providerVerifiedAt || row.providerVerifiedAt > row.activatedAt) {
    return null;
  }
  return {
    storeId: row.storeId, route, botId: row.id, providerBotId: row.providerBotId,
    username: row.botUsername, activatedAt: row.activatedAt, generation,
    activationStamp: generation === null
      ? row.activatedAt.toISOString()
      : `${generation}:${row.activatedAt.toISOString()}`,
  };
}

export async function loadConfirmedOwnerEvidence(
  tx: Executor,
  bot: BotActivation,
  ownerUserId: string,
  // Read these fields from the same locked, active row used for bot activation.
  linked: {
    linkedTelegramUserId: string | null;
    linkedTelegramChatId: string | null;
    lastTestAt?: Date | null;
    lastTestStatus?: string | null;
  },
): Promise<ExistingOwnerEvidence | null> {
  const { linkedTelegramUserId: userId, linkedTelegramChatId: chatId } = linked;
  if (!userId || userId !== chatId || !(await activeManagedOwner(tx, bot.storeId, ownerUserId))) return null;
  const [attempt] = bot.route === "store_bot"
    ? await tx.select({
      managedId: channelLinkAttempts.managedProvisioningId,
      expectedUserId: channelLinkAttempts.expectedTelegramUserId,
    })
      .from(channelLinkAttempts)
      .where(and(
        eq(channelLinkAttempts.storeId, bot.storeId),
        eq(channelLinkAttempts.connectionId, bot.botId),
        eq(channelLinkAttempts.state, "confirmed"),
        eq(channelLinkAttempts.confirmedByUserId, ownerUserId),
        eq(channelLinkAttempts.confirmedAt, bot.activatedAt),
        eq(channelLinkAttempts.candidateTelegramUserId, userId),
        eq(channelLinkAttempts.candidateChatId, chatId),
      )).limit(1)
    : await tx.select({
      managedId: notificationBotAttempts.managedProvisioningId,
      expectedUserId: notificationBotAttempts.expectedTelegramUserId,
    })
      .from(notificationBotAttempts)
      .where(and(
        eq(notificationBotAttempts.storeId, bot.storeId),
        eq(notificationBotAttempts.botId, bot.botId),
        eq(notificationBotAttempts.state, "confirmed"),
        eq(notificationBotAttempts.confirmedByUserId, ownerUserId),
        eq(notificationBotAttempts.confirmedAt, bot.activatedAt),
        eq(notificationBotAttempts.candidateTelegramUserId, userId),
        eq(notificationBotAttempts.candidateChatId, chatId),
      )).limit(1);
  if (!attempt || (attempt.expectedUserId && attempt.expectedUserId !== userId)) return null;
  if (attempt.managedId) {
    const [managed] = await tx.select().from(managedBotAttempts).where(and(
      eq(managedBotAttempts.id, attempt.managedId),
      eq(managedBotAttempts.storeId, bot.storeId),
      eq(managedBotAttempts.ownerId, ownerUserId),
      eq(managedBotAttempts.purpose, bot.route === "store_bot" ? "storefront" : "merchant"),
      eq(managedBotAttempts.childBotId, bot.providerBotId),
      eq(managedBotAttempts.telegramUserId, userId),
    )).limit(1);
    if (!managed?.provisionedAt || managed.revokedAt) return null;
  }
  return {
    source: attempt.managedId ? "managed_owner" : "confirmed_link",
    storeId: bot.storeId, botId: bot.botId, providerBotId: bot.providerBotId, ownerUserId,
    telegramUserId: userId, telegramChatId: chatId, privateChatActivationStamp: bot.activationStamp, revoked: false,
    testedAt: bot.route === "notification_bot" && linked.lastTestStatus === "sent" &&
      linked.lastTestAt && linked.lastTestAt >= bot.activatedAt ? linked.lastTestAt : null,
  };
}
