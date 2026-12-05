import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { conversationDeliveries, conversationMessages, conversations } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { AppError, assertUuid } from "../identity";
import { type DeliveryFailureCode, type DeliveryTarget } from "./contracts";
import { conversationExcerpt, pageLimit } from "./validation";

export const CONVERSATION_DELIVERY_LEASE_MS = 60_000;
export const CONVERSATION_DELIVERY_MAX_ATTEMPTS = 8;
export const CONVERSATION_DELIVERY_MAX_AGE_MS = 24 * 60 * 60_000;
const RETRY_MAX_WAIT_MS = 60 * 60_000;

type Delivery = typeof conversationDeliveries.$inferSelect;
type ExternalRoute = Exclude<DeliveryTarget, { route: "dashboard" }>;
type Failure = Exclude<DeliveryFailureCode, "setup_required" | "ambiguous" | "retry_exhausted">;

export type ConversationDeliveryClaim = {
  storeId: string;
  id: string;
  claimToken: string;
};
export type ConversationDeliveryWork = ConversationDeliveryClaim & {
  route: ExternalRoute;
  conversationId: string;
  buyerId: string;
  recipientRole: Delivery["recipientRole"];
  messageId: string;
  text: string;
  parentMessageId: string | null;
  parentExcerpt: string | null;
};

const clearClaim = { claimToken: null, leaseUntil: null, startedAt: null };

function scope(storeId: string, id: string) {
  return and(eq(conversationDeliveries.storeId, storeId), eq(conversationDeliveries.id, id));
}

function fence(claim: ConversationDeliveryClaim, now?: Date) {
  return and(
    scope(assertUuid(claim.storeId, "storeId"), assertUuid(claim.id, "id")),
    eq(conversationDeliveries.claimToken, assertUuid(claim.claimToken, "claimToken")),
    gt(conversationDeliveries.leaseUntil, now ?? sql`clock_timestamp()`),
  );
}

function agedOut(job: Delivery, at: Date) {
  return job.attempts >= CONVERSATION_DELIVERY_MAX_ATTEMPTS ||
    at.getTime() - job.createdAt.getTime() >= CONVERSATION_DELIVERY_MAX_AGE_MS;
}

export async function claimConversationDeliveries(
  db: Database,
  input: { storeId: string; limit?: number; now?: Date },
): Promise<ConversationDeliveryClaim[]> {
  const storeId = assertUuid(input.storeId, "storeId");
  const limit = pageLimit(input.limit ?? 10);
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const rows = await tx.select().from(conversationDeliveries).where(and(
      eq(conversationDeliveries.storeId, storeId),
      or(
        and(eq(conversationDeliveries.status, "pending"), lte(conversationDeliveries.nextAttemptAt, now)),
        and(inArray(conversationDeliveries.status, ["claimed", "sending"]), lte(conversationDeliveries.leaseUntil, now)),
      ),
    )).orderBy(asc(conversationDeliveries.nextAttemptAt), asc(conversationDeliveries.id))
      .limit(limit).for("update", { skipLocked: true });
    const claims: ConversationDeliveryClaim[] = [];
    for (const row of rows) {
      const expiredAttempt = row.status === "sending";
      if (expiredAttempt || agedOut(row, now)) {
        await tx.update(conversationDeliveries).set({
          ...clearClaim,
          status: expiredAttempt ? "unknown" : "failed",
          failureCode: expiredAttempt ? "ambiguous" : "retry_exhausted",
          finishedAt: now,
        }).where(scope(storeId, row.id));
        continue;
      }
      const claimToken = randomUUID();
      await tx.update(conversationDeliveries).set({
        status: "claimed",
        claimToken,
        leaseUntil: new Date(now.getTime() + CONVERSATION_DELIVERY_LEASE_MS),
      }).where(scope(storeId, row.id));
      claims.push({ storeId, id: row.id, claimToken });
    }
    return claims;
  });
}

