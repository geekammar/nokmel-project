import { and, eq, sql } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { notificationIntents, type NotificationIntent } from "@/db/schema";
import { assertUuid } from "../identity";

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
      updatedAt: input.now,
    })
    .where(eq(notificationIntents.id, assertUuid(intentId, "intentId")));
}
