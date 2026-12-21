import { isProtectedRenderStaging, isSyntheticStagingConversation } from "@/shared/staging-conversations";
import { stagingTelegramStoreEnabled } from "@/shared/staging-telegram";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  channelConnections,
  conversationDeliveries,
  conversationTelegramBindings,
  conversationTelegramPolicies,
  notificationBots,
  stores,
} from "@/db/schema";
import type { Database } from "@/db/types";
import { conversationsEnabled } from "@/modules/conversations";
import { activeManagedOwner } from "../managed-bot-binding";
import { activeNotificationBot, activeStoreBot, loadConfirmedOwnerEvidence } from "./existing-owner-proof";
import { getRecipientEligibility, type BotActivation, type RecipientRoute } from "./recipients";
import { buyerTelegramDestination, recipientReader } from "./relay-storage";

/**
 * A redacted destination summary for the authenticated inbox. It never exposes
 * provider bot tokens, chats or binding IDs; dashboard components only need to
 * know where a merchant alert would go and why a route is not ready.
 */
export type ConversationEndpointStatus =
  | "ready"
  | "disabled"
  | "not_configured"
  | "inactive"
  | "revoked"
  | "stale"
  | "unpaired"
  | "untested"
  | "fallback_off"
  | "unavailable";

export type ConversationRouteReadiness = {
  featureEnabled: boolean;
  dashboardOnly?: true;
  merchantRelayDisabled: boolean;
  storeBotFallbackEnabled: boolean;
  primary: RecipientRoute | "dashboard";
  notificationBot: {
    status: ConversationEndpointStatus;
    configured: boolean;
    active: boolean;
    consented: boolean;
    tested: boolean;
    /** Current owner evidence exists for a one-action consent reuse. */
    reuseAvailable: boolean;
  };
  storeBot: {
    status: ConversationEndpointStatus;
    configured: boolean;
    active: boolean;
    consented: boolean;
    /** Current owner evidence exists for a one-action consent reuse. */
    reuseAvailable: boolean;
  };
  buyerReply: {
    status: "ready" | "unavailable";
  };
  deliveryHealth: {
    pending: number;
    sent: number;
    failed: number;
    unknown: number;
  };
};

type BindingRow = typeof conversationTelegramBindings.$inferSelect;

function count(value: unknown): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function bindingMatches(binding: BindingRow, bot: BotActivation): boolean {
  return binding.activationStamp === bot.activationStamp &&
    binding.providerBotId === bot.providerBotId &&
    binding.chatId === binding.telegramUserId &&
    /^[1-9]\d{0,19}$/.test(binding.telegramUserId) &&
    binding.verifiedAt >= bot.activatedAt &&
    binding.consentedAt >= binding.verifiedAt;
}

async function endpointStatus(
  db: Database,
  storeId: string,
  route: RecipientRoute,
  bot: BotActivation | null,
  binding: BindingRow | null,
  configured: boolean,
  fallbackEnabled: boolean,
): Promise<{
  status: ConversationEndpointStatus;
  configured: boolean;
  active: boolean;
  consented: boolean;
  tested: boolean;
}> {
  const active = Boolean(bot);
  const consented = Boolean(binding && !binding.revokedAt && binding.consentedAt);
  if (!bot) {
    return {
      status: binding?.revokedAt ? "revoked" : configured ? "inactive" : "not_configured",
      configured, active, consented, tested: Boolean(binding?.testedAt),
    };
  }
  if (!binding) return { status: "unpaired", configured, active, consented, tested: false };
  if (binding.revokedAt) return { status: "revoked", configured, active, consented, tested: Boolean(binding.testedAt) };
  if (route === "store_bot" && !fallbackEnabled) {
    return { status: "fallback_off", configured, active, consented, tested: Boolean(binding.testedAt) };
  }
  if (!bindingMatches(binding, bot)) {
    // The recorded test belongs to an older activation, never the current one.
    return { status: "stale", configured, active, consented: false, tested: false };
  }
  if (!(await activeManagedOwner(db, storeId, binding.userId))) {
    return { status: "unavailable", configured, active, consented, tested: Boolean(binding.testedAt) };
  }
  if (route === "notification_bot" && (!binding.testedAt || binding.testedAt < binding.verifiedAt)) {
    return { status: "untested", configured, active, consented, tested: false };
  }
  return { status: "ready", configured, active, consented, tested: Boolean(binding.testedAt) };
}

