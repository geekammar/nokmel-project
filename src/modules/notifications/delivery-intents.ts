import { and, eq, sql } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { notificationIntents, type NotificationIntent } from "@/db/schema";
import { assertUuid } from "../identity";

export type ReceiptIntent = NotificationIntent;

export async function createOrderReceiptIntent(
  executor: Executor,
  input: {
    storeId: string;
    buyerId: string;
    orderId: string;
    orderNumber: string;
    totalMinor: number;
    currency: "EGP";
    now: Date;
  },
): Promise<ReceiptIntent> {
  const [intent] = await executor
    .insert(notificationIntents)
    .values({
      storeId: input.storeId,
      buyerId: input.buyerId,
      orderId: input.orderId,
      kind: "order_receipt",
      status: "pending",
      payload: {
        orderNumber: input.orderNumber,
        totalMinor: input.totalMinor,
        currency: input.currency,
        paymentMethod: "cod",
        paymentStatus: "cod_pending",
      },
      attempts: 0,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoNothing()
    .returning();
  if (intent) return intent;
  const existing = await loadOrderReceiptIntent(executor, input.storeId, input.orderId);
  if (!existing) throw new Error("Receipt intent was not created.");
  return existing;
}

export async function loadOrderReceiptIntent(
  executor: Executor,
  storeIdValue: unknown,
  orderIdValue: unknown,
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
        eq(notificationIntents.kind, "order_receipt"),
      ),
    )
    .limit(1);
  return intent ?? null;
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
      updatedAt: input.now,
    })
    .where(eq(notificationIntents.id, assertUuid(intentId, "intentId")));
}
