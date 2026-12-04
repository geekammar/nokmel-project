import { and, eq } from "drizzle-orm";
import type { Executor } from "@/db/types";
import {
  channelBuyers,
  channelBuyerSessions,
  type ChannelBuyer,
  type ChannelBuyerSession,
  type ChannelConnection,
} from "@/db/schema";
import type { PublicStorefront } from "../stores";
import type { TelegramSender } from "./telegram-update";

export type BuyerWithSession = {
  buyer: ChannelBuyer;
  session: ChannelBuyerSession;
};

export async function resolveBuyerSession(
  executor: Executor,
  connection: ChannelConnection,
  storefront: PublicStorefront,
  sender: TelegramSender,
  now: Date,
): Promise<BuyerWithSession> {
  if (!connection.providerBotId) throw new Error("Buyer sessions require a verified bot.");
  const [buyer] = await executor
    .insert(channelBuyers)
    .values({
      storeId: connection.storeId,
      connectionId: connection.id,
      providerBotId: connection.providerBotId,
      providerUserId: sender.id,
      username: sender.username,
      displayName: sender.displayName,
      locale: storefront.defaultLocale,
      createdAt: now,
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: [channelBuyers.connectionId, channelBuyers.providerBotId, channelBuyers.providerUserId],
      set: {
        username: sender.username,
        displayName: sender.displayName,
        lastSeenAt: now,
      },
    })
    .returning();

  const [session] = await executor
    .insert(channelBuyerSessions)
    .values({
      buyerId: buyer.id,
      storeId: connection.storeId,
      connectionId: connection.id,
      view: "home",
      locale: storefront.defaultLocale,
      cursorStack: [],
      inputState: "none",
      navigationRevision: 0,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: channelBuyerSessions.buyerId,
      set: { updatedAt: now },
    })
    .returning();

  return { buyer, session };
}

export async function loadBuyerSession(
  executor: Executor,
  buyerId: string,
  storeId: string,
): Promise<ChannelBuyerSession | null> {
  const [row] = await executor
    .select()
    .from(channelBuyerSessions)
    .where(
      and(
        eq(channelBuyerSessions.buyerId, buyerId),
        eq(channelBuyerSessions.storeId, storeId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export function cursorStackOf(session: ChannelBuyerSession): string[] {
  if (!Array.isArray(session.cursorStack)) return [];
  return session.cursorStack.filter((value): value is string => typeof value === "string").slice(-20);
}

export function ordersCursorStackOf(session: ChannelBuyerSession): string[] {
  if (!Array.isArray(session.ordersCursorStack)) return [];
  return session.ordersCursorStack
    .filter((value): value is string => typeof value === "string")
    .slice(-20);
}