/** Check the pinned destination in this database transaction. Begin network I/O only after commit. */
export async function startConversationDelivery(
  db: Database,
  claim: ConversationDeliveryClaim,
  authorize: (tx: Transaction, work: ConversationDeliveryWork) => Promise<boolean>,
  now?: Date,
): Promise<ConversationDeliveryWork | null> {
  return db.transaction(async (tx) => {
    const [job] = await tx.select().from(conversationDeliveries).where(and(
      fence(claim, now), eq(conversationDeliveries.status, "claimed"),
    )).for("update").limit(1);
    if (!job || job.route === "dashboard" || !job.destinationKey || !job.activationStamp) return null;

    const parent = alias(conversationMessages, "parent_conversation_message");
    const [row] = await tx.select({
      buyerId: conversations.buyerId,
      text: conversationMessages.body,
      parentMessageId: conversationMessages.parentMessageId,
      parentText: parent.body,
    }).from(conversationMessages)
      .innerJoin(conversations, and(
        eq(conversations.storeId, conversationMessages.storeId),
        eq(conversations.id, conversationMessages.conversationId),
      ))
      .leftJoin(parent, and(
        eq(parent.storeId, conversationMessages.storeId),
        eq(parent.conversationId, conversationMessages.conversationId),
        eq(parent.id, conversationMessages.parentMessageId),
      ))
      .where(and(
        eq(conversationMessages.storeId, claim.storeId),
        eq(conversationMessages.conversationId, job.conversationId),
        eq(conversationMessages.id, job.messageId),
      )).limit(1);
    const work: ConversationDeliveryWork = {
      ...claim,
      route: { route: job.route, destinationKey: job.destinationKey, activationStamp: job.activationStamp },
      conversationId: job.conversationId,
      buyerId: row.buyerId,
      recipientRole: job.recipientRole,
      messageId: job.messageId,
      text: row.text,
      parentMessageId: row.parentMessageId,
      parentExcerpt: row.parentText ? conversationExcerpt(row.parentText) : null,
    };
    const authorized = await authorize(tx, work);
    const startedAt = now ?? new Date();
    const exhausted = agedOut(job, startedAt);
    if (exhausted || !authorized) {
      await tx.update(conversationDeliveries).set({
        ...clearClaim, status: "failed",
        failureCode: exhausted ? "retry_exhausted" : "revoked", finishedAt: startedAt,
      }).where(fence(claim, now));
      return null;
    }
    const [started] = await tx.update(conversationDeliveries).set({
      status: "sending", startedAt, attempts: job.attempts + 1,
      leaseUntil: new Date(startedAt.getTime() + CONVERSATION_DELIVERY_LEASE_MS),
    }).where(fence(claim, now)).returning({ id: conversationDeliveries.id });
    return started ? work : null;
  });
}

export type ConversationDeliveryOutcome =
  | {
      kind: "sent";
      /** Save the provider message reference and mapping through this database-only callback. */
      recordMapping: (
        tx: Transaction,
        input: { storeId: string; conversationId: string; messageId: string; recipientRole: Delivery["recipientRole"] },
      ) => Promise<void>;
    }
  | { kind: "retry"; retryAfterSeconds: number }
  | { kind: "unknown" }
  | {
      kind: "definitive_failure";
      code: Failure;
      /** The resolver may return one currently authorized fallback after a proven rejection. */
      resolveFallback?: (
        tx: Transaction,
        input: { storeId: string; route: ExternalRoute },
      ) => Promise<ExternalRoute | null>;
    };

/** Returns false when another claim fenced this worker or the result does not match the state. */
export async function completeConversationDelivery(
  db: Database,
  claim: ConversationDeliveryClaim,
  outcome: ConversationDeliveryOutcome,
  clockOverride?: Date,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [job] = await tx.select().from(conversationDeliveries).where(and(
      fence(claim, clockOverride),
      inArray(conversationDeliveries.status, outcome.kind === "definitive_failure" ? ["claimed", "sending"] : ["sending"]),
    )).for("update").limit(1);
    const now = clockOverride ?? new Date();
    if (!job?.leaseUntil || job.leaseUntil <= now) return false;

    const finish = { ...clearClaim, finishedAt: now };
    let change: Partial<Delivery>;
    switch (outcome.kind) {
      case "sent":
        await outcome.recordMapping(tx, {
          storeId: job.storeId, conversationId: job.conversationId, messageId: job.messageId,
          recipientRole: job.recipientRole,
        });
        change = { ...finish, status: "sent", failureCode: null };
        break;
      case "unknown":
        change = { ...finish, status: "unknown", failureCode: "ambiguous" };
        break;
      case "retry": {
        if (!Number.isFinite(outcome.retryAfterSeconds) || outcome.retryAfterSeconds < 0) {
          throw new AppError("invalid_input", 400, { field: "retryAfterSeconds" });
        }
        const delay = Math.max(outcome.retryAfterSeconds * 1000, 1000 * 2 ** job.attempts);
        const nextAttemptAt = new Date(now.getTime() + delay);
        change = delay > RETRY_MAX_WAIT_MS || agedOut(job, nextAttemptAt)
          ? { ...finish, status: "failed", failureCode: "retry_exhausted" }
          : { ...clearClaim, status: "pending", nextAttemptAt, failureCode: null };
        break;
      }
      case "definitive_failure": {
        change = { ...finish, status: "failed", failureCode: outcome.code };
        if (job.route === "notification_bot" && outcome.code !== "revoked" &&
            !job.usedFallback && !agedOut(job, now) && job.destinationKey &&
            job.activationStamp && outcome.resolveFallback) {
          const fallback = await outcome.resolveFallback(tx, {
            storeId: job.storeId,
            route: { route: job.route, destinationKey: job.destinationKey, activationStamp: job.activationStamp },
          });
          if (fallback?.route === "store_bot" && fallback.destinationKey && fallback.activationStamp &&
              fallback.destinationKey.length <= 250 && fallback.activationStamp.length <= 250) {
            change = { ...clearClaim, ...fallback, status: "pending", usedFallback: true, nextAttemptAt: now, failureCode: null };
          }
        }
        break;
      }
    }
    await tx.update(conversationDeliveries).set(change).where(scope(claim.storeId, claim.id));
    return true;
  });
}