export async function loadConversationRouteReadiness(
  db: Database,
  storeId: string,
  buyerId?: string,
  ownerUserId?: string,
): Promise<ConversationRouteReadiness> {
  const featureEnabled = conversationsEnabled(storeId);
  const [store] = await db.select({ status: stores.status }).from(stores)
    .where(eq(stores.id, storeId)).limit(1);
  const [policy] = await db.select().from(conversationTelegramPolicies)
    .where(eq(conversationTelegramPolicies.storeId, storeId)).limit(1);
  const [connection] = await db.select().from(channelConnections).where(and(
    eq(channelConnections.storeId, storeId),
    eq(channelConnections.provider, "telegram"),
  )).limit(1);
  const [notificationBot] = await db.select().from(notificationBots).where(and(
    eq(notificationBots.storeId, storeId),
    eq(notificationBots.provider, "telegram"),
  )).orderBy(desc(notificationBots.generation)).limit(1);

  const storeBot = connection ? activeStoreBot(connection) : null;
  const merchantBot = notificationBot ? activeNotificationBot(notificationBot) : null;
  const bindings = await db.select().from(conversationTelegramBindings)
    .where(eq(conversationTelegramBindings.storeId, storeId))
    .orderBy(sql`${conversationTelegramBindings.revokedAt} is not null`, desc(conversationTelegramBindings.consentedAt));

  const latestBinding = (route: RecipientRoute, botId: string | null) => bindings.find((binding) =>
    botId !== null && (route === "store_bot" ? binding.storeBotId === botId : binding.notificationBotId === botId)) ??
    bindings.find((binding) => route === "store_bot" ? binding.storeBotId !== null : binding.notificationBotId !== null) ??
    null;

  const transportBlocked = isProtectedRenderStaging() && !stagingTelegramStoreEnabled(storeId);
  const merchantRelayDisabled = transportBlocked || Boolean(policy?.merchantRelayDisabledAt);
  const storeBotFallbackEnabled = !transportBlocked && policy?.storeBotFallbackEnabled === true;
  const disabled = !featureEnabled || merchantRelayDisabled || store?.status !== "active";

  // One-action consent reuse requires the current owner's confirmed private-chat
  // evidence for the active bot generation. The pairing write still rechecks it.
  const reuseAvailable = (route: RecipientRoute, bot: BotActivation | null) =>
    ownerUserId && bot
      ? loadConfirmedOwnerEvidence(db, bot, ownerUserId, route === "notification_bot"
        ? {
          linkedTelegramUserId: notificationBot?.linkedTelegramUserId ?? null,
          linkedTelegramChatId: notificationBot?.linkedTelegramChatId ?? null,
          lastTestAt: notificationBot?.lastTestAt,
          lastTestStatus: notificationBot?.lastTestStatus,
        }
        : {
          linkedTelegramUserId: connection?.linkedTelegramUserId ?? null,
          linkedTelegramChatId: connection?.linkedTelegramChatId ?? null,
        }).then((evidence) => Boolean(evidence))
      : Promise.resolve(false);

  const notification = disabled
    ? {
        status: "disabled" as const, configured: Boolean(notificationBot), active: Boolean(merchantBot),
        consented: false, tested: false, reuseAvailable: false,
      }
    : {
        ...(await endpointStatus(db, storeId, "notification_bot", merchantBot,
          latestBinding("notification_bot", merchantBot?.botId ?? null),
          Boolean(notificationBot), true)),
        reuseAvailable: await reuseAvailable("notification_bot", merchantBot),
      };
  const storeResult = disabled
    ? {
        status: "disabled" as const, configured: Boolean(connection), active: Boolean(storeBot),
        consented: false, tested: false, reuseAvailable: false,
      }
    : {
        ...(await endpointStatus(db, storeId, "store_bot", storeBot,
          latestBinding("store_bot", storeBot?.botId ?? null),
          Boolean(connection), storeBotFallbackEnabled)),
        reuseAvailable: await reuseAvailable("store_bot", storeBot),
      };

  const { eligibility, buyer } = await db.transaction(async (tx) => ({
    eligibility: await getRecipientEligibility(recipientReader(tx), storeId),
    buyer: buyerId && !transportBlocked ? await buyerTelegramDestination(tx, storeId, buyerId) : null,
  }));

  const [delivery] = await db.select({
    pending: sql<number>`count(*) filter (where ${conversationDeliveries.status} in ('pending', 'claimed'))`,
    sent: sql<number>`count(*) filter (where ${conversationDeliveries.status} = 'sent')`,
    failed: sql<number>`count(*) filter (where ${conversationDeliveries.status} = 'failed')`,
    unknown: sql<number>`count(*) filter (where ${conversationDeliveries.status} = 'unknown')`,
  }).from(conversationDeliveries).where(eq(conversationDeliveries.storeId, storeId));

  return {
    featureEnabled,
    ...(isSyntheticStagingConversation(storeId) ? { dashboardOnly: true as const } : {}),
    merchantRelayDisabled,
    storeBotFallbackEnabled,
    primary: transportBlocked ? "dashboard" : eligibility.primary,
    notificationBot: notification.status === "ready" ? { ...notification, status: eligibility.notificationBot } : notification,
    storeBot: storeResult.status === "ready" ? { ...storeResult, status: eligibility.storeBot } : storeResult,
    buyerReply: { status: buyer ? "ready" : "unavailable" },
    deliveryHealth: {
      pending: count(delivery?.pending),
      sent: count(delivery?.sent),
      failed: count(delivery?.failed),
      unknown: count(delivery?.unknown),
    },
  };
}
