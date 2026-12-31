import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import {
  manualPaymentEvidence,
  manualPaymentEvents,
  manualPaymentReviews,
  orders,
  type Order,
} from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { releaseOrderReservations } from "../inventory";
import { releasePaidOrderDeliveryTx } from "../fulfillment";
import { enqueuePaymentVerifiedTx } from "../notifications/enqueue";
import { findOperation, lockOperation, recordOperation } from "../operations";
import {
  assertPaymentDecision,
  assertPaymentEvidenceId,
  assertPaymentOperationKey,
  assertPaymentOrderId,
  assertPaymentReviewReason,
  assertPaymentReviewSource,
  assertPaymentSettingsRevision,
} from "./validation";
import { assertPaymentReviewable } from "./state";

export type ReviewedManualPayment = {
  evidenceId: string;
  decision: "verified" | "rejected";
  late: boolean;
  orderRevision: number;
  paymentStatus: Order["paymentStatus"];
  replayed: boolean;
};

export async function reviewManualPayment(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    orderId: unknown;
    evidenceId: unknown;
    decision: unknown;
    reason: unknown;
    source: unknown;
    expectedVersion: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<ReviewedManualPayment> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const orderId = assertPaymentOrderId(input.orderId);
  const evidenceId = assertPaymentEvidenceId(input.evidenceId);
  const decision = assertPaymentDecision(input.decision);
  const reason = assertPaymentReviewReason(input.reason);
  const source = assertPaymentReviewSource(input.source);
  const expectedVersion = assertPaymentSettingsRevision(input.expectedVersion);
  const operationKey = assertPaymentOperationKey(input.operationKey);
  const operation = `payments.review:${access.storeId}:${orderId}:${evidenceId}`;
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const recorded = await findOperation(tx, actor!.userId, operation, operationKey);
    if (recorded) {
      return {
        evidenceId: String(recorded.evidenceId ?? evidenceId),
        decision: recorded.decision === "rejected" ? "rejected" : "verified",
        late: recorded.late === true,
        orderRevision: Number(recorded.orderRevision ?? expectedVersion),
        paymentStatus: recorded.paymentStatus as Order["paymentStatus"],
        replayed: true,
      };
    }

    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.storeId, access.storeId), eq(orders.id, orderId)))
      .for("update")
      .limit(1);
    if (!order) throw new AppError("not_found", 404);
    if (order.revision !== expectedVersion) {
      throw new AppError("stale_revision", 409, { field: "expectedVersion" });
    }

    const [evidence] = await tx
      .select()
      .from(manualPaymentEvidence)
      .where(
        and(
          eq(manualPaymentEvidence.storeId, access.storeId),
          eq(manualPaymentEvidence.orderId, orderId),
          eq(manualPaymentEvidence.id, evidenceId),
        ),
      )
      .limit(1);
    if (!evidence) throw new AppError("not_found", 404);

    const [existingReview] = await tx
      .select()
      .from(manualPaymentReviews)
      .where(
        and(
          eq(manualPaymentReviews.storeId, access.storeId),
          eq(manualPaymentReviews.evidenceId, evidenceId),
        ),
      )
      .limit(1);
    if (existingReview) {
      throw new AppError("payment_already_reviewed", 409);
    }

    if (
      !evidence.late &&
      order.paymentExpiresAt &&
      order.paymentExpiresAt.getTime() <= now.getTime() &&
      (order.paymentStatus === "wallet_awaiting_proof" ||
        order.paymentStatus === "wallet_under_review")
    ) {
      throw new AppError("payment_expired", 409);
    }

    assertPaymentReviewable(order, evidence.late);

    let nextStatus: Order["paymentStatus"] = order.paymentStatus;
    let nextRevision = order.revision;
    if (!evidence.late) {
      if (decision === "verified") {
        nextStatus = "wallet_verified";
        nextRevision = order.revision + 1;
        const [updated] = await tx
          .update(orders)
          .set({ paymentStatus: nextStatus, revision: nextRevision, updatedAt: now })
          .where(
            and(
              eq(orders.storeId, access.storeId),
              eq(orders.id, orderId),
              eq(orders.revision, order.revision),
            ),
          )
          .returning({ id: orders.id });
        if (!updated) throw new AppError("stale_revision", 409);
      } else {
        if (!["pending", "accepted", "preparing"].includes(order.fulfillmentStatus)) {
          throw new AppError("payment_not_reviewable", 409);
        }
        if (order.inventoryTracking) {
          await releaseOrderReservations(tx, {
            storeId: access.storeId,
            orderId,
            now,
          });
        }
        nextStatus = "wallet_rejected";
        nextRevision = order.revision + 1;
        const [updated] = await tx
          .update(orders)
          .set({
            paymentStatus: nextStatus,
            fulfillmentStatus: "cancelled",
            cancellationReason: `Transfer rejected: ${reason}`,
            cancelledAt: now,
            revision: nextRevision,
            updatedAt: now,
          })
          .where(
            and(
              eq(orders.storeId, access.storeId),
              eq(orders.id, orderId),
              eq(orders.revision, order.revision),
            ),
          )
          .returning({ id: orders.id });
        if (!updated) throw new AppError("stale_revision", 409);
      }
    }

    const [review] = await tx
      .insert(manualPaymentReviews)
      .values({
        storeId: access.storeId,
        orderId,
        evidenceId,
        reviewerUserId: actor!.userId,
        source,
        decision,
        reason,
        reviewedAt: now,
      })
      .returning();

    await tx.insert(manualPaymentEvents).values({
      storeId: access.storeId,
      orderId,
      evidenceId,
      actorUserId: actor!.userId,
      source,
      action: evidence.late
        ? decision === "verified"
          ? "late_verified"
          : "late_rejected"
        : decision,
      fromPaymentStatus: order.paymentStatus,
      toPaymentStatus: nextStatus,
      orderRevision: nextRevision,
      reason,
      createdAt: now,
    });

    if (!evidence.late && decision === "verified") {
      await releasePaidOrderDeliveryTx(tx, access.storeId, orderId, now);
      await enqueuePaymentVerifiedTx(tx, {
        storeId: access.storeId,
        orderId,
        orderNumber: order.orderNumber,
        totalMinor: order.totalMinor,
        currency: order.currency,
        evidenceId,
        now,
      });
    }

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      {
        evidenceId,
        decision,
        late: evidence.late,
        orderRevision: nextRevision,
        paymentStatus: nextStatus,
        reviewId: review.id,
      },
      now,
    );

    return {
      evidenceId,
      decision,
      late: evidence.late,
      orderRevision: nextRevision,
      paymentStatus: nextStatus,
      replayed: false,
    };
  });
}
