import { and, eq, sql } from "drizzle-orm";
import type { Executor, Transaction } from "@/db/types";
import {
  channelBuyerSessions,
  type ChannelBuyer,
  type ChannelBuyerSession,
  type ChannelConnection,
} from "@/db/schema";
import { AppError } from "../identity";
import type { PublicStorefront } from "../stores";
import type { TelegramSender } from "./telegram-update";

export type BuyerProfile = Pick<ChannelBuyer, "id" | "connectionId" | "username">;

export type BuyerWithSession = {
  buyer: BuyerProfile;
  session: ChannelBuyerSession;
};

export async function resolveBuyerSession(
  executor: Transaction,
  connection: ChannelConnection,
  storefront: PublicStorefront,
  sender: TelegramSender,
  now: Date,
): Promise<BuyerWithSession> {
  if (!connection.providerBotId) throw new Error("Buyer sessions require a verified bot.");
  const [buyer] = await executor.execute<BuyerProfile>(sql`
    SELECT id, connection_id AS "connectionId", username
    FROM nokmel_private.sync_channel_buyer(
      ${connection.storeId}::uuid, ${connection.id}::uuid, ${connection.providerBotId}::text,
      ${sender.id}::text, ${sender.username}::text, ${sender.displayName}::text,
      ${storefront.defaultLocale}::public.store_locale, ${now.toISOString()}::timestamptz,
      ${connection.activatedAt?.toISOString() ?? null}::timestamptz
    )
  `);
  if (!buyer) throw new AppError("forbidden", 403);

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
    .filter((value): value is string => typeof value === "string");
}

/** Callers resolve both records in the same store before matching the Telegram endpoint. */
export function telegramBuyerChatId(
  buyer: Pick<ChannelBuyer, "connectionId" | "providerBotId" | "providerUserId"> | null,
  connectionId: string,
  providerBotId: string,
): string | null {
  if (!buyer || buyer.connectionId !== connectionId || buyer.providerBotId !== providerBotId) return null;
  return /^[1-9]\d{0,19}$/.test(buyer.providerUserId) ? buyer.providerUserId : null;
}
