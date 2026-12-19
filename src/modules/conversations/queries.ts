import { and, asc, desc, eq, lt, sql } from "drizzle-orm";
import { channelBuyers, conversationDeliveries, conversationMessages, conversations } from "@/db/schema";
import type { Database } from "@/db/types";
import { AppError } from "@/modules/identity";
import { authorize } from "./access";
import type { ConversationActor, HistoryCursor, InboxCursor } from "./contracts";
import { conversationBuyerJoin, conversationFields, messageDeliveryJoin, messageFields, toConversationView, toMessageView } from "./projections";
import { conversationLimits, id, pageSize } from "./validation";

type ReadInput = { storeId: string; actor: ConversationActor; conversationId: string };

function scope(storeId: string, conversationId: string, buyerId: string | null) {
  return and(eq(conversations.storeId, storeId), eq(conversations.id, conversationId),
    buyerId ? eq(conversations.buyerId, buyerId) : undefined);
}

export function getConversation(db: Database, input: ReadInput) {
  const storeId = id(input.storeId);
  const conversationId = id(input.conversationId);
  return db.transaction(async (tx) => {
    const { buyerId } = await authorize(tx, storeId, input.actor, "read");
    const [row] = await tx.select(conversationFields).from(conversations)
      .innerJoin(channelBuyers, conversationBuyerJoin).where(scope(storeId, conversationId, buyerId));
    if (!row) throw new AppError("not_found", 404);
    return toConversationView(row);
  });
}

export function getConversationMessage(db: Database, input: ReadInput & { messageId: string }) {
  const storeId = id(input.storeId);
  const conversationId = id(input.conversationId);
  const messageId = id(input.messageId);
  return db.transaction(async (tx) => {
    const { buyerId } = await authorize(tx, storeId, input.actor, "read");
    const [row] = await tx.select(messageFields).from(conversationMessages)
      .innerJoin(conversationDeliveries, messageDeliveryJoin)
      .innerJoin(conversations, and(eq(conversations.storeId, conversationMessages.storeId),
        eq(conversations.id, conversationMessages.conversationId)))
      .where(and(scope(storeId, conversationId, buyerId), eq(conversationMessages.id, messageId)));
    if (!row) throw new AppError("not_found", 404);
    return toMessageView(row);
  });
}

export function listMessages(db: Database, input: ReadInput & { cursor?: HistoryCursor; limit?: number }) {
  const storeId = id(input.storeId);
  const conversationId = id(input.conversationId);
  const maximum = input.actor.kind === "dashboard" ? conversationLimits.historyPage : conversationLimits.channelHistoryPage;
  const limit = pageSize(input.limit ?? maximum, maximum);
  const before = input.cursor?.beforeSeq;
  if (input.cursor && (input.cursor.conversationId !== conversationId
    || before === undefined || !Number.isSafeInteger(before) || before < 1 || before > 2_147_483_647)) {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
  return db.transaction(async (tx) => {
    const { buyerId } = await authorize(tx, storeId, input.actor, "read");
    const [row] = await tx.select({ id: conversations.id }).from(conversations)
      .where(scope(storeId, conversationId, buyerId));
    if (!row) throw new AppError("not_found", 404);
    const rows = await tx.select(messageFields).from(conversationMessages)
      .innerJoin(conversationDeliveries, messageDeliveryJoin)
      .where(and(eq(conversationMessages.storeId, storeId), eq(conversationMessages.conversationId, conversationId),
        before === undefined ? undefined : lt(conversationMessages.seq, before)))
      .orderBy(desc(conversationMessages.seq)).limit(limit + 1);
    const nextCursor = rows.length > limit ? { conversationId, beforeSeq: rows[limit - 1].seq } : null;
    return { messages: rows.slice(0, limit).reverse().map(toMessageView), nextCursor };
  });
}

const priority = sql<InboxCursor["priority"]>`(case when ${conversations.status} = 'waiting_for_merchant' then 0 else 1 end)`;

export function listInbox(db: Database, input: {
  storeId: string;
  actor: Extract<ConversationActor, { kind: "dashboard" }>;
  cursor?: InboxCursor;
  limit?: number;
  waitingOnly?: boolean;
}) {
  const storeId = id(input.storeId);
  const limit = pageSize(input.limit ?? conversationLimits.inboxPage, conversationLimits.inboxPage);
  const cursor = input.cursor;
  const activity = cursor && new Date(cursor.activityAt);
  const cursorId = cursor && id(cursor.id);
  if (cursor && (!activity || !Number.isFinite(activity.getTime()) || ![0, 1].includes(cursor.priority)
    || (input.waitingOnly && cursor.priority !== 0))) {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
  const after = cursor && activity && cursorId ? sql`
    (${priority} > ${cursor.priority} or
      (${priority} = ${cursor.priority} and (${conversations.lastActivityAt}, ${conversations.id})
        < (${activity.toISOString()}::timestamptz, ${cursorId}::uuid)))
  ` : undefined;
  return db.transaction(async (tx) => {
    await authorize(tx, storeId, input.actor, "read");
    const [count] = await tx.select({ waiting: sql<number>`count(*)::int` }).from(conversations)
      .where(and(eq(conversations.storeId, storeId), eq(conversations.status, "waiting_for_merchant")));
    const rows = await tx.select({ thread: conversationFields, latest: messageFields, priority }).from(conversations)
      .innerJoin(channelBuyers, conversationBuyerJoin)
      .innerJoin(conversationMessages, and(
        eq(conversations.storeId, conversationMessages.storeId),
        eq(conversations.id, conversationMessages.conversationId),
        eq(conversations.lastSeq, conversationMessages.seq),
      ))
      .innerJoin(conversationDeliveries, messageDeliveryJoin)
      .where(and(
        eq(conversations.storeId, storeId),
        input.waitingOnly ? eq(conversations.status, "waiting_for_merchant") : undefined,
        after,
      ))
      .orderBy(asc(priority), desc(conversations.lastActivityAt), desc(conversations.id)).limit(limit + 1);
    const last = rows[limit - 1];
    return {
      waitingForMerchant: count.waiting,
      items: rows.slice(0, limit).map(({ thread, latest }) => ({ ...toConversationView(thread), latest: toMessageView(latest) })),
      nextCursor: rows.length > limit
        ? { priority: last.priority, activityAt: last.thread.lastActivityAt.toISOString(), id: last.thread.id } : null,
    };
  });
}
