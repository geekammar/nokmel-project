import { controlledAlertAllowed } from "./controlled-cod-witness";
import { and, eq } from "drizzle-orm";
import { channelConnections, notificationEvents, orders, type ChannelConnection, type Order } from "@/db/schema";
import type { Database } from "@/db/types";
import { stagingManagedEnrollment } from "@/shared/staging-managed";
import { dispatchExactOrderPlacedEvent } from "../notifications";
import { createNotificationTransport } from "./notification-transport";
import { stagingChildProof } from "./staging-managed-proof";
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

type StagingOrderScope = NonNullable<ReturnType<typeof stagingManagedEnrollment>> & {
  storeId: string;
  ownerId: string;
};

function pilotOrder(input: Input): StagingOrderScope | null {
  const scope = stagingManagedEnrollment();
  const storeId = scope?.storeId;
  const ownerId = scope?.ownerId;
  if (!scope || !storeId || !ownerId || input.order.paymentMethod !== "cod" || input.order.storeId !== storeId ||
      input.connection.storeId !== storeId || !input.connection.providerBotId ||
      input.chatId !== scope.buyerTelegramId || input.appOrigin !== process.env.APP_ORIGIN ||
      input.connection.webhookUrl !== scope.origin + "/api/channels/telegram/" + input.connection.id + "/webhook") return null;
  return { ...scope, storeId, ownerId };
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
        if (!connection?.activatedAt || connection.activatedAt.getTime() !== input.connection.activatedAt?.getTime() ||
            !(await stagingChildProof(db, "storefront", input.connection.providerBotId!, scope.storeId))) return;
        const [order] = await db.select({id: orders.id}).from(orders).where(and(
          eq(orders.id, input.order.id), eq(orders.storeId, scope.storeId), eq(orders.paymentMethod, "cod"),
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
              if (!recipient?.managed || recipient.ownerUserId !== latest.ownerId ||
                  recipient.telegramChatId !== latest.ownerTelegramId ||
                  !(await stagingChildProof(db, "merchant", recipient.providerBotId, latest.storeId))) {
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
