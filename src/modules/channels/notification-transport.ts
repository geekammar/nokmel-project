import { telegramBuyerChatId } from "./buyer-session";
import { isManagerIdentity } from "./manager-identities";
import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { channelBuyers, channelConnections, stores } from "@/db/schema";
import { resolveStorefrontLabels } from "@/shared/storefront-labels";
import {
  getBuyerOrder,
  type BuyerActor,
} from "../checkout";
import type {
  NotificationDeliveryResult,
  NotificationTransport,
} from "../notifications";
import { botTokenFor } from "./connections";
import { loadMerchantNotificationRecipient } from "./merchant-notification-recipient";
import {
  loadNotificationBotForTarget,
  notificationBotToken,
} from "./notification-bot";
import {
  merchantNotificationMessage,
  parseMerchantNotificationPayload,
} from "./notification-copy";
import { renderReceipt, renderWalletInstructions } from "./render-telegram";
import {
  TelegramProviderError,
  type TelegramProvider,
} from "./telegram-provider";
import { loadReleasedOrderDelivery } from "../fulfillment";
import { sendDigitalDelivery } from "./digital-delivery";
import { assertAppOrigin } from "./validation";

function errorResult(error: unknown): NotificationDeliveryResult {
  if (error instanceof TelegramProviderError) {
    if (error.code === "ambiguous") {
      return { outcome: "unknown", errorCode: "ambiguous" };
    }
    // A definite transient rejection: Telegram asked for a retry (429) or the
    // provider was temporarily unavailable. Retry with bounded backoff.
    if (error.code === "rate_limited" || error.code === "provider_unavailable") {
      return {
        outcome: "retry",
        errorCode: error.retryAfterSeconds
          ? "rate_limited"
          : error.code === "rate_limited"
            ? "rate_limited"
            : "provider_unavailable",
        retryAfterAt: error.retryAfterSeconds
          ? new Date(Date.now() + error.retryAfterSeconds * 1_000)
          : undefined,
      };
    }
    // Definite rejection (invalid token, blocked chat, bad payload target):
    // terminal, never retried automatically.
    return { outcome: "terminal", errorCode: error.code };
  }
  return { outcome: "unknown", errorCode: "transport_error" };
}

