import { controlledAlertAllowed } from "./controlled-cod-witness";
import { and, eq } from "drizzle-orm";
import { channelBuyers, channelConnections, notificationEvents, orders, type ChannelConnection, type Order } from "@/db/schema";
import type { Database } from "@/db/types";
import { stagingManagedEnrollment } from "@/shared/staging-managed";
import { dispatchExactOrderPlacedEvent } from "../notifications";
import { createNotificationTransport } from "./notification-transport";
import { stagingChildBinding } from "./staging-managed-proof";
import { loadMerchantNotificationRecipient } from "./merchant-notification-recipient";
import type { TelegramProvider } from "./telegram-provider";

export type ScheduleStagingOrderAlert = (task: () => Promise<void>) => void;
type Input = {
  schedule?: ScheduleStagingOrderAlert;
  connection: Pick<ChannelConnection, "id" | "storeId" | "providerBotId" | "webhookUrl" | "activatedAt">;
  chatId: string;
  order: Pick<Order, "id" | "storeId" | "paymentMethod">;
  provider: TelegramProvider;
  appOrigin: string;
};

// Infer the union from the narrowed enrollment branches. Intersecting the
// enrollment return type with a required storeId eliminates discovery, whose
// enrollment intentionally has no environment-pinned storeId.
function pilotOrder(input: Input) {
  const scope = stagingManagedEnrollment();
  if (!scope || input.order.storeId !== input.connection.storeId || !input.connection.providerBotId ||
      input.appOrigin !== process.env.APP_ORIGIN ||
      input.connection.webhookUrl !== scope.origin + "/api/channels/telegram/" + input.connection.id + "/webhook") return null;
  if (scope.mode === "discovery") {
    if (!/^[1-9]\d{0,19}$/.test(input.chatId)) return null;
    return { ...scope, storeId: input.order.storeId };
  }
  if (!scope.storeId || !scope.ownerId || input.order.paymentMethod !== "cod" ||
      input.order.storeId !== scope.storeId || input.chatId !== scope.buyerTelegramId) return null;
  return { ...scope, storeId: scope.storeId };
}

/** Called from the buyer receipt path after checkout commit, never as a scheduler.
 * Exact event identity plus durable receiver/generation/lease gates survive
 * duplicate webhook deliveries. No scan of unrelated events. */
export function scheduleStagingOrderPlacedAlert(db: Database, input: Input): void {
  if (!input.schedule || !pilotOrder(input)) return;
  try {
    input.schedule(async () => {
      try {
        const scope = pilotOrder(input);
        if (!scope || !await controlledAlertAllowed(db, scope.storeId, input.order.id, input.connection.id)) return;
        const [connection] = await db.select().from(channelConnections).where(and(
          eq(channelConnections.id, input.connection.id), eq(channelConnections.storeId, scope.storeId),
          eq(channelConnections.status, "active"), eq(channelConnections.providerBotId, input.connection.providerBotId!),
          eq(channelConnections.webhookUrl, input.connection.webhookUrl),
        )).limit(1);
        if (!connection?.activatedAt || connection.activatedAt.getTime() !== input.connection.activatedAt?.getTime()) return;
        const storefront = await stagingChildBinding(db, "storefront", input.connection.providerBotId!, scope.storeId);
        if (!storefront) return;
        const [order] = await db.select({id: orders.id}).from(orders).innerJoin(channelBuyers, and(
          eq(channelBuyers.id, orders.buyerId), eq(channelBuyers.storeId, orders.storeId),
          eq(channelBuyers.connectionId, connection.id), eq(channelBuyers.providerBotId, input.connection.providerBotId!),
          eq(channelBuyers.providerUserId, input.chatId),
        )).where(and(
          eq(orders.id, input.order.id), eq(orders.storeId, scope.storeId), eq(orders.paymentMethod, input.order.paymentMethod),
        )).limit(1);
        if (!order) return;
        const [event] = await db.select().from(notificationEvents).where(and(
          eq(notificationEvents.storeId, scope.storeId), eq(notificationEvents.eventType, "order.placed"),
          eq(notificationEvents.aggregateType, "order"), eq(notificationEvents.aggregateId, order.id),
          eq(notificationEvents.dedupeKey, `order.placed:${order.id}`),
        )).limit(1);
        if (!event) return;
        const transport = createNotificationTransport(db, { provider: input.provider, appOrigin: input.appOrigin });
        await dispatchExactOrderPlacedEvent(db, {
          storeId: scope.storeId, orderId: order.id, eventId: event.id, now: new Date(),
          transport: {
            async deliverMerchant({event: claimed, target}) {
              const latest = pilotOrder(input);
              if (!latest || claimed.storeId !== latest.storeId || target.storeId !== latest.storeId ||
                  !await controlledAlertAllowed(db, latest.storeId, order.id, input.connection.id, target.id, target.generation)) {
                return { outcome: "terminal", errorCode: "notification_recipient_unverified" };
              }
              const recipient = await loadMerchantNotificationRecipient(db, {
                storeId: latest.storeId, botId: target.botId, generation: target.generation, purpose: "deliver",
              });
              const currentStorefront = await stagingChildBinding(db, "storefront", input.connection.providerBotId!, latest.storeId);
              const merchant = recipient && await stagingChildBinding(db, "merchant", recipient.providerBotId, latest.storeId);
              const ownerId = latest.mode === "discovery" ? currentStorefront?.ownerId : latest.ownerId;
              const ownerTelegramId = latest.mode === "discovery" ? currentStorefront?.telegramUserId : latest.ownerTelegramId;
              if (!recipient?.managed || !currentStorefront || currentStorefront.ownerId !== storefront.ownerId ||
                  currentStorefront.telegramUserId !== storefront.telegramUserId ||
                  recipient.ownerUserId !== ownerId || recipient.telegramChatId !== ownerTelegramId ||
                  merchant?.ownerId !== ownerId || merchant?.telegramUserId !== ownerTelegramId) {
                return { outcome: "terminal", errorCode: "notification_recipient_unverified" };
              }
              if (!await controlledAlertAllowed(db, latest.storeId, order.id, input.connection.id, target.id, target.generation)) {
                return { outcome: "terminal", errorCode: "notification_recipient_unverified" };
              }
              return transport.deliverMerchant({event: claimed, target});
            },
          },
        });
      } catch {
        console.warn("Staging order alert could not be processed.");
      }
    });
  } catch {
    console.warn("Staging order alert could not be scheduled.");
  }
}
