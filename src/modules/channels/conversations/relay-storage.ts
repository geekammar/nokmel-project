import { and, eq, isNull, lt, or } from "drizzle-orm";
import {
  channelBuyers, channelConnections, conversationTelegramBindings as bindings,
  conversationTelegramPolicies as policies, notificationBots, stores,
} from "@/db/schema";
import type { Transaction } from "@/db/types";
import { conversationsEnabled, type DeliveryRoute, type RelayRoute } from "@/modules/conversations";
import { activeManagedOwner } from "../managed-bot-binding";
import { isUuid } from "../validation";
import { activeNotificationBot, activeStoreBot } from "./existing-owner-proof";
import {
  revalidateRecipient, type BotActivation, type RecipientReader, type VerifiedDestination,
} from "./recipients";

export function endpointNamespace(bot: Pick<BotActivation, "route" | "botId" | "providerBotId">) {
  return `${bot.route}:${bot.botId}:${bot.providerBotId}`;
}

export function activationKey(bot: BotActivation) {
  return `${endpointNamespace(bot)}:${bot.activationStamp}`;
}

export async function loadRelayBots(tx: Transaction, storeId: string) {
  const [store] = await tx.select({
    status: stores.status,
    locale: stores.defaultLocale,
    labelOverrides: stores.storefrontLabelOverrides,
  })
    .from(stores).where(eq(stores.id, storeId)).for("share");
  if (store?.status !== "active" || !conversationsEnabled(storeId)) return null;
  const [storeBot] = await tx.select().from(channelConnections)
    .where(and(eq(channelConnections.storeId, storeId), eq(channelConnections.provider, "telegram"))).for("share");
  const [notificationBot] = await tx.select().from(notificationBots)
    .where(and(eq(notificationBots.storeId, storeId), eq(notificationBots.provider, "telegram"))).for("share");
  return { store, storeBot, notificationBot };
}

export function recipientReader(tx: Transaction): RecipientReader {
  return {
    async loadRecipientState(storeId) {
      const rows = await loadRelayBots(tx, storeId);
      if (!rows) return null;
      const [policy] = await tx.select().from(policies).where(eq(policies.storeId, storeId)).for("share");
      const grants = await tx.select().from(bindings)
        .where(and(eq(bindings.storeId, storeId), isNull(bindings.revokedAt))).for("share");
      const endpoints = [];
      const active = [
        rows.storeBot && activeStoreBot(rows.storeBot),
        rows.notificationBot && activeNotificationBot(rows.notificationBot),
      ];
      for (const bot of active) {
        if (!bot) continue;
        const grant = grants.find((row) =>
          (bot.route === "store_bot" ? row.storeBotId : row.notificationBotId) === bot.botId);
        endpoints.push({
          activeBot: bot,
          deliveryUnreachable: Boolean(grant?.unreachableAt &&
            (!grant.testedAt || grant.unreachableAt >= grant.testedAt)),
          ownerActive: grant ? await activeManagedOwner(tx, storeId, grant.userId) : false,
          binding: grant ? {
            ...bot, id: grant.id, ownerUserId: grant.userId,
            providerBotId: grant.providerBotId, activationStamp: grant.activationStamp,
            telegramUserId: grant.telegramUserId, telegramChatId: grant.chatId,
            verifiedAt: grant.verifiedAt, testedAt: grant.testedAt,
            consentedAt: grant.consentedAt, revokedAt: grant.revokedAt,
          } : null,
        });
      }
      return {
        storeId, storeUsable: true, featureEnabled: true, endpoints,
        preference: policy ? {
          storeId, enabled: !policy.merchantRelayDisabledAt, storeBotFallbackEnabled: policy.storeBotFallbackEnabled,
        } : null,
      };
    },
  };
}

export function merchantRelayRoute(destination: VerifiedDestination | null): DeliveryRoute {
  return destination
    ? { kind: "relay", destination: `merchant:${destination.bindingId}`, stamp: activationKey(destination) }
    : { kind: "unavailable" };
}

export async function buyerTelegramDestination(tx: Transaction, storeId: string, buyerId: string) {
  const rows = await loadRelayBots(tx, storeId);
  const bot = rows?.storeBot && activeStoreBot(rows.storeBot);
  if (!bot) return null;
  const [buyer] = await tx.select().from(channelBuyers).where(and(
    eq(channelBuyers.storeId, storeId), eq(channelBuyers.id, buyerId), eq(channelBuyers.connectionId, bot.botId),
    eq(channelBuyers.providerBotId, bot.providerBotId),
  )).for("share");
  if (!buyer || !/^[1-9]\d{0,19}$/.test(buyer.providerUserId)) return null;
  return { ...bot, telegramChatId: buyer.providerUserId, ciphertext: rows.storeBot.botTokenCiphertext,
    buyer, locale: buyer.locale, bindingId: null };
}

/** Shared producer contract for Telegram and authenticated dashboard replies. */
export async function buyerRelayRoute(tx: Transaction, storeId: string, buyerId: string): Promise<DeliveryRoute> {
  const buyer = await buyerTelegramDestination(tx, storeId, buyerId);
  return buyer ? buyerRouteFor(buyer) : { kind: "unavailable" };
}

/** Versioned outbox format shared with the dashboard producer. */
export function buyerRouteFor(bot: BotActivation & { telegramChatId: string }): RelayRoute {
  return {
    kind: "relay",
    destination: JSON.stringify({
      v: 1, kind: "buyer", connectionId: bot.botId, providerBotId: bot.providerBotId, chatId: bot.telegramChatId,
    }),
    stamp: `${bot.providerBotId}:${bot.activationStamp}`,
  };
}

export async function plannedMerchant(tx: Transaction, storeId: string, route: RelayRoute) {
  const bindingId = route.destination.slice("merchant:".length);
  if (!route.destination.startsWith("merchant:") || !isUuid(bindingId)) return null;
  const reader = recipientReader(tx);
  const state = await reader.loadRecipientState(storeId);
  const endpoint = state?.endpoints.find(({ binding }) => binding?.id === bindingId);
  const binding = endpoint?.binding;
  if (!state || !endpoint || !binding || activationKey(binding) !== route.stamp) return null;
  // Validate the planned recipient even when it is unreachable, so queued
  // jobs can use a currently authorized fallback without retrying that bot.
  const deliveryUnreachable = endpoint.deliveryUnreachable === true;
  const eligibility = { ...state, endpoints: state.endpoints.map((candidate) =>
    candidate === endpoint ? { ...candidate, deliveryUnreachable: false } : candidate) };
  const destination = await revalidateRecipient({ loadRecipientState: async () => eligibility }, { ...binding, bindingId });
  return destination ? { destination, deliveryUnreachable } : null;
}

export async function markRecipientUnreachable(tx: Transaction, destination: VerifiedDestination, startedAt: Date) {
  await tx.update(bindings).set({ unreachableAt: startedAt }).where(and(
    eq(bindings.storeId, destination.storeId), eq(bindings.id, destination.bindingId),
    eq(bindings.providerBotId, destination.providerBotId), eq(bindings.activationStamp, destination.activationStamp),
    isNull(bindings.revokedAt),
    or(isNull(bindings.unreachableAt), lt(bindings.unreachableAt, startedAt)),
    or(isNull(bindings.testedAt), lt(bindings.testedAt, startedAt)),
  ));
}
