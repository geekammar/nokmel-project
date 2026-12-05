import "server-only";
import { and, asc, eq, gt, ne, or, sql } from "drizzle-orm";
import {
  conversationDeliveries, conversationMessages, conversations, conversationSources,
  type ConversationContextSnapshot,
} from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { getBuyerProduct } from "../catalog";
import { getBuyerCart, getBuyerOrder } from "../checkout";
import { AppError, assertUuid } from "../identity";
import {
  CONVERSATION_BUYER_MESSAGES_PER_STORE_MINUTE, CONVERSATION_MESSAGES_PER_MINUTE,
  ConversationConflict,
  type ConversationActor, type ConversationContext, type ConversationRole,
  type ConversationSource, type ConversationWritePorts, type RecordedMessage,
} from "./contracts";
import { conversationView } from "./queries";
import { assertConversationAccess, conversationScope } from "./scope";
import { boundedDisplayText, contextRef, conversationText, digest, sourceKeys } from "./validation";

type Thread = typeof conversations.$inferSelect;
type Message = typeof conversationMessages.$inferSelect;
type Buyer = Extract<ConversationActor, { role: "buyer" }>;
type Merchant = Extract<ConversationActor, { role: "merchant" }>;

type MessageInput = { text: string; source: ConversationSource };
type CommandTarget =
  | { kind: "open"; context: ConversationContext; ref: string }
  | { kind: "reply"; conversationId: string; parentMessageId: string };

function waitingFor(sender: ConversationRole) {
  return sender === "buyer" ? "waiting_for_merchant" : "waiting_for_buyer";
}

