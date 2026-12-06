import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { conversationDeliveries as deliveries, conversationMessages, conversations } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { AppError } from "@/modules/identity";
import type { DeliveryClaim, DeliveryFence, DeliveryOutcome, DeliveryRoute } from "./contracts";
import { messageDeliveryJoin, messageFields, toMessageView } from "./projections";
import { boundedKey, conversationLimits, databaseNow, id, validateRoute } from "./validation";

const clearLease = { claimToken: null, leaseUntil: null, startedAt: null };
const maxAttempts = conversationLimits.maxDeliveryAttempts;
const wallClock = sql`clock_timestamp()`;
const parentMessage = alias(conversationMessages, "delivery_parent");

const pastDeadline = and(lte(deliveries.expiresAt, wallClock), or(
  eq(deliveries.status, "pending"), eq(deliveries.status, "claimed"),
));
const expiredStartedClaim = and(eq(deliveries.status, "claimed"),
  lte(deliveries.leaseUntil, wallClock), isNotNull(deliveries.startedAt));
const needsReconciliation = or(pastDeadline, expiredStartedClaim);
const readyToClaim = and(gt(deliveries.expiresAt, wallClock), lt(deliveries.attempts, maxAttempts), or(
  and(eq(deliveries.status, "pending"), lte(deliveries.nextAttemptAt, wallClock)),
  and(eq(deliveries.status, "claimed"), lte(deliveries.leaseUntil, wallClock), isNull(deliveries.startedAt)),
));

export async function listStoresWithDueDeliveries(db: Database, limit: number): Promise<string[]> {
  const rows = await db.select({ storeId: deliveries.storeId }).from(deliveries)
    .where(or(readyToClaim, needsReconciliation))
    .groupBy(deliveries.storeId)
    .orderBy(sql`min(${deliveries.nextAttemptAt})`, asc(deliveries.storeId))
    .limit(limit);
  return rows.map(({ storeId }) => storeId);
}

async function expireDeliveries(tx: Transaction, storeId: string, messageId?: string) {
  const expired = await tx.select().from(deliveries)
    .where(and(eq(deliveries.storeId, storeId),
      messageId ? eq(deliveries.messageId, messageId) : undefined, needsReconciliation))
    .orderBy(asc(deliveries.expiresAt), asc(deliveries.id))
    .limit(20).for("update", { skipLocked: true });
  for (const row of expired) {
    await tx.update(deliveries).set({
      ...clearLease,
      status: row.startedAt ? "unknown" : "failed",
      failure: row.startedAt ? "ambiguous" : "expired",
    }).where(and(eq(deliveries.storeId, storeId), eq(deliveries.id, row.id)));
  }
}

/** Claim one due job, optionally restricted to an exact message. */
export function claimDelivery(db: Database, input: { storeId: string; messageId?: string }): Promise<DeliveryClaim | null> {
  const storeId = id(input.storeId);
  const messageId = input.messageId === undefined ? undefined : id(input.messageId);
  return db.transaction(async (tx) => {
    await expireDeliveries(tx, storeId, messageId);
    const [job] = await tx.select().from(deliveries)
      .where(and(eq(deliveries.storeId, storeId),
        messageId ? eq(deliveries.messageId, messageId) : undefined, readyToClaim))
      .orderBy(asc(deliveries.nextAttemptAt), asc(deliveries.id)).limit(1).for("update", { skipLocked: true });
    if (!job?.destination || !job.routeStamp) return null;
    const token = randomUUID();
    const now = await databaseNow(tx);
    if (now >= job.expiresAt) return null;
    const leaseUntil = new Date(Math.min(job.expiresAt.getTime(),
      now.getTime() + conversationLimits.deliveryLeaseSeconds * 1000));
    await tx.update(deliveries).set({ status: "claimed", claimToken: token, leaseUntil })
      .where(and(eq(deliveries.storeId, storeId), eq(deliveries.id, job.id)));
    const [row] = await tx.select({
      message: messageFields, buyerId: conversations.buyerId,
      parent: { id: parentMessage.id, text: parentMessage.text },
    })
      .from(conversationMessages).innerJoin(deliveries, messageDeliveryJoin)
      .innerJoin(conversations, and(eq(conversations.storeId, conversationMessages.storeId),
        eq(conversations.id, conversationMessages.conversationId)))
      .leftJoin(parentMessage, and(eq(parentMessage.storeId, conversationMessages.storeId),
        eq(parentMessage.conversationId, conversationMessages.conversationId),
        eq(parentMessage.id, conversationMessages.parentId)))
      .where(and(eq(conversationMessages.storeId, storeId), eq(conversationMessages.conversationId, job.conversationId),
        eq(conversationMessages.id, job.messageId)));
    return {
      storeId, deliveryId: job.id, conversationId: job.conversationId, token,
      buyerId: row.buyerId, message: toMessageView(row.message),
      parent: row.parent ? { id: row.parent.id, excerpt: row.parent.text.slice(0, 160).toWellFormed() } : null,
      recipientRole: job.recipientRole, route: { kind: "relay", destination: job.destination, stamp: job.routeStamp },
      attempts: job.attempts, expiresAt: job.expiresAt, leaseUntil,
    };
  });
}

