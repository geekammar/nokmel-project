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
import {
  loadNotificationBotForTarget,
  notificationBotToken,
} from "./notification-bot";
import { merchantNotificationMessage } from "./notification-copy";
import { renderReceipt, renderWalletInstructions } from "./render-telegram";
import {
  TelegramProviderError,
  type TelegramProvider,
} from "./telegram-provider";
import { assertAppOrigin } from "./validation";

function errorResult(error: unknown): NotificationDeliveryResult {
  if (error instanceof TelegramProviderError) {
    if (error.code === "ambiguous") {
      return { outcome: "unknown", errorCode: "ambiguous" };
    }
    if (error.code === "provider_unavailable") {
      return {
        outcome: "retry",
        errorCode: error.retryAfterSeconds ? "rate_limited" : "provider_unavailable",
        retryAfterAt: error.retryAfterSeconds
          ? new Date(Date.now() + error.retryAfterSeconds * 1_000)
          : undefined,
      };
    }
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
      const bot = await loadNotificationBotForTarget(db, {
        storeId: event.storeId,
        botId: target.botId,
        generation: target.generation,
      });
      if (!bot || !bot.linkedTelegramChatId) {
        return { outcome: "terminal", errorCode: "notification_target_inactive" };
      }
      const [store] = await db
        .select({ locale: stores.defaultLocale })
        .from(stores)
        .where(eq(stores.id, event.storeId))
        .limit(1);
      const orderNumber =
        typeof event.payload.orderNumber === "string"
          ? event.payload.orderNumber
          : event.aggregateId;
      const totalMinor =
        typeof event.payload.totalMinor === "number" ? event.payload.totalMinor : 0;
      const currency =
        typeof event.payload.currency === "string" ? event.payload.currency : "EGP";
      const fulfillmentMethod =
        event.payload.fulfillmentMethod === "pickup"
          ? "pickup"
          : event.payload.fulfillmentMethod === "delivery"
            ? "delivery"
            : null;
      const locale = store?.locale === "en" ? "en" : "ar";
      const message = merchantNotificationMessage({
        locale,
        eventType: event.eventType,
        orderNumber,
        totalMinor,
        currency,
        fulfillmentMethod,
      });
      const deepLink = `${appOrigin}/${locale}/app/stores/${event.storeId}/orders/${event.aggregateId}`;
      try {
        const sent = await input.provider.sendMessage({
          token: notificationBotToken(bot),
          chatId: bot.linkedTelegramChatId,
          text: message.text,
          keyboard: [[{ text: message.openLabel, url: deepLink }]],
        });
        return { outcome: "sent", providerMessageId: sent.messageId };
      } catch (error) {
        return errorResult(error);
      }
    },

    async deliverBuyer({ intent }) {
      const [connection] = await db
        .select()
        .from(channelConnections)
        .where(
          and(
            eq(channelConnections.storeId, intent.storeId),
            eq(channelConnections.provider, "telegram"),
          ),
        )
        .limit(1);
      if (!connection?.providerBotId || connection.status !== "active") {
        return { outcome: "terminal", errorCode: "channel_unavailable" };
      }
      const [buyer] = await db
        .select()
        .from(channelBuyers)
        .where(
          and(
            eq(channelBuyers.id, intent.buyerId),
            eq(channelBuyers.storeId, intent.storeId),
            eq(channelBuyers.connectionId, connection.id),
            eq(channelBuyers.providerBotId, connection.providerBotId),
          ),
        )
        .limit(1);
      if (!buyer) {
        return { outcome: "terminal", errorCode: "channel_buyer_missing" };
      }
      const actor: BuyerActor = { buyerId: buyer.id, storeId: intent.storeId };
      const order = await getBuyerOrder(db, actor, intent.orderId);
      if (!order) {
        return { outcome: "terminal", errorCode: "order_missing" };
      }
      const [storefront] = await db
        .select({ labelOverrides: stores.storefrontLabelOverrides })
        .from(stores)
        .where(eq(stores.id, intent.storeId))
        .limit(1);
      const labels = resolveStorefrontLabels(storefront?.labelOverrides, buyer.locale);
      const rendered =
        intent.kind === "wallet_instructions"
          ? renderWalletInstructions(order, { locale: buyer.locale, revision: 0, labels })
          : renderReceipt(order, { locale: buyer.locale, revision: 0, labels });
      try {
        const sent = await input.provider.sendMessage({
          token: botTokenFor(connection),
          chatId: buyer.providerUserId,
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
