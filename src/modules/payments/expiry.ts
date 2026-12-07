import { and, asc, eq, inArray, lte } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { manualPaymentEvents, orders, type Order } from "@/db/schema";
import { releaseOrderReservations } from "../inventory";
import { parsePaymentExpiryLimit } from "./validation";

export const MANUAL_PAYMENT_EXPIRY_REASON =
  "Manual transfer was not verified before expiry.";

export type ExpiredManualPayments = {
  examined: number;
  expired: number;
};

export async function expireManualPaymentsTx(
  tx: Executor,
  input: { now?: Date; limit?: unknown; order?: Pick<typeof orders.$inferSelect, "storeId" | "id"> },
): Promise<ExpiredManualPayments> {
  const now = input.now ?? new Date();
  const limit = parsePaymentExpiryLimit(input.limit);
  const candidates = await tx
    .select()
    .from(orders)
    .where(
      and(
        input.order ? and(eq(orders.storeId, input.order.storeId), eq(orders.id, input.order.id)) : undefined,
        eq(orders.paymentMethod, "manual_wallet"),
        inArray(orders.paymentStatus, ["wallet_awaiting_proof", "wallet_under_review"]),
        lte(orders.paymentExpiresAt, now),
        inArray(orders.fulfillmentStatus, ["pending", "accepted", "preparing"]),
      ),
    )
    .orderBy(asc(orders.createdAt), asc(orders.id))
    .limit(limit)
    .for("update", { skipLocked: true });

  let expired = 0;
  for (const candidate of candidates) {
    const [current] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.storeId, candidate.storeId), eq(orders.id, candidate.id)))
      .for("update")
      .limit(1);
    if (!current) continue;
    if (await expireLockedOrderTx(tx, current, now)) expired += 1;
  }
  return { examined: candidates.length, expired };
}

export async function expireLockedOrderTx(
  tx: Executor,
  current: Order,
  now: Date,
): Promise<boolean> {
  if (
    current.paymentMethod !== "manual_wallet" ||
    (current.paymentStatus !== "wallet_awaiting_proof" &&
      current.paymentStatus !== "wallet_under_review")
  ) {
    return false;
  }
  if (!current.paymentExpiresAt || current.paymentExpiresAt.getTime() > now.getTime()) {
    return false;
  }
  if (!["pending", "accepted", "preparing"].includes(current.fulfillmentStatus)) {
    return false;
  }

  if (current.inventoryTracking) {
    await releaseOrderReservations(tx, {
      storeId: current.storeId,
      orderId: current.id,
      now,
    });
  }
  const nextRevision = current.revision + 1;
  const [updated] = await tx
    .update(orders)
    .set({
      paymentStatus: "wallet_expired",
      fulfillmentStatus: "cancelled",
      cancellationReason: MANUAL_PAYMENT_EXPIRY_REASON,
      cancelledAt: now,
      revision: nextRevision,
      updatedAt: now,
    })
    .where(
      and(
        eq(orders.storeId, current.storeId),
        eq(orders.id, current.id),
        eq(orders.revision, current.revision),
      ),
    )
    .returning({ id: orders.id });
  if (!updated) return false;

  await tx.insert(manualPaymentEvents).values({
    storeId: current.storeId,
    orderId: current.id,
    evidenceId: null,
    actorUserId: null,
    source: "system",
    action: "expired",
    fromPaymentStatus: current.paymentStatus,
    toPaymentStatus: "wallet_expired",
    orderRevision: nextRevision,
    reason: MANUAL_PAYMENT_EXPIRY_REASON,
    createdAt: now,
  });
  return true;
}

export async function expireManualPayments(
  db: Database,
  input: { now?: Date; limit?: unknown } = {},
): Promise<ExpiredManualPayments> {
  return db.transaction(async (tx) => expireManualPaymentsTx(tx, input));
}