async function lock(tx: Transaction, ...key: string[]) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify(key)}, 0))`);
}

function lockContext(tx: Transaction, thread: Pick<Thread, "storeId" | "buyerId" | "contextType" | "contextRef">) {
  return lock(tx, "conversations/context", thread.storeId, thread.buyerId, thread.contextType, thread.contextRef);
}

function openContext(tx: Transaction, thread: Pick<Thread, "storeId" | "buyerId" | "contextType" | "contextRef">) {
  return tx.select().from(conversations).where(and(
    eq(conversations.storeId, thread.storeId),
    eq(conversations.buyerId, thread.buyerId),
    eq(conversations.contextType, thread.contextType),
    eq(conversations.contextRef, thread.contextRef),
    ne(conversations.status, "closed"),
  )).for("update").limit(1);
}

async function scopedThread(tx: Transaction, actor: ConversationActor, id: string) {
  const [candidate] = await tx.select().from(conversations).where(conversationScope(actor, id)).limit(1);
  if (!candidate) throw new AppError("not_found", 404);
  await lockContext(tx, candidate);
  const [thread] = await tx.select().from(conversations).where(conversationScope(actor, id)).for("update").limit(1);
  if (!thread) throw new AppError("not_found", 404);
  return thread;
}

async function resolveSnapshot(
  tx: Transaction,
  actor: Buyer,
  target: Extract<CommandTarget, { kind: "open" }>,
): Promise<ConversationContextSnapshot> {
  switch (target.context.type) {
    case "store":
      return {};
    case "cart": {
      const cart = await getBuyerCart(tx, actor);
      return {
        itemCount: cart.items.reduce((total, item) => total + item.quantity, 0),
        totalMinor: cart.subtotalMinor,
        currency: cart.currency,
      };
    }
    case "order": {
      const order = await getBuyerOrder(tx, actor, target.ref);
      if (!order) throw new AppError("not_found", 404);
      return {
        orderNumber: boundedDisplayText(order.orderNumber, 48) ?? undefined,
        totalMinor: order.totalMinor, currency: order.currency,
      };
    }
    case "product": {
      const ar = await getBuyerProduct(tx, actor.storeId, { locale: "ar", productId: target.ref });
      if (!ar) throw new AppError("not_found", 404);
      const en = await getBuyerProduct(tx, actor.storeId, { locale: "en", productId: target.ref });
      if (!en) throw new AppError("not_found", 404);
      return {
        nameAr: boundedDisplayText(ar.name, 160) ?? undefined,
        nameEn: boundedDisplayText(en.name, 160) ?? undefined,
        priceMinor: ar.priceMinor, currency: "EGP",
      };
    }
  }
}

async function assertRate(tx: Transaction, actor: ConversationActor, actorId: string, now: Date) {
  const floor = new Date(now.getTime() - 60_000);
  const actorColumn = actor.role === "buyer" ? conversationMessages.buyerId : conversationMessages.merchantUserId;
  const actorRows = await tx.select({ at: conversationMessages.createdAt }).from(conversationMessages).where(and(
    eq(conversationMessages.storeId, actor.storeId), eq(actorColumn, actorId), gt(conversationMessages.createdAt, floor),
  )).orderBy(asc(conversationMessages.createdAt)).limit(CONVERSATION_MESSAGES_PER_MINUTE);
  if (actorRows.length >= CONVERSATION_MESSAGES_PER_MINUTE) {
    const retryAfterSeconds = Math.max(1, Math.ceil((actorRows[0].at.getTime() - floor.getTime()) / 1000));
    throw new AppError("rate_limited", 429, { retryAfterSeconds });
  }
  if (actor.role === "buyer") {
    const storeRows = await tx.select({ at: conversationMessages.createdAt }).from(conversationMessages).where(and(
      eq(conversationMessages.storeId, actor.storeId),
      eq(conversationMessages.sender, "buyer"),
      gt(conversationMessages.createdAt, floor),
    )).orderBy(asc(conversationMessages.createdAt)).limit(CONVERSATION_BUYER_MESSAGES_PER_STORE_MINUTE);
    if (storeRows.length >= CONVERSATION_BUYER_MESSAGES_PER_STORE_MINUTE) {
      const retryAfterSeconds = Math.max(1, Math.ceil((storeRows[0].at.getTime() - floor.getTime()) / 1000));
      throw new AppError("rate_limited", 429, { retryAfterSeconds });
    }
  }
}

async function chooseThread(
  tx: Transaction,
  actor: ConversationActor,
  displayName: string | null,
  target: CommandTarget,
  now: Date,
) {
  if (target.kind === "reply") {
    const thread = await scopedThread(tx, actor, target.conversationId);
    const [parent] = await tx.select({ id: conversationMessages.id }).from(conversationMessages).where(and(
      eq(conversationMessages.storeId, actor.storeId),
      eq(conversationMessages.conversationId, thread.id),
      eq(conversationMessages.id, target.parentMessageId),
    )).limit(1);
    if (!parent) throw new AppError("not_found", 404);
    if (thread.status === "closed") {
      if (actor.role === "merchant") throw new ConversationConflict("thread_closed");
      const [replacement] = await openContext(tx, thread);
      if (replacement) throw new ConversationConflict("newer_thread", replacement.id);
    }
    return thread;
  }

  if (actor.role !== "buyer") throw new AppError("forbidden", 403);
  const key = {
    storeId: actor.storeId, buyerId: actor.buyerId, contextType: target.context.type, contextRef: target.ref,
  };
  await lockContext(tx, key);
  const snapshot = await resolveSnapshot(tx, actor, target);
  const [existing] = await openContext(tx, key);
  if (existing) return existing;
  const [thread] = await tx.insert(conversations).values({
    ...key,
    buyerDisplayName: boundedDisplayText(displayName, 120),
    contextSnapshot: snapshot,
    createdAt: now,
    lastActivityAt: now,
  }).returning();
  return thread;
}

function result(message: Pick<Message, "conversationId" | "id" | "seq">) {
  return { conversationId: message.conversationId, messageId: message.id, sequence: message.seq };
}

async function append(
  db: Database,
  incomingActor: ConversationActor,
  input: MessageInput,
  target: CommandTarget,
  ports: ConversationWritePorts,
): Promise<RecordedMessage> {
  const body = conversationText(input.text);
  const storeId = assertUuid(incomingActor.storeId, "storeId");
  const actor = incomingActor.role === "buyer"
    ? { ...incomingActor, storeId, buyerId: assertUuid(incomingActor.buyerId, "buyerId") }
    : { ...incomingActor, storeId };
  const { namespace, keys } = sourceKeys(actor, input.source);
  if (input.source.kind === "adapter" && (!ports.authorizeAdapter || !ports.recordAdapterMessage)) {
    throw new AppError("forbidden", 403);
  }

  return db.transaction(async (tx) => {
    const { actorId, displayName } = await assertConversationAccess(tx, actor, "write");
    // The operation lock always precedes the optional message lock. An alias can race
    // on either key, even if the two requests claim different actors.
    for (const { keyKind, keyHash } of keys) {
      await lock(tx, "conversations/source", actor.storeId, namespace, keyKind, keyHash);
    }
    const fingerprint = digest([actor.role, actorId, input.text, target.kind, ...(target.kind === "open"
      ? [target.context.type, target.ref]
      : [target.conversationId, target.parentMessageId])]);
    const scope = { storeId: actor.storeId, namespace, fingerprint };
    const existing = await tx.select().from(conversationSources).where(and(
      eq(conversationSources.storeId, scope.storeId),
      eq(conversationSources.namespace, namespace),
      or(...keys.map(({ keyKind, keyHash }) => and(
        eq(conversationSources.keyKind, keyKind), eq(conversationSources.keyHash, keyHash),
      ))),
    ));
    const prior = existing[0];
    if (input.source.kind === "adapter") {
      await ports.authorizeAdapter?.(tx, { replay: Boolean(prior) });
    }
    if (prior) {
      const expectedPhysicalKey = keys.some((key) => key.keyKind === "message");
      const matchingPhysicalKey = existing.some((key) => key.keyKind === "message");
      if ((expectedPhysicalKey && !matchingPhysicalKey) ||
          existing.some((row) => row.fingerprint !== fingerprint || row.messageId !== prior.messageId)) {
        throw new ConversationConflict("source_collision");
      }
      const [message] = await tx.select().from(conversationMessages).where(and(
        eq(conversationMessages.storeId, scope.storeId),
        eq(conversationMessages.conversationId, prior.conversationId),
        eq(conversationMessages.id, prior.messageId),
      ));
      const aliases = keys.filter((key) => !existing.some((row) => row.keyKind === key.keyKind && row.keyHash === key.keyHash));
      if (aliases.length) {
        await tx.insert(conversationSources).values(aliases.map((key) => ({
          ...scope, ...key, conversationId: prior.conversationId, messageId: prior.messageId,
        })));
      }
      return { ...result(message), replayed: true };
    }

    await lock(tx, "conversations/rate", actor.storeId, actor.role, actorId);
    if (actor.role === "buyer") await lock(tx, "conversations/buyer-rate", actor.storeId);
    const now = new Date();
    await assertRate(tx, actor, actorId, now);
    const thread = await chooseThread(tx, actor, displayName, target, now);
    const createdAt = new Date(Math.max(thread.lastActivityAt.getTime(), Date.now()));
    const [message] = await tx.insert(conversationMessages).values({
      storeId: actor.storeId,
      conversationId: thread.id,
      seq: thread.lastSeq + 1,
      sender: actor.role,
      buyerId: actor.role === "buyer" ? actorId : null,
      merchantUserId: actor.role === "merchant" ? actorId : null,
      parentMessageId: target.kind === "reply" ? target.parentMessageId : null,
      body,
      createdAt,
    }).returning();

    await tx.insert(conversationSources).values(keys.map((key) => ({
      ...scope, ...key, conversationId: thread.id, messageId: message.id,
    })));
    await tx.update(conversations).set({
      lastSeq: message.seq,
      lastSender: actor.role,
      status: waitingFor(actor.role),
      closedAt: null,
      version: thread.version + 1,
      lastActivityAt: createdAt,
    }).where(and(eq(conversations.storeId, thread.storeId), eq(conversations.id, thread.id)));

    const recipientRole = actor.role === "buyer" ? "merchant" : "buyer";
    const delivery = await ports.resolveDelivery?.(tx, { storeId: actor.storeId, buyerId: thread.buyerId, recipientRole });
    const route = delivery?.route ?? (recipientRole === "merchant" ? "dashboard" : "buyer_store_bot");
    const targetRef = delivery?.route !== "dashboard" ? delivery : null;
    if (targetRef && (!targetRef.destinationKey || !targetRef.activationStamp ||
      targetRef.destinationKey.length > 250 || targetRef.activationStamp.length > 250)) {
      throw new AppError("invalid_input", 400, { field: "destination" });
    }
    await tx.insert(conversationDeliveries).values({
      storeId: actor.storeId,
      conversationId: thread.id,
      messageId: message.id,
      recipientRole,
      route,
      destinationKey: targetRef?.destinationKey,
      activationStamp: targetRef?.activationStamp,
      status: route === "dashboard" ? "inbox_only" : targetRef ? "pending" : "failed",
      failureCode: route === "dashboard" ? "setup_required" : targetRef ? null : "recipient_unavailable",
      nextAttemptAt: createdAt,
      finishedAt: targetRef ? null : createdAt,
      createdAt,
    });

    if (input.source.kind === "adapter") await ports.recordAdapterMessage?.(tx, result(message));
    return { ...result(message), replayed: false };
  });
}

export function openOrReuseAndAppend(
  db: Database,
  actor: Buyer,
  input: MessageInput & { context: ConversationContext },
  ports: ConversationWritePorts,
) {
  return append(db, actor, input, { kind: "open", context: input.context, ref: contextRef(input.context) }, ports);
}

export function appendReply(
  db: Database,
  actor: ConversationActor,
  input: MessageInput & { conversationId: string; parentMessageId: string },
  ports: ConversationWritePorts = {},
) {
  return append(db, actor, input, {
    kind: "reply",
    conversationId: assertUuid(input.conversationId, "conversationId"),
    parentMessageId: assertUuid(input.parentMessageId, "parentMessageId"),
  }, ports);
}

export async function setConversationStatus(
  db: Database,
  actor: Merchant,
  input: { conversationId: string; action: "close" | "reopen"; expectedVersion: number },
) {
  const id = assertUuid(input.conversationId, "conversationId");
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 ||
      (input.action !== "close" && input.action !== "reopen")) {
    throw new AppError("invalid_input", 400, { field: "status" });
  }
  if (actor.role !== "merchant") throw new AppError("forbidden", 403);

  return db.transaction(async (tx) => {
    await assertConversationAccess(tx, actor, "write");
    const thread = await scopedThread(tx, actor, id);
    if (thread.version !== input.expectedVersion) throw new ConversationConflict("stale_version");
    const close = input.action === "close";
    if (close === (thread.status === "closed")) return conversationView(thread);
    if (!close) {
      const [replacement] = await openContext(tx, thread);
      if (replacement) throw new ConversationConflict("newer_thread", replacement.id);
    }
    const [changed] = await tx.update(conversations).set({
      status: close ? "closed" : waitingFor(thread.lastSender ?? "buyer"),
      closedAt: close ? new Date() : null,
      version: thread.version + 1,
    }).where(and(eq(conversations.storeId, thread.storeId), eq(conversations.id, thread.id))).returning();
    return conversationView(changed);
  });
}
