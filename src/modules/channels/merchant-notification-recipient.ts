import { and, desc, eq } from "drizzle-orm";
import {
  managedBotAttempts,
  notificationBotAttempts,
  notificationBots,
} from "@/db/schema";
import type { Executor } from "@/db/types";
import { activeManagedOwner } from "./managed-bot-binding";
import { loadActiveMerchantTarget } from "../notifications";

/**
 * C1 current operational recipient gate.
 *
 * Verifies the complete authorization chain for a merchant notification
 * recipient before any external send:
 *
 * - the current active notification bot with the expected generation and
 *   provider identity;
 * - the exact confirmed linking attempt recorded at the activation timestamp,
 *   with a private numeric chat (user id === chat id);
 * - the current active store owner, user and membership;
 * - the current managed provisioning proof where the connection was managed;
 * - for purpose `deliver`: a successful test for the current generation and an
 *   active target at the same generation;
 * - for purpose `test`: the authorized confirmed connection may test before it
 *   has a successful test.
 *
 * The returned snapshot is internal to the channel layer: provider credentials
 * and private proof are never exposed through it. Authorization failures fail
 * closed with `null`; the caller decides the surface code.
 */
export type MerchantNotificationRecipient = {
  storeId: string;
  botId: string;
  generation: number;
  providerBotId: string;
  ownerUserId: string;
  telegramUserId: string;
  telegramChatId: string;
  activatedAt: Date;
  /** Successful test timestamp for the current generation, if any. */
  testedAt: Date | null;
  managed: boolean;
};

export async function loadMerchantNotificationRecipient(
  executor: Executor,
  input: {
    storeId: string;
    botId: string;
    generation: number;
    purpose: "test" | "deliver";
    /** Required for `test`; ignored for `deliver` (the confirmed owner applies). */
    ownerUserId?: string;
  },
): Promise<MerchantNotificationRecipient | null> {
  const [bot] = await executor
    .select()
    .from(notificationBots)
    .where(and(
      eq(notificationBots.id, input.botId),
      eq(notificationBots.storeId, input.storeId),
      eq(notificationBots.provider, "telegram"),
    ))
    .limit(1);
  if (
    !bot ||
    bot.status !== "active" ||
    bot.generation !== input.generation ||
    !bot.providerBotId ||
    !bot.botUsername ||
    !bot.providerVerifiedAt ||
    !bot.activatedAt ||
    bot.providerVerifiedAt > bot.activatedAt
  ) {
    return null;
  }
  // The recipient chat must be the owner's private chat.
  const userId = bot.linkedTelegramUserId;
  const chatId = bot.linkedTelegramChatId;
  if (!userId || !chatId || userId !== chatId) return null;

  // The exact linking attempt confirmed at this activation, by the same
  // Telegram actor and private chat.
  const [attempt] = await executor
    .select({
      confirmedByUserId: notificationBotAttempts.confirmedByUserId,
      managedId: notificationBotAttempts.managedProvisioningId,
      expectedUserId: notificationBotAttempts.expectedTelegramUserId,
    })
    .from(notificationBotAttempts)
    .where(and(
      eq(notificationBotAttempts.storeId, input.storeId),
      eq(notificationBotAttempts.botId, input.botId),
      eq(notificationBotAttempts.state, "confirmed"),
      eq(notificationBotAttempts.confirmedAt, bot.activatedAt),
      eq(notificationBotAttempts.candidateTelegramUserId, userId),
      eq(notificationBotAttempts.candidateChatId, chatId),
    ))
    .orderBy(desc(notificationBotAttempts.createdAt), desc(notificationBotAttempts.id))
    .limit(1);
  if (!attempt?.confirmedByUserId || (attempt.expectedUserId && attempt.expectedUserId !== userId)) {
    return null;
  }

  // The confirming actor must be a current active owner. For purpose `test`
  // the calling owner must also be that same current active owner.
  const ownerUserId = input.purpose === "test" ? input.ownerUserId : attempt.confirmedByUserId;
  if (!ownerUserId || ownerUserId !== attempt.confirmedByUserId) return null;
  if (!(await activeManagedOwner(executor, input.storeId, ownerUserId))) return null;

  // Managed provisioning proof, when the connection was managed.
  let managed = false;
  if (attempt.managedId) {
    const [managedAttempt] = await executor
      .select({
        provisionedAt: managedBotAttempts.provisionedAt,
        revokedAt: managedBotAttempts.revokedAt,
      })
      .from(managedBotAttempts)
      .where(and(
        eq(managedBotAttempts.id, attempt.managedId),
        eq(managedBotAttempts.storeId, input.storeId),
        eq(managedBotAttempts.ownerId, ownerUserId),
        eq(managedBotAttempts.purpose, "merchant"),
        eq(managedBotAttempts.childBotId, bot.providerBotId),
        eq(managedBotAttempts.telegramUserId, userId),
      ))
      .limit(1);
    if (!managedAttempt?.provisionedAt || managedAttempt.revokedAt) return null;
    managed = true;
  }

  const testedAt =
    bot.lastTestStatus === "sent" &&
    bot.lastTestAt &&
    bot.lastTestAt >= bot.activatedAt
      ? bot.lastTestAt
      : null;

  if (input.purpose === "deliver") {
    // Operational delivery additionally requires a successful test for the
    // current generation and an active target at the same generation.
    if (!testedAt) return null;
    const target = await loadActiveMerchantTarget(executor, input.storeId);
    if (!target || target.botId !== input.botId || target.generation !== input.generation) {
      return null;
    }
  }

  return {
    storeId: input.storeId,
    botId: input.botId,
    generation: input.generation,
    providerBotId: bot.providerBotId,
    ownerUserId,
    telegramUserId: userId,
    telegramChatId: chatId,
    activatedAt: bot.activatedAt,
    testedAt,
    managed,
  };
}