export function createNotificationTransport(
  db: Database,
  input: { provider: TelegramProvider; appOrigin: string },
): NotificationTransport {
  const appOrigin = assertAppOrigin(input.appOrigin);

  return {
    async deliverMerchant({ event, target }) {
      // Refuse unsupported event types and payloads whose monetary data is
      // missing or invalid before any authorization or provider work. No
      // invented amount or currency is ever rendered.
      const parsed = parseMerchantNotificationPayload({
        eventType: event.eventType,
        aggregateId: event.aggregateId,
        payload: event.payload,
      });
      if (!parsed.ok) {
        return { outcome: "terminal", errorCode: parsed.error };
      }

      // C1 recipient gate: the exact store, bot and generation claimed by the
      // dispatcher must still have an active owner, a verified private
      // recipient, a successful current-generation test and an active target.
      // Fail closed when the proof is unavailable.
      const recipient = await loadMerchantNotificationRecipient(db, {
        storeId: event.storeId,
        botId: target.botId,
        generation: target.generation,
        purpose: "deliver",
      });
      if (!recipient) {
        return { outcome: "terminal", errorCode: "notification_recipient_unverified" };
      }

      // Bind the credentials used for the send to the same authorized
      // activation: the bot row must still carry the exact activation the
      // recipient gate authorized (same generation, provider identity and
      // activatedAt). A concurrent relink or revocation invalidates the
      // binding and the send fails closed.
      const bot = await loadNotificationBotForTarget(db, {
        storeId: recipient.storeId,
        botId: recipient.botId,
        generation: recipient.generation,
      });
      if (
        !bot ||
        !bot.activatedAt ||
        bot.activatedAt.getTime() !== recipient.activatedAt.getTime() ||
        bot.providerBotId !== recipient.providerBotId
      ) {
        return { outcome: "terminal", errorCode: "notification_recipient_unverified" };
      }

      const [store] = await db
        .select({ locale: stores.defaultLocale })
        .from(stores)
        .where(eq(stores.id, event.storeId))
        .limit(1);
      const locale = store?.locale === "en" ? "en" : "ar";
      const message = merchantNotificationMessage({
        locale,
        eventType: parsed.parsed.eventType,
        orderNumber: parsed.parsed.orderNumber,
        totalMinor: parsed.parsed.totalMinor,
        fulfillmentMethod: parsed.parsed.fulfillmentMethod,
      });
      const deepLink = `${appOrigin}/${locale}/app/stores/${event.storeId}/orders/${event.aggregateId}`;
      try {
        const messageInput = {
          token: notificationBotToken(bot),
          chatId: recipient.telegramChatId,
          text: message.text,
          keyboard: [[{ text: message.openLabel, url: deepLink }]],
        };
        const sent = await (input.provider.sendClassifiedMessage
          ? input.provider.sendClassifiedMessage(messageInput)
          : input.provider.sendMessage(messageInput));
        return { outcome: "sent", providerMessageId: sent.messageId };
      } catch (error) {
        return errorResult(error);
      }
    },

    async deliverBuyer({ intent }) {
      const actor: BuyerActor = { buyerId: intent.buyerId, storeId: intent.storeId };
      const order = await getBuyerOrder(db, actor, intent.orderId);
      if (!order) {
        return { outcome: "terminal", errorCode: "order_missing" };
      }
      let delivery: Awaited<ReturnType<typeof loadReleasedOrderDelivery>>[number] | undefined;
      if (intent.kind === "digital_delivery") {
        const lineId = intent.payload.deliveryLineId;
        if (typeof lineId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(lineId)) {
          return { outcome: "terminal", errorCode: "delivery_intent_invalid" };
        }
        const [content] = await loadReleasedOrderDelivery(db, actor, order.id, lineId);
        if (!content) return { outcome: "terminal", errorCode: "delivery_not_released" };
        delivery = content;
      }

      // Resolve the original buyer and the active storefront in one snapshot,
      // after loading the order. No further database reads before sending.
      const [route] = await db.select({
        connection: channelConnections,
        buyer: {
          id: channelBuyers.id, connectionId: channelBuyers.connectionId,
          providerBotId: channelBuyers.providerBotId, providerUserId: channelBuyers.providerUserId,
          locale: channelBuyers.locale,
        },
        labelOverrides: stores.storefrontLabelOverrides,
      }).from(channelConnections)
        .innerJoin(stores, eq(stores.id, channelConnections.storeId))
        .leftJoin(channelBuyers, and(
          eq(channelBuyers.storeId, channelConnections.storeId),
          eq(channelBuyers.id, intent.buyerId),
          eq(channelBuyers.connectionId, channelConnections.id),
          eq(channelBuyers.providerBotId, channelConnections.providerBotId),
        ))
        .where(and(eq(channelConnections.storeId, intent.storeId), eq(channelConnections.provider, "telegram")))
        .limit(1);
      const connection = route?.connection;
      if (!route || !connection?.providerBotId || connection.status !== "active" ||
          isManagerIdentity(connection.providerBotId, connection.botUsername)) {
        return { outcome: "terminal", errorCode: "channel_unavailable" };
      }
      const buyer = route.buyer;
      const chatId = telegramBuyerChatId(buyer, connection.id, connection.providerBotId);
      if (!buyer || !chatId) return { outcome: "terminal", errorCode: "channel_buyer_missing" };
      if (delivery) {
        try {
          const result = await sendDigitalDelivery(input.provider, {
            token: botTokenFor(connection), chatId, locale: buyer.locale,
          }, delivery);
          if (!Number.isSafeInteger(result.messageId) || result.messageId < 1) {
            return { outcome: "unknown", errorCode: "delivery_response_ambiguous" };
          }
          return { outcome: "sent", providerMessageId: result.messageId };
        } catch (error) {
          return errorResult(error);
        }
      }
      const labels = resolveStorefrontLabels(route.labelOverrides, buyer.locale);
      const rendered =
        intent.kind === "wallet_instructions"
          ? renderWalletInstructions(order, { locale: buyer.locale, revision: 0, labels })
          : renderReceipt(order, { locale: buyer.locale, revision: 0, labels });
      try {
        const sent = await input.provider.sendMessage({
          token: botTokenFor(connection),
          chatId,
          text: rendered.text,
          entities: rendered.entities,
          keyboard: rendered.keyboard,
        });
        return { outcome: "sent", providerMessageId: sent.messageId };
      } catch (error) {
        const result = errorResult(error);
        if (result.outcome === "terminal" && result.errorCode === "provider_rejected") {
          return { outcome: "retry", errorCode: "provider_rejected" };
        }
        return result;
      }
    },
  };
}
