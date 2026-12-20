import { and, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { conversationDeliveries, conversationMessages, conversationMessageSources, conversations } from "@/db/schema";
import type { Database, Executor, Transaction } from "@/db/types";
import { AppError } from "@/modules/identity";
import { findOperation, lockOperation, recordOperation } from "@/modules/operations";
import { authorize } from "./access";
import { snapshot } from "./context";
import type { AppendInput, AppendResult, ContextRef, ConversationActor, DeliveryRoute, OpenInput, ReplyInput } from "./contracts";
import { messageDeliveryJoin, messageFields, retryableMerchantDelivery, toMessageView } from "./projections";
import { retryRejectedReply } from "./delivery-jobs";
import { boundedKey, contextRef, conversationLimits, databaseNow, digest, id, lockKey, messageText, validateRoute } from "./validation";

type Target = { context: ContextRef } | { conversationId: string; parentId: string };
type AuthorizedActor = Awaited<ReturnType<typeof authorize>>;
type Thread = typeof conversations.$inferSelect;

export class ConversationReplacedError extends AppError {
  constructor(readonly openConversationId: string) {
    super("conflict", 409);
  }
}

function inputKeys(input: AppendInput, actor: AuthorizedActor) {
  const { source } = input;
  if (source.kind === "dashboard" && input.actor.kind === "dashboard") {
    return { keys: [digest(["dashboard", actor.actorId, boundedKey(source.operationKey, "operationKey")])] };
  }
  if (source.kind === "channel" && input.actor.kind !== "dashboard") {
    const endpoint = boundedKey(source.endpoint, "endpoint");
    const actualMessageKey = digest(["channel-message", endpoint, boundedKey(source.messageKey, "messageKey")]);
    const updateKey = digest(["channel-update", endpoint, boundedKey(source.updateKey, "updateKey")]);
    return { keys: [updateKey, actualMessageKey].sort(), actualMessageKey };
  }
  throw new AppError("invalid_input", 400, { field: "source" });
}

function threadScope(storeId: string, conversationId: string, buyerId: string | null) {
  return and(eq(conversations.storeId, storeId), eq(conversations.id, conversationId),
    buyerId ? eq(conversations.buyerId, buyerId) : undefined);
}

function openScope(storeId: string, buyerId: string, kind: ContextRef["kind"], contextId: string | null) {
  return and(eq(conversations.storeId, storeId), eq(conversations.buyerId, buyerId),
    eq(conversations.contextKind, kind), ne(conversations.status, "closed"),
    contextId ? eq(conversations.contextId, contextId) : isNull(conversations.contextId));
}

async function checkReplacement(tx: Transaction, thread: Thread) {
  const [open] = await tx.select({ id: conversations.id }).from(conversations)
    .where(openScope(thread.storeId, thread.buyerId, thread.contextKind, thread.contextId)).limit(1);
  if (open) throw new ConversationReplacedError(open.id);
}

// All lifecycle changes take the same buyer-stream lock, then the row lock.
async function lockThread(tx: Transaction, storeId: string, conversationId: string, buyerId: string | null) {
  const scope = threadScope(storeId, conversationId, buyerId);
  const [existing] = await tx.select({ buyerId: conversations.buyerId }).from(conversations).where(scope);
  if (!existing) throw new AppError("not_found", 404);
  await lockKey(tx, "conversation-stream", storeId, existing.buyerId);
  const [thread] = await tx.select().from(conversations).where(scope).for("update");
  if (!thread) throw new AppError("not_found", 404);
  return thread;
}

async function resolveThread(tx: Transaction, storeId: string, actor: AuthorizedActor, target: Target) {
  if ("conversationId" in target) {
    const thread = await lockThread(tx, storeId, target.conversationId, actor.buyerId);
    const [parent] = await tx.select({ id: conversationMessages.id }).from(conversationMessages)
      .where(and(eq(conversationMessages.storeId, storeId), eq(conversationMessages.conversationId, thread.id),
        eq(conversationMessages.id, target.parentId)));
    if (!parent) throw new AppError("not_found", 404);
    if (thread.status === "closed") {
      if (actor.role === "merchant") throw new AppError("conflict", 409);
      await checkReplacement(tx, thread);
    }
    return thread;
  }

  const { buyerId } = actor;
  if (!buyerId) throw new AppError("forbidden", 403);
  const ref = target.context;
  const contextId = "id" in ref ? ref.id : null;
  await lockKey(tx, "conversation-stream", storeId, buyerId);
  const [open] = await tx.select().from(conversations)
    .where(openScope(storeId, buyerId, ref.kind, contextId)).for("update");
  if (open) return open;
  const context = await snapshot(tx, storeId, buyerId, ref);
  const [created] = await tx.insert(conversations).values({
    storeId, buyerId, contextKind: ref.kind, contextId, context,
    status: "waiting_for_merchant", lastActivityAt: await databaseNow(tx),
  }).returning();
  return created;
}

async function append(db: Executor, input: AppendInput, target: Target): Promise<AppendResult> {
  const storeId = id(input.storeId);
  const text = messageText(input.text);
  if (input.route?.kind !== "unavailable") validateRoute(input.route);
  return db.transaction(async (tx) => {
    const actor = await authorize(tx, storeId, input.actor, "write");
    const { keys, actualMessageKey } = inputKeys(input, actor);
    const fingerprint = digest([actor.role, actor.actorId, target, text]);
    for (const key of keys) await lockKey(tx, "conversation-source", storeId, key);

    const sources = await tx.select({
      key: conversationMessageSources.key,
      fingerprint: conversationMessages.fingerprint,
      message: messageFields,
    }).from(conversationMessageSources)
      .innerJoin(conversationMessages, and(
        eq(conversationMessages.storeId, conversationMessageSources.storeId),
        eq(conversationMessages.conversationId, conversationMessageSources.conversationId),
        eq(conversationMessages.id, conversationMessageSources.messageId),
      ))
      .innerJoin(conversationDeliveries, messageDeliveryJoin)
      .where(and(eq(conversationMessageSources.storeId, storeId), inArray(conversationMessageSources.key, keys)));
    const previous = sources[0];
    if (previous) {
      if (sources.some((row) => row.message.id !== previous.message.id || row.fingerprint !== fingerprint)
        || (actualMessageKey && !sources.some((row) => row.key === actualMessageKey))) {
        throw new AppError("conflict", 409);
      }
      // A new update for the same actual channel message reserves its update key as well.
      const missing = keys.filter((key) => !sources.some((row) => row.key === key));
      if (missing.length) {
        await tx.insert(conversationMessageSources).values(missing.map((key) => ({
          storeId, key, conversationId: previous.message.conversationId, messageId: previous.message.id,
        })));
      }
      return { message: toMessageView(previous.message), replayed: true };
    }

    await lockKey(tx, "conversation-actor-rate", storeId, actor.role, actor.actorId);
    const cutoff = new Date((await databaseNow(tx)).getTime() - 60_000);
    const recent = await tx.select({ id: conversationMessages.id }).from(conversationMessages)
      .where(and(eq(conversationMessages.storeId, storeId), eq(conversationMessages.senderRole, actor.role),
        sql`coalesce(${conversationMessages.senderBuyerId}, ${conversationMessages.senderUserId}) = ${actor.actorId}::uuid`,
        gt(conversationMessages.createdAt, cutoff)))
      .limit(conversationLimits.messagesPerMinute);
    if (recent.length >= conversationLimits.messagesPerMinute) {
      throw new AppError("rate_limited", 429, { retryAfterSeconds: 60 });
    }

    const thread = await resolveThread(tx, storeId, actor, target);
    const now = await databaseNow(tx);
    const seq = thread.lastSeq + 1;
    const [message] = await tx.insert(conversationMessages).values({
      storeId, conversationId: thread.id, seq, senderRole: actor.role,
      senderBuyerId: actor.buyerId, senderUserId: actor.role === "merchant" ? actor.actorId : null,
      text, parentId: "parentId" in target ? target.parentId : null, fingerprint, createdAt: now,
    }).returning({
      id: conversationMessages.id, conversationId: conversationMessages.conversationId, seq: conversationMessages.seq,
      senderRole: conversationMessages.senderRole, text: conversationMessages.text,
      parentId: conversationMessages.parentId, createdAt: conversationMessages.createdAt,
    });
    await tx.insert(conversationMessageSources).values(keys.map((key) => ({
      storeId, key, conversationId: thread.id, messageId: message.id,
    })));
    const route = input.route;
    const [delivery] = await tx.insert(conversationDeliveries).values({
      storeId, conversationId: thread.id, messageId: message.id,
      recipientRole: actor.role === "buyer" ? "merchant" : "buyer",
      destination: route.kind === "relay" ? route.destination : null,
      routeStamp: route.kind === "relay" ? route.stamp : null,
      status: route.kind === "relay" ? "pending" : "failed",
      failure: route.kind === "relay" ? null : "no_route",
      nextAttemptAt: now,
      expiresAt: new Date(now.getTime() + conversationLimits.deliveryLifetimeSeconds * 1000),
    }).returning({ status: conversationDeliveries.status, failure: conversationDeliveries.failure });
    await tx.update(conversations).set({
      status: actor.role === "buyer" ? "waiting_for_merchant" : "waiting_for_buyer",
      closedAt: null, version: thread.version + 1, lastSeq: seq, lastActivityAt: now,
    }).where(threadScope(storeId, thread.id, actor.buyerId));
    const view = {
      ...message, delivery,
      ...(actor.role === "merchant" && delivery.failure === "no_route" && { canRetryDelivery: true }),
    };
    await input.afterAppend?.(tx, view);
    return { message: view, replayed: false };
  });
}

export function openOrReuseAndAppend(db: Executor, input: OpenInput) {
  return append(db, input, { context: contextRef(input.context) });
}

export function appendReply(db: Database, input: ReplyInput) {
  return append(db, input, { conversationId: id(input.conversationId), parentId: id(input.parentId) });
}

/** An explicit dashboard request retries the original delivery, not the message. */
export function retryDashboardReply(db: Database, input: {
  storeId: string;
  actor: Extract<ConversationActor, { kind: "dashboard" }>;
  conversationId: string;
  messageId: string;
  operationKey: string;
  resolveRoute: (tx: Transaction, buyerId: string) => Promise<DeliveryRoute>;
}) {
  const storeId = id(input.storeId);
  const conversationId = id(input.conversationId);
  const messageId = id(input.messageId);
  const key = id(input.operationKey);
  const operation = `conversation.retry:${storeId}`;
  return db.transaction(async (tx) => {
    const { actorId } = await authorize(tx, storeId, input.actor, "write");
    await lockOperation(tx, actorId, operation, key);
    const previous = await findOperation(tx, actorId, operation, key);
    if (previous) {
      if (previous.messageId !== messageId || previous.conversationId !== conversationId) {
        throw new AppError("conflict", 409);
      }
      return { queued: false, replayed: true };
    }

    const thread = await lockThread(tx, storeId, conversationId, null);
    if (thread.status === "closed") throw new AppError("conflict", 409);
    const [message] = await tx.select({ senderRole: conversationMessages.senderRole }).from(conversationMessages)
      .where(and(eq(conversationMessages.storeId, storeId), eq(conversationMessages.conversationId, conversationId),
        eq(conversationMessages.id, messageId)));
    if (!message || message.senderRole !== "merchant") throw new AppError("not_found", 404);

    // Resolve only this thread's buyer through the existing verified route.
    // Lock route authorization before the delivery row, like the worker.
    const route = await input.resolveRoute(tx, thread.buyerId);
    if (route.kind !== "relay") return { queued: false, replayed: false };
    const [before] = await tx.select({ attempts: conversationDeliveries.attempts, failure: conversationDeliveries.failure })
      .from(conversationDeliveries).where(and(eq(conversationDeliveries.storeId, storeId),
        eq(conversationDeliveries.conversationId, conversationId), eq(conversationDeliveries.messageId, messageId),
        retryableMerchantDelivery)).for("update");
    if (!before || !await retryRejectedReply(tx, { storeId, conversationId, messageId, route })) {
      return { queued: false, replayed: false };
    }
    await recordOperation(tx, actorId, operation, key, { conversationId, messageId, previousFailure: before.failure,
      previousAttempts: before.attempts });
    return { queued: true, replayed: false };
  });
}

export async function setConversationStatus(db: Database, input: {
  storeId: string;
  actor: Extract<ConversationActor, { kind: "dashboard" }>;
  conversationId: string;
  action: "close" | "reopen";
  expectedVersion: number;
}) {
  const storeId = id(input.storeId);
  const conversationId = id(input.conversationId);
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1
    || !["close", "reopen"].includes(input.action)) throw new AppError("invalid_input", 400);
  return db.transaction(async (tx) => {
    await authorize(tx, storeId, input.actor, "write");
    const thread = await lockThread(tx, storeId, conversationId, null);
    if (thread.version !== input.expectedVersion) throw new AppError("stale_revision", 409);
    if ((thread.status === "closed") === (input.action === "close")) {
      return { status: thread.status, version: thread.version };
    }

    const version = thread.version + 1;
    const closedAt = input.action === "close" ? await databaseNow(tx) : null;
    let status: Thread["status"] = "closed";
    if (!closedAt) {
      await checkReplacement(tx, thread);
      const [last] = await tx.select({ role: conversationMessages.senderRole }).from(conversationMessages)
        .where(and(eq(conversationMessages.storeId, storeId), eq(conversationMessages.conversationId, thread.id),
          eq(conversationMessages.seq, thread.lastSeq)));
      status = last?.role === "merchant" ? "waiting_for_buyer" : "waiting_for_merchant";
    }
    await tx.update(conversations).set({ status, version, closedAt })
      .where(threadScope(storeId, thread.id, null));
    return { status, version };
  });
}
