import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { notificationIntents, type NotificationIntent } from "@/db/schema";
import { assertUuid } from "../identity";
import {
  NOTIFICATION_LEASE_MS,
  NOTIFICATION_MAX_ATTEMPTS,
  nextRetryAt,
  type NotificationDeliveryResult,
} from "./contracts";

export type ReceiptIntent = NotificationIntent;

type OrderIntentInput = {
  storeId: string;
  buyerId: string;
  orderId: string;
  orderNumber: string;
  totalMinor: number;
  currency: "EGP";
  paymentMethod: "cod" | "manual_wallet";
  paymentStatus: string;
  now: Date;
};

async function createOrderIntent(
  executor: Executor,
  kind: "order_receipt" | "wallet_instructions",
  input: OrderIntentInput,
): Promise<ReceiptIntent> {
  const [intent] = await executor
    .insert(notificationIntents)
    .values({
      storeId: input.storeId,
      buyerId: input.buyerId,
      orderId: input.orderId,
      kind,
      status: "pending",
      payload: {
        orderNumber: input.orderNumber,
        totalMinor: input.totalMinor,
        currency: input.currency,
        paymentMethod: input.paymentMethod,
        paymentStatus: input.paymentStatus,
      },
      attempts: 0,
      nextAttemptAt: input.now,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoNothing()
    .returning();
  if (intent) return intent;
  const existing = await loadOrderIntent(executor, input.storeId, input.orderId, kind);
  if (!existing) throw new Error("Notification intent was not created.");
  return existing;
}

export async function createOrderReceiptIntent(
  executor: Executor,
  input: OrderIntentInput,
): Promise<ReceiptIntent> {
  return createOrderIntent(executor, "order_receipt", input);
}

export async function createWalletInstructionsIntent(
  executor: Executor,
  input: OrderIntentInput,
): Promise<ReceiptIntent> {
  return createOrderIntent(executor, "wallet_instructions", input);
}

async function loadOrderIntent(
  executor: Executor,
  storeIdValue: unknown,
  orderIdValue: unknown,
  kind: "order_receipt" | "wallet_instructions",
): Promise<ReceiptIntent | null> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const orderId = assertUuid(orderIdValue, "orderId");
  const [intent] = await executor
    .select()
    .from(notificationIntents)
    .where(
      and(
        eq(notificationIntents.storeId, storeId),
        eq(notificationIntents.orderId, orderId),
        eq(notificationIntents.kind, kind),
      ),
    )
    .limit(1);
  return intent ?? null;
}

export async function loadOrderReceiptIntent(
  executor: Executor,
  storeIdValue: unknown,
  orderIdValue: unknown,
): Promise<ReceiptIntent | null> {
  return loadOrderIntent(executor, storeIdValue, orderIdValue, "order_receipt");
}

export async function loadWalletInstructionsIntent(
  executor: Executor,
  storeIdValue: unknown,
  orderIdValue: unknown,
): Promise<ReceiptIntent | null> {
  return loadOrderIntent(executor, storeIdValue, orderIdValue, "wallet_instructions");
}

export async function markIntentSent(
  executor: Executor,
  intentId: string,
  input: { deliveryMessageId: number | null; now: Date },
): Promise<void> {
  await executor
    .update(notificationIntents)
    .set({
      status: "sent",
      deliveryMessageId: input.deliveryMessageId,
      lastErrorCode: null,
      attempts: sql`${notificationIntents.attempts} + 1`,
      sentAt: input.now,
      updatedAt: input.now,
    })
    .where(eq(notificationIntents.id, assertUuid(intentId, "intentId")));
}

export async function markIntentFailed(
  executor: Executor,
  intentId: string,
  input: { status: "failed" | "unknown"; errorCode: string; now: Date },
): Promise<void> {
  await executor
    .update(notificationIntents)
    .set({
      status: input.status,
      lastErrorCode: input.errorCode,
      attempts: sql`${notificationIntents.attempts} + 1`,
      nextAttemptAt: input.status === "unknown" ? null : input.now,
      updatedAt: input.now,
    })
    .where(eq(notificationIntents.id, assertUuid(intentId, "intentId")));
}

export function buyerIntentReady(now: Date) {
  return and(
    inArray(notificationIntents.status, ["pending", "failed"]),
    or(
      lte(notificationIntents.leaseUntil, now),
      and(
        isNull(notificationIntents.leaseUntil),
        lte(notificationIntents.nextAttemptAt, now),
        sql`${notificationIntents.attempts} < ${NOTIFICATION_MAX_ATTEMPTS}`,
      ),
    ),
  );
}

export async function claimBuyerIntent(
  db: Database,
  input: {
    intentId: string;
    owner: string;
    now: Date;
    leaseMs?: number;
  },
): Promise<NotificationIntent | null> {
  const intentId = assertUuid(input.intentId, "intentId");
  const leaseMs = input.leaseMs ?? NOTIFICATION_LEASE_MS;
  return db.transaction(async (tx) => {
    const [intent] = await tx
      .select()
      .from(notificationIntents)
      .where(
        and(
          eq(notificationIntents.id, intentId),
          buyerIntentReady(input.now),
        ),
      )
      .for("update", { skipLocked: true })
      .limit(1);
    if (!intent) return null;
    if (intent.leaseUntil) {
      await completeBuyerIntent(tx, {
        intent,
        result: { outcome: "unknown", errorCode: "delivery_lease_expired" },
        now: input.now,
      });
      return null;
    }
    const [updated] = await tx
      .update(notificationIntents)
      .set({
        attempts: intent.attempts + 1,
        leaseToken: intent.leaseToken + 1,
        leaseUntil: new Date(input.now.getTime() + leaseMs),
        leaseOwner: input.owner,
        lastAttemptAt: input.now,
        updatedAt: input.now,
      })
      .where(
        and(
          eq(notificationIntents.id, intent.id),
          inArray(notificationIntents.status, ["pending", "failed"]),
        ),
      )
      .returning();
    return updated ?? null;
  });
}

export async function completeBuyerIntent(
  db: Executor,
  input: {
    intent: Pick<NotificationIntent, "id" | "leaseToken" | "attempts">;
    result: NotificationDeliveryResult;
    now: Date;
  },
): Promise<boolean> {
  const result = input.result;
  const sent = result.outcome === "sent";
  const unknown = result.outcome === "unknown";
  const [updated] = await db
    .update(notificationIntents)
    .set({
      status: sent ? "sent" : unknown ? "unknown" : "failed",
      deliveryMessageId: result.outcome === "sent" ? result.providerMessageId : null,
      lastErrorCode: result.outcome === "sent" ? null : result.errorCode,
      nextAttemptAt:
        result.outcome === "retry"
          ? result.retryAfterAt && result.retryAfterAt.getTime() > input.now.getTime()
            ? result.retryAfterAt
            : input.intent.attempts <= 1
              ? input.now
              : nextRetryAt({
                  attempts: input.intent.attempts,
                  now: input.now,
                })
          : null,
      leaseUntil: null,
      leaseOwner: null,
      sentAt: sent ? input.now : null,
      updatedAt: input.now,
    })
    .where(
      and(
        eq(notificationIntents.id, input.intent.id),
        eq(notificationIntents.leaseToken, input.intent.leaseToken),
        inArray(notificationIntents.status, ["pending", "failed"]),
      ),
    )
    .returning({ id: notificationIntents.id });
  return updated !== undefined;
}
