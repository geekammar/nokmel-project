import "server-only";
import { and, asc, count, desc, eq, gt, lt, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { conversationDeliveries, conversationMessages, conversations } from "@/db/schema";
import type { Database } from "@/db/types";
import { AppError, assertUuid } from "../identity";
import type {
  ConversationActor, ConversationInboxItem, ConversationMessageView, ConversationView, DeliveryView,
} from "./contracts";
import { assertConversationAccess, conversationScope } from "./scope";
import { conversationExcerpt, pageLimit } from "./validation";

type Thread = typeof conversations.$inferSelect;
type Job = typeof conversationDeliveries.$inferSelect;

export function conversationView(row: Thread): ConversationView {
  return {
    id: row.id,
    buyerDisplayName: row.buyerDisplayName,
    context: row.contextType === "order" || row.contextType === "product"
      ? { type: row.contextType, id: row.contextRef }
      : { type: row.contextType },
    snapshot: row.contextSnapshot,
    status: row.status,
    version: row.version,
    lastActivityAt: row.lastActivityAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
  };
}

function deliveryView(job: Job | null): DeliveryView | null {
  return job ? { status: job.status, route: job.route, failureCode: job.failureCode } : null;
}

export type ConversationInboxCursor = { priority: 0 | 1; at: string; id: string };

function inboxCursor(cursor: ConversationInboxCursor | undefined) {
  if (cursor === undefined) return undefined;
  if (!cursor || (cursor.priority !== 0 && cursor.priority !== 1) ||
      typeof cursor.at !== "string" || cursor.at.length !== 24) {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
  const at = new Date(cursor.at);
  if (!Number.isFinite(at.getTime()) || at.toISOString() !== cursor.at) {
    throw new AppError("invalid_input", 400, { field: "cursor" });
  }
  return { priority: cursor.priority, at, id: assertUuid(cursor.id, "cursor") };
}

export async function listInbox(
  db: Database,
  actor: Extract<ConversationActor, { role: "merchant" }>,
  input: { limit?: number; cursor?: ConversationInboxCursor } = {},
): Promise<{ items: ConversationInboxItem[]; waitingCount: number; nextCursor: ConversationInboxCursor | null }> {
  if (actor.role !== "merchant") throw new AppError("forbidden", 403);
  const limit = pageLimit(input.limit);
  const cursor = inboxCursor(input.cursor);
  const messages = alias(conversationMessages, "latest_conversation_message");
  return db.transaction(async (tx) => {
    await assertConversationAccess(tx, actor, "read");
    const rows = await tx.select({
      thread: conversations, message: messages, delivery: conversationDeliveries,
    }).from(conversations)
      .leftJoin(messages, and(
        eq(messages.storeId, conversations.storeId),
        eq(messages.conversationId, conversations.id),
        eq(messages.seq, conversations.lastSeq),
      ))
      .leftJoin(conversationDeliveries, and(
        eq(conversationDeliveries.storeId, messages.storeId),
        eq(conversationDeliveries.conversationId, messages.conversationId),
        eq(conversationDeliveries.messageId, messages.id),
      ))
      .where(and(
        eq(conversations.storeId, actor.storeId),
        cursor ? or(
          gt(conversations.inboxPriority, cursor.priority),
          and(eq(conversations.inboxPriority, cursor.priority), or(
            lt(conversations.lastActivityAt, cursor.at),
            and(eq(conversations.lastActivityAt, cursor.at), lt(conversations.id, cursor.id)),
          )),
        ) : undefined,
      ))
      .orderBy(asc(conversations.inboxPriority), desc(conversations.lastActivityAt), desc(conversations.id))
      .limit(limit + 1);
    const [{ waitingCount }] = await tx.select({ waitingCount: count() }).from(conversations).where(and(
      eq(conversations.storeId, actor.storeId), eq(conversations.inboxPriority, 0),
    ));
    const page = rows.slice(0, limit);
    const last = page.at(-1)?.thread;
    return {
      items: page.map(({ thread, message, delivery }) => ({
        ...conversationView(thread),
        lastMessage: message ? {
          excerpt: conversationExcerpt(message.body), sender: message.sender, delivery: deliveryView(delivery),
        } : null,
      })),
      waitingCount,
      nextCursor: last && rows.length > limit ? {
        priority: last.status === "waiting_for_merchant" ? 0 : 1,
        at: last.lastActivityAt.toISOString(),
        id: last.id,
      } : null,
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function getConversation(db: Database, actor: ConversationActor, conversationId: string) {
  const id = assertUuid(conversationId, "conversationId");
  return db.transaction(async (tx) => {
    await assertConversationAccess(tx, actor, "read");
    const [thread] = await tx.select().from(conversations).where(conversationScope(actor, id)).limit(1);
    return thread ? conversationView(thread) : null;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export async function listMessages(
  db: Database,
  actor: ConversationActor,
  input: { conversationId: string; beforeSequence?: number; limit?: number },
): Promise<{ items: ConversationMessageView[]; nextBeforeSequence: number | null }> {
  const id = assertUuid(input.conversationId, "conversationId");
  const limit = pageLimit(input.limit);
  const before = input.beforeSequence;
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 1 || before > 2_147_483_647)) {
    throw new AppError("invalid_input", 400, { field: "beforeSequence" });
  }
  return db.transaction(async (tx) => {
    await assertConversationAccess(tx, actor, "read");
    const [thread] = await tx.select({ id: conversations.id }).from(conversations)
      .where(conversationScope(actor, id)).limit(1);
    if (!thread) throw new AppError("not_found", 404);
    const rows = await tx.select({ message: conversationMessages, delivery: conversationDeliveries })
      .from(conversationMessages)
      .leftJoin(conversationDeliveries, and(
        eq(conversationDeliveries.storeId, conversationMessages.storeId),
        eq(conversationDeliveries.conversationId, conversationMessages.conversationId),
        eq(conversationDeliveries.messageId, conversationMessages.id),
      ))
      .where(and(
        eq(conversationMessages.storeId, actor.storeId),
        eq(conversationMessages.conversationId, id),
        before !== undefined ? lt(conversationMessages.seq, before) : undefined,
      ))
      .orderBy(desc(conversationMessages.seq))
      .limit(limit + 1);
    const page = rows.slice(0, limit).reverse();
    return {
      items: page.map(({ message, delivery }) => ({
        id: message.id,
        sequence: message.seq,
        sender: message.sender,
        parentMessageId: message.parentMessageId,
        text: message.body,
        createdAt: message.createdAt.toISOString(),
        delivery: deliveryView(delivery),
      })),
      nextBeforeSequence: rows.length > limit ? page[0].message.seq : null,
    };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}
