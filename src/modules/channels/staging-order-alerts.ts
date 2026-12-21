import { and, eq } from "drizzle-orm";
import { notificationEvents, type ChannelConnection, type Order } from "@/db/schema";
import type { Database } from "@/db/types";
import { stagingTelegramPilot } from "@/shared/staging-telegram";
import { dispatchStoreMerchantNotifications } from "../notifications";
import { createNotificationTransport } from "./notification-transport";
import type { TelegramProvider } from "./telegram-provider";

export type ScheduleStagingOrderAlert = (task: () => Promise<void>) => void;

type StagingOrderAlert = {
  schedule?: ScheduleStagingOrderAlert;
  connection: Pick<ChannelConnection, "storeId" | "providerBotId">;
  chatId: string;
  order: Pick<Order, "id" | "storeId" | "paymentMethod">;
  provider: TelegramProvider;
  appOrigin: string;
};

function isPilotOrder({ connection, chatId, order, appOrigin }: StagingOrderAlert): boolean {
  const pilot = stagingTelegramPilot();
  return !!pilot && order.paymentMethod === "cod" && order.storeId === pilot.storeId &&
    connection.storeId === pilot.storeId && connection.providerBotId === pilot.botIds.storefront &&
    chatId === pilot.buyerId && appOrigin === process.env.APP_ORIGIN;
}

/** The storefront calls only after checkout commits and before buyer receipt delivery. */
export function scheduleStagingOrderPlacedAlert(db: Database, input: StagingOrderAlert): void {
  if (!input.schedule || !isPilotOrder(input)) return;
  try {
    input.schedule(async () => {
      try {
        if (!isPilotOrder(input)) return;
        const [event] = await db.select({ id: notificationEvents.id }).from(notificationEvents)
          .where(and(
            eq(notificationEvents.storeId, input.order.storeId),
            eq(notificationEvents.eventType, "order.placed"),
            eq(notificationEvents.aggregateType, "order"),
            eq(notificationEvents.aggregateId, input.order.id),
            eq(notificationEvents.dedupeKey, `order.placed:${input.order.id}`),
          )).limit(1);
        if (!event) return;
        await dispatchStoreMerchantNotifications(db, {
          storeId: input.order.storeId,
          eventId: event.id,
          now: new Date(),
          limit: 1,
          transport: createNotificationTransport(db, { provider: input.provider, appOrigin: input.appOrigin }),
        });
      } catch {
        console.warn("Staging order alert could not be processed.");
      }
    });
  } catch {
    console.warn("Staging order alert could not be scheduled.");
  }
}
