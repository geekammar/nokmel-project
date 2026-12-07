import type { Executor } from "@/db/types";
import {
  notificationEvents,
  type NotificationEvent,
  type Order,
} from "@/db/schema";
import { loadActiveMerchantTarget } from "./targets";

type MerchantEventInput = {
  storeId: string;
  eventType: string;
  dedupeKey: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
  now: Date;
};

export type EnqueuedNotificationEvent = NotificationEvent | null;

export async function enqueueMerchantEventTx(
  executor: Executor,
  input: MerchantEventInput,
): Promise<EnqueuedNotificationEvent> {
  const target = await loadActiveMerchantTarget(executor, input.storeId);
  if (!target) return null;
  const [event] = await executor
    .insert(notificationEvents)
    .values({
      storeId: input.storeId,
      eventType: input.eventType,
      eventVersion: 1,
      dedupeKey: input.dedupeKey,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      targetId: target.id,
      targetGeneration: target.generation,
      payload: input.payload,
      status: "pending",
      attempts: 0,
      nextAttemptAt: input.now,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoNothing({
      target: [notificationEvents.storeId, notificationEvents.dedupeKey],
    })
    .returning();
  return event ?? null;
}

export async function enqueueOrderPlacedTx(
  executor: Executor,
  input: { order: Pick<Order, "id" | "storeId" | "orderNumber" | "totalMinor" | "currency" | "fulfillmentMethod">; now: Date },
): Promise<EnqueuedNotificationEvent> {
  return enqueueMerchantEventTx(executor, {
    storeId: input.order.storeId,
    eventType: "order.placed",
    dedupeKey: `order.placed:${input.order.id}`,
    aggregateType: "order",
    aggregateId: input.order.id,
    payload: {
      orderNumber: input.order.orderNumber,
      totalMinor: input.order.totalMinor,
      currency: input.order.currency,
      fulfillmentMethod: input.order.fulfillmentMethod,
    },
    now: input.now,
  });
}

export async function enqueueOrderStatusTx(
  executor: Executor,
  input: {
    order: Pick<Order, "id" | "storeId" | "orderNumber" | "totalMinor" | "currency" | "fulfillmentMethod">;
    eventType: "order.ready_for_pickup" | "order.collected";
    now: Date;
  },
): Promise<EnqueuedNotificationEvent> {
  return enqueueMerchantEventTx(executor, {
    storeId: input.order.storeId,
    eventType: input.eventType,
    dedupeKey: `${input.eventType}:${input.order.id}`,
    aggregateType: "order",
    aggregateId: input.order.id,
    payload: {
      orderNumber: input.order.orderNumber,
      totalMinor: input.order.totalMinor,
      currency: input.order.currency,
      fulfillmentMethod: input.order.fulfillmentMethod,
    },
    now: input.now,
  });
}

export async function enqueueTransferReviewTx(
  executor: Executor,
  input: {
    storeId: string;
    orderId: string;
    orderNumber: string;
    totalMinor: number;
    currency: "EGP";
    evidenceId: string;
    now: Date;
  },
): Promise<EnqueuedNotificationEvent> {
  return enqueueMerchantEventTx(executor, {
    storeId: input.storeId,
    eventType: "payment.transfer_review",
    dedupeKey: `payment.transfer_review:${input.evidenceId}`,
    aggregateType: "order",
    aggregateId: input.orderId,
    payload: {
      orderNumber: input.orderNumber,
      totalMinor: input.totalMinor,
      currency: input.currency,
    },
    now: input.now,
  });
}

export async function enqueuePaymentVerifiedTx(
  executor: Executor,
  input: {
    storeId: string;
    orderId: string;
    orderNumber: string;
    totalMinor: number;
    currency: "EGP";
    evidenceId: string;
    now: Date;
  },
): Promise<EnqueuedNotificationEvent> {
  return enqueueMerchantEventTx(executor, {
    storeId: input.storeId,
    eventType: "payment.verified",
    dedupeKey: `payment.verified:${input.evidenceId}`,
    aggregateType: "order",
    aggregateId: input.orderId,
    payload: {
      orderNumber: input.orderNumber,
      totalMinor: input.totalMinor,
      currency: input.currency,
    },
    now: input.now,
  });
}
