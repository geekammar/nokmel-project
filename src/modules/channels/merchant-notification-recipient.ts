import { isManagerIdentity } from "./manager-identities";
import { and, desc, eq } from "drizzle-orm";
import {
  managedBotAttempts,
  notificationBotAttempts,
  notificationBots,
  stores,
  type NotificationBot,
} from "@/db/schema";
import type { Executor } from "@/db/types";
import { activeEnrolledManagedOwner } from "./managed-bot-binding";
import { hasLockedActiveOwner } from "../identity";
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

export type MerchantRecipientIneligibilityReason =
  | "not_configured"
  | "linking"
  | "revoked"
  | "store_suspended"
  | "recipient_unverified"
  | "test_required"
  | "target_inactive";

export type MerchantRecipientEligibility =
  | {
      eligible: true;
      managed: boolean;
      testedAt: Date;
      recipient: MerchantNotificationRecipient;
    }
  | {
      eligible: false;
      reason: MerchantRecipientIneligibilityReason;
      managed: boolean;
      testedAt: Date | null;
    };

async function verifyConfirmedBotRecipient(
  executor: Executor,
  input: {
    storeId: string;
    bot: NotificationBot;
    generation: number;
    purpose: "test" | "deliver";
    ownerUserId?: string;
  },
): Promise<
  | { ok: true; recipient: MerchantNotificationRecipient }
  | { ok: false; managed: boolean; testedAt: Date | null }
> {
  const { bot, storeId, generation } = input;
  if (
    bot.status !== "active" ||
    bot.generation !== generation ||
    !bot.providerBotId || isManagerIdentity(bot.providerBotId, bot.botUsername) ||
    !bot.botUsername ||
    !bot.providerVerifiedAt ||
    !bot.activatedAt ||
    bot.providerVerifiedAt > bot.activatedAt
  ) {
    return { ok: false, managed: false, testedAt: null };
  }

  // The recipient chat must be the owner's private chat.
  const userId = bot.linkedTelegramUserId;
  const chatId = bot.linkedTelegramChatId;
  if (!userId || !chatId || userId !== chatId) {
    return { ok: false, managed: false, testedAt: null };
  }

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
      eq(notificationBotAttempts.storeId, storeId),
      eq(notificationBotAttempts.botId, bot.id),
      eq(notificationBotAttempts.state, "confirmed"),
      eq(notificationBotAttempts.confirmedAt, bot.activatedAt),
      eq(notificationBotAttempts.candidateTelegramUserId, userId),
      eq(notificationBotAttempts.candidateChatId, chatId),
    ))
    .orderBy(desc(notificationBotAttempts.createdAt), desc(notificationBotAttempts.id))
    .limit(1);

  const testedAt =
    bot.lastTestStatus === "sent" &&
    bot.lastTestAt &&
    bot.lastTestAt >= bot.activatedAt
      ? bot.lastTestAt
      : null;

  if (!attempt?.confirmedByUserId || (attempt.expectedUserId && attempt.expectedUserId !== userId)) {
    return { ok: false, managed: Boolean(attempt?.managedId), testedAt };
  }

  // The confirming actor must be a current active owner. For purpose `test`
  // the calling owner must also be that same current active owner.
  const ownerUserId = input.purpose === "test" ? input.ownerUserId : attempt.confirmedByUserId;
  if (!ownerUserId || ownerUserId !== attempt.confirmedByUserId) {
    return { ok: false, managed: Boolean(attempt.managedId), testedAt };
  }
  if (attempt.managedId
    ? !(await activeEnrolledManagedOwner(executor, storeId, ownerUserId))
    : !(await hasLockedActiveOwner(executor, storeId, ownerUserId))) {
    return { ok: false, managed: Boolean(attempt.managedId), testedAt };
  }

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
        eq(managedBotAttempts.storeId, storeId),
        eq(managedBotAttempts.ownerId, ownerUserId),
        eq(managedBotAttempts.purpose, "merchant"),
        eq(managedBotAttempts.childBotId, bot.providerBotId),
        eq(managedBotAttempts.telegramUserId, userId),
      ))
      .limit(1);
    if (!managedAttempt?.provisionedAt || managedAttempt.revokedAt) {
      return { ok: false, managed: true, testedAt };
    }
    managed = true;
  }

  return {
    ok: true,
    recipient: {
      storeId,
      botId: bot.id,
      generation,
      providerBotId: bot.providerBotId,
      ownerUserId,
      telegramUserId: userId,
      telegramChatId: chatId,
      activatedAt: bot.activatedAt,
      testedAt,
      managed,
    },
  };
}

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
  if (!bot) return null;

  const verified = await verifyConfirmedBotRecipient(executor, {
    storeId: input.storeId,
    bot,
    generation: input.generation,
    purpose: input.purpose,
    ownerUserId: input.ownerUserId,
  });
  if (!verified.ok) return null;

  if (input.purpose === "deliver") {
    // Operational delivery additionally requires a successful test for the
    // current generation and an active target at the same generation.
    if (!verified.recipient.testedAt) return null;
    const target = await loadActiveMerchantTarget(executor, input.storeId);
    if (!target || target.botId !== input.botId || target.generation !== input.generation) {
      return null;
    }
  }

  return verified.recipient;
}

/**
 * Inspects C1 operational recipient eligibility for the server-owned readiness
 * read model using the exact same verification chain as `loadMerchantNotificationRecipient`.
 */
export async function inspectMerchantNotificationRecipient(
  executor: Executor,
  input: { storeId: string },
): Promise<MerchantRecipientEligibility> {
  const [store] = await executor
    .select({ status: stores.status })
    .from(stores)
    .where(eq(stores.id, input.storeId))
    .limit(1);
  const [bot] = await executor
    .select()
    .from(notificationBots)
    .where(and(
      eq(notificationBots.storeId, input.storeId),
      eq(notificationBots.provider, "telegram"),
    ))
    .limit(1);

  if (!bot) {
    return { eligible: false, reason: "not_configured", managed: false, testedAt: null };
  }
  if (bot.status === "revoked") {
    return { eligible: false, reason: "revoked", managed: false, testedAt: null };
  }
  if (bot.status === "linking") {
    return { eligible: false, reason: "linking", managed: false, testedAt: null };
  }

  const verified = await verifyConfirmedBotRecipient(executor, {
    storeId: input.storeId,
    bot,
    generation: bot.generation,
    purpose: "deliver",
  });
  if (!verified.ok) {
    return {
      eligible: false,
      reason: store?.status === "suspended" ? "store_suspended" : "recipient_unverified",
      managed: verified.managed,
      testedAt: verified.testedAt,
    };
  }
  if (!verified.recipient.testedAt) {
    return {
      eligible: false,
      reason: "test_required",
      managed: verified.recipient.managed,
      testedAt: null,
    };
  }
  const target = await loadActiveMerchantTarget(executor, input.storeId);
  if (!target || target.botId !== bot.id || target.generation !== bot.generation) {
    return {
      eligible: false,
      reason: "target_inactive",
      managed: verified.recipient.managed,
      testedAt: verified.recipient.testedAt,
    };
  }

  return {
    eligible: true,
    managed: verified.recipient.managed,
    testedAt: verified.recipient.testedAt,
    recipient: verified.recipient,
  };
}