function fence(input: DeliveryFence) {
  return and(eq(deliveries.storeId, id(input.storeId)), eq(deliveries.id, id(input.deliveryId)),
    eq(deliveries.claimToken, id(input.token)), eq(deliveries.status, "claimed"),
    gt(deliveries.leaseUntil, wallClock), gt(deliveries.expiresAt, wallClock));
}

/** Commit this fence immediately before network I/O; one successful start per claim. */
export function startDelivery(db: Database, input: DeliveryFence, revalidate: (tx: Transaction) => Promise<void>) {
  const scope = and(fence(input), isNull(deliveries.startedAt), lt(deliveries.attempts, maxAttempts));
  return db.transaction(async (tx) => {
    const [eligible] = await tx.select({ id: deliveries.id }).from(deliveries).where(scope);
    if (!eligible) return false;
    // Acquire authorization locks before the delivery row. Recheck against wall time after waiting for locks.
    await revalidate(tx);
    const [locked] = await tx.select({ id: deliveries.id }).from(deliveries).where(scope).for("update");
    if (!locked) return false;
    const [started] = await tx.update(deliveries).set({
      startedAt: wallClock, attempts: sql`${deliveries.attempts} + 1`,
    }).where(scope).returning({ id: deliveries.id });
    return Boolean(started);
  });
}

export function completeDelivery(db: Database, input: DeliveryFence, outcome: DeliveryOutcome) {
  if (outcome.kind === "sent") boundedKey(outcome.externalMessageId, "externalMessageId");
  if (outcome.kind === "failed") {
    if (!["blocked", "route_revoked", "rejected"].includes(outcome.failure)) {
      throw new AppError("invalid_input", 400, { field: "failure" });
    }
    if (outcome.fallback) validateRoute(outcome.fallback);
  }
  if (outcome.kind === "retry" && (!Number.isSafeInteger(outcome.delaySeconds) || outcome.delaySeconds < 1)) {
    throw new AppError("invalid_input", 400, { field: "delaySeconds" });
  }
  const scope = fence(input);
  return db.transaction(async (tx) => {
    const [job] = await tx.select().from(deliveries).where(scope).for("update");
    if (!job) return false;
    const next: Partial<typeof deliveries.$inferInsert> = { ...clearLease };
    const now = await databaseNow(tx);
    switch (outcome.kind) {
      case "sent":
        if (!job.startedAt) return false;
        Object.assign(next, { status: "sent", externalMessageId: outcome.externalMessageId });
        break;
      case "unknown":
        if (!job.startedAt) return false;
        Object.assign(next, { status: "unknown", failure: "ambiguous" });
        break;
      case "retry": {
        const availableSeconds = (job.expiresAt.getTime() - now.getTime()) / 1000;
        if (job.attempts >= maxAttempts || outcome.delaySeconds >= availableSeconds) {
          Object.assign(next, { status: "failed", failure: job.attempts >= maxAttempts ? "retry_exhausted" : "expired" });
        } else {
          Object.assign(next, { status: "pending", nextAttemptAt: new Date(now.getTime() + outcome.delaySeconds * 1000) });
        }
        break;
      }
      case "failed": {
        const fallback = outcome.fallback;
        if (fallback && job.recipientRole === "merchant" && !job.fallbackUsed && job.attempts < maxAttempts
          && fallback.destination !== job.destination) {
          Object.assign(next, {
            status: "pending", fallbackUsed: true, destination: fallback.destination,
            routeStamp: fallback.stamp, nextAttemptAt: now,
          });
        } else {
          Object.assign(next, { status: "failed", failure: outcome.failure });
        }
        break;
      }
    }
    const [completed] = await tx.update(deliveries).set(next).where(scope).returning({ id: deliveries.id });
    if (!completed) return false;
    if (outcome.kind === "sent") await outcome.map?.(tx);
    if (outcome.kind === "failed" && job.startedAt) await outcome.recordFailure?.(tx, job.startedAt);
    return true;
  });
}

/** Only an explicitly rejected merchant reply can be queued again within its original budget. */
export async function retryRejectedReply(
  tx: Transaction, input: { storeId: string; conversationId: string; messageId: string; route: DeliveryRoute },
) {
  if (input.route.kind !== "relay") return false;
  validateRoute(input.route);
  const [row] = await tx.update(deliveries).set({
    status: "pending", failure: null, destination: input.route.destination, routeStamp: input.route.stamp,
    nextAttemptAt: wallClock,
  }).where(and(eq(deliveries.storeId, id(input.storeId)), eq(deliveries.conversationId, id(input.conversationId)),
    eq(deliveries.messageId, id(input.messageId)), eq(deliveries.recipientRole, "buyer"),
    eq(deliveries.status, "failed"), inArray(deliveries.failure, ["no_route", "blocked", "route_revoked", "rejected"]),
    gt(deliveries.expiresAt, wallClock), lt(deliveries.attempts, maxAttempts)))
    .returning({ id: deliveries.id });
  return Boolean(row);
}
