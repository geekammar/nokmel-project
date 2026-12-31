import { and, eq, isNotNull, isNull, inArray } from "drizzle-orm";
import { notificationIntents, orderDeliverySnapshots, orderLines, orders, productDeliveryContent, products } from "@/db/schema";
import type { Executor } from "@/db/types";
import { AppError } from "../identity";

/**
 * Invoked exactly once at order creation, within its transaction. Future edits
 * to the product never change the purchased content. Never snapshot old orders.
 */
export async function snapshotOrderDeliveryTx(tx: Executor, storeId: string, orderId: string) {
  const lines = await tx.select({
    orderLineId: orderLines.id, message: productDeliveryContent.message, url: productDeliveryContent.url,
    fileName: productDeliveryContent.fileName, fileBytes: productDeliveryContent.fileBytes,
  }).from(orderLines)
    .innerJoin(products, and(eq(products.id, orderLines.productId), eq(products.storeId, orderLines.storeId)))
    .leftJoin(productDeliveryContent, and(eq(productDeliveryContent.productId, products.id), eq(productDeliveryContent.storeId, products.storeId)))
    .where(and(eq(orderLines.storeId, storeId), eq(orderLines.orderId, orderId), eq(products.automaticDelivery, true)));
  if (!lines.length) return;
  for (const line of lines) {
    if (!line.message) throw new AppError("cart_unavailable", 409);
    await tx.insert(orderDeliverySnapshots).values({ ...line, storeId, message: line.message });
  }
}

/**
 * A durable, idempotent entitlement. Call in the same transaction as the
 * trusted payment status transition. No browser-supplied paid boolean.
 * New payment methods must explicitly extend this verified-status contract.
 */
export async function releasePaidOrderDeliveryTx(tx: Executor, storeId: string, orderId: string, now: Date) {
  const [order] = await tx.select({ id: orders.id, buyerId: orders.buyerId }).from(orders).where(and(
    eq(orders.storeId, storeId), eq(orders.id, orderId), eq(orders.paymentStatus, "wallet_verified"),
  )).for("update");
  if (!order) return [];
  const lines = await tx.select({ id: orderLines.id }).from(orderLines)
    .where(and(eq(orderLines.storeId, storeId), eq(orderLines.orderId, orderId)));
  if (!lines.length) return [];
  const released = await tx.update(orderDeliverySnapshots).set({ releasedAt: now }).where(and(
    eq(orderDeliverySnapshots.storeId, storeId),
    inArray(orderDeliverySnapshots.orderLineId, lines.map((line) => line.id)),
    isNull(orderDeliverySnapshots.releasedAt),
  )).returning({ orderLineId: orderDeliverySnapshots.orderLineId });
  // One durable send job per purchased line, committed atomically with payment
  // verification. No private message, URL or bytes ever enter the queue.
  if (released.length) {
    await tx.insert(notificationIntents).values(released.map(({ orderLineId }) => ({
      storeId, buyerId: order.buyerId, orderId, kind: "digital_delivery" as const,
      payload: { deliveryLineId: orderLineId }, status: "pending" as const,
      nextAttemptAt: now, createdAt: now, updatedAt: now,
    }))).onConflictDoNothing();
  }
  return released;
}

/** Internal transport contract only: callers must bind buyerId to the authenticated channel actor. */
export async function loadReleasedOrderDelivery(tx: Executor, actor: { storeId: string; buyerId: string }, orderId: string, orderLineId?: string) {
  return tx.select({
    orderLineId: orderDeliverySnapshots.orderLineId, message: orderDeliverySnapshots.message,
    url: orderDeliverySnapshots.url, fileName: orderDeliverySnapshots.fileName, fileBytes: orderDeliverySnapshots.fileBytes,
  }).from(orderDeliverySnapshots)
    .innerJoin(orderLines, and(eq(orderLines.id, orderDeliverySnapshots.orderLineId), eq(orderLines.storeId, orderDeliverySnapshots.storeId)))
    .innerJoin(orders, and(eq(orders.id, orderLines.orderId), eq(orders.storeId, orderLines.storeId)))
    .where(and(eq(orders.storeId, actor.storeId), eq(orders.buyerId, actor.buyerId), eq(orders.id, orderId),
      eq(orders.paymentStatus, "wallet_verified"), isNotNull(orderDeliverySnapshots.releasedAt),
      orderLineId ? eq(orderDeliverySnapshots.orderLineId, orderLineId) : undefined));
}
