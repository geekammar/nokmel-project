import { and, desc, eq, sql } from "drizzle-orm";
import {
  channelBuyers,
  channelConnections,
  conversationDeliveries,
  conversationTelegramBindings,
  conversationTelegramPolicies,
  memberships,
  notificationBots,
  stores,
  users,
} from "@/db/schema";
import type { Database } from "@/db/types";
import { conversationsEnabled, type DeliveryRoute } from "@/modules/conversations";
import { activeNotificationBot, activeStoreBot } from "./existing-owner-proof";
import type { BotActivation, RecipientRoute } from "./recipients";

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
  merchantRelayDisabled: boolean;
  storeBotFallbackEnabled: boolean;
  primary: RecipientRoute | "dashboard";
  notificationBot: {
    status: ConversationEndpointStatus;
    configured: boolean;
    active: boolean;
    consented: boolean;
    tested: boolean;
  };
  storeBot: {
    status: ConversationEndpointStatus;
    configured: boolean;
    active: boolean;
    consented: boolean;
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

async function activeBindingUser(db: Database, storeId: string, binding: BindingRow): Promise<boolean> {
  const [row] = await db.select({ id: memberships.id })
    .from(memberships)
    .innerJoin(stores, eq(stores.id, memberships.storeId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(
      eq(memberships.storeId, storeId),
      eq(memberships.userId, binding.userId),
      eq(memberships.status, "active"),
      eq(users.status, "active"),
      sql`${stores.status} <> 'suspended'`,
    )).limit(1);
  return Boolean(row);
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
  options: { fallbackEnabled: boolean; tested: boolean },
): Promise<{
  status: ConversationEndpointStatus;
  configured: boolean;
  active: boolean;
  consented: boolean;
  tested: boolean;
}> {
  const configured = Boolean(bot);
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
  if (route === "store_bot" && !options.fallbackEnabled) {
    return { status: "fallback_off", configured, active, consented, tested: Boolean(binding.testedAt) };
  }
  if (!bindingMatches(binding, bot)) {
    return { status: "stale", configured, active, consented: false, tested: Boolean(binding.testedAt) };
  }
  if (!(await activeBindingUser(db, storeId, binding))) {
    return { status: "unavailable", configured, active, consented, tested: Boolean(binding.testedAt) };
  }
  if (route === "notification_bot" && (!binding.testedAt || binding.testedAt < binding.verifiedAt)) {
    return { status: "untested", configured, active, consented, tested: false };
  }
  return { status: "ready", configured, active, consented, tested: Boolean(binding.testedAt) };
}

async function loadBuyerStoreBot(
  db: Database,
  storeId: string,
  buyerId?: string,
): Promise<{ bot: BotActivation; buyer: typeof channelBuyers.$inferSelect } | null> {
  if (!buyerId) return null;
  const [row] = await db.select({
    buyer: channelBuyers,
    connection: channelConnections,
  }).from(channelBuyers)
    .innerJoin(channelConnections, and(
      eq(channelConnections.storeId, channelBuyers.storeId),
      eq(channelConnections.id, channelBuyers.connectionId),
    ))
    .where(and(
      eq(channelBuyers.storeId, storeId),
      eq(channelBuyers.id, buyerId),
      eq(channelConnections.provider, "telegram"),
    )).limit(1);
  if (!row) return null;
  const bot = activeStoreBot(row.connection);
  if (!bot || bot.botId !== row.buyer.connectionId || bot.providerBotId !== row.buyer.providerBotId) return null;
  return { bot, buyer: row.buyer };
}

/**
 * Opaque delivery destination for a buyer reply on the current Store Bot.
 * The worker owns transport interpretation; the payload is versioned so D can
 * hand C a stable, self-describing route without sharing DB rows.
 */
export async function resolveBuyerDeliveryRoute(
  db: Database,
  storeId: string,
  buyerId: string,
): Promise<DeliveryRoute> {
  if (!conversationsEnabled(storeId)) return { kind: "unavailable" };
  const selected = await loadBuyerStoreBot(db, storeId, buyerId);
  if (!selected) return { kind: "unavailable" };
  const { bot, buyer } = selected;
  if (!/^[1-9]\d{0,19}$/.test(buyer.providerUserId)) return { kind: "unavailable" };
  const destination = JSON.stringify({
    v: 1,
    kind: "buyer",
    connectionId: bot.botId,
    providerBotId: bot.providerBotId,
    chatId: buyer.providerUserId,
  });
  if (destination.length > 200) return { kind: "unavailable" };
  return {
    kind: "relay",
    destination,
    stamp: `${bot.providerBotId}:${bot.activationStamp}`,
  };
}

export async function loadConversationRouteReadiness(
  db: Database,
  storeId: string,
  buyerId?: string,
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
    .orderBy(desc(conversationTelegramBindings.consentedAt));

  const latestBinding = (route: RecipientRoute, botId: string | null) => bindings.find((binding) =>
    (route === "store_bot" ? binding.storeBotId === botId : binding.notificationBotId === botId)) ??
    bindings.find((binding) => route === "store_bot" ? binding.storeBotId !== null : binding.notificationBotId !== null) ??
    null;

  const merchantRelayDisabled = Boolean(policy?.merchantRelayDisabledAt);
  const storeBotFallbackEnabled = policy?.storeBotFallbackEnabled === true;
  const disabled = !featureEnabled || merchantRelayDisabled || store?.status === "suspended";

  const notification = disabled
    ? { status: "disabled" as const, configured: Boolean(merchantBot), active: Boolean(merchantBot), consented: false, tested: false }
    : await endpointStatus(db, storeId, "notification_bot", merchantBot,
      latestBinding("notification_bot", merchantBot?.botId ?? null),
      { fallbackEnabled: true, tested: false });
  const storeResult = disabled
    ? { status: "disabled" as const, configured: Boolean(storeBot), active: Boolean(storeBot), consented: false, tested: false }
    : await endpointStatus(db, storeId, "store_bot", storeBot,
      latestBinding("store_bot", storeBot?.botId ?? null),
      { fallbackEnabled: storeBotFallbackEnabled, tested: false });

  const buyer = await loadBuyerStoreBot(db, storeId, buyerId);
  const buyerReply = featureEnabled && buyer && buyer.buyer.storeId === storeId
    ? "ready" as const
    : "unavailable" as const;

  const [delivery] = await db.select({
    pending: sql<number>`count(*) filter (where ${conversationDeliveries.status} in ('pending', 'claimed'))`,
    sent: sql<number>`count(*) filter (where ${conversationDeliveries.status} = 'sent')`,
    failed: sql<number>`count(*) filter (where ${conversationDeliveries.status} = 'failed')`,
    unknown: sql<number>`count(*) filter (where ${conversationDeliveries.status} = 'unknown')`,
  }).from(conversationDeliveries).where(eq(conversationDeliveries.storeId, storeId));

  return {
    featureEnabled,
    merchantRelayDisabled,
    storeBotFallbackEnabled,
    primary: notification.status === "ready" ? "notification_bot"
      : storeResult.status === "ready" ? "store_bot" : "dashboard",
    notificationBot: notification,
    storeBot: storeResult,
    buyerReply: { status: buyerReply },
    deliveryHealth: {
      pending: count(delivery?.pending),
      sent: count(delivery?.sent),
      failed: count(delivery?.failed),
      unknown: count(delivery?.unknown),
    },
  };
}
