import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { Executor } from "@/db/types";
import {
  manualPaymentAttempts,
  manualPaymentEvidence,
  manualPaymentReviews,
  users,
  type ManualPaymentAttempt,
  type ManualPaymentEvidence,
  type Order,
} from "@/db/schema";

export type PaymentEvidenceView = {
  evidence: ManualPaymentEvidence;
  review: {
    decision: "verified" | "rejected";
    reason: string;
    reviewerEmail: string;
    reviewedAt: Date;
  } | null;
};

export type ManualPaymentSummary = {
  method: Order["paymentMethod"];
  status: Order["paymentStatus"];
  recipientName: string | null;
  recipientPhone: string | null;
  instructionsAr: string | null;
  instructionsEn: string | null;
  expiresAt: Date | null;
  attempt: Pick<ManualPaymentAttempt, "id" | "state" | "senderPhone" | "submittedAt"> | null;
  evidence: PaymentEvidenceView | null;
  lateEvidence: PaymentEvidenceView | null;
  exceptionOpen: boolean;
};

async function evidenceView(
  executor: Executor,
  storeId: string,
  orderId: string,
  late: boolean,
): Promise<PaymentEvidenceView | null> {
  const [row] = await executor
    .select({
      evidence: manualPaymentEvidence,
      decision: manualPaymentReviews.decision,
      reason: manualPaymentReviews.reason,
      reviewerEmail: users.email,
      reviewedAt: manualPaymentReviews.reviewedAt,
    })
    .from(manualPaymentEvidence)
    .leftJoin(
      manualPaymentReviews,
      and(
        eq(manualPaymentReviews.evidenceId, manualPaymentEvidence.id),
        eq(manualPaymentReviews.storeId, manualPaymentEvidence.storeId),
      ),
    )
    .leftJoin(users, eq(users.id, manualPaymentReviews.reviewerUserId))
    .where(
      and(
        eq(manualPaymentEvidence.storeId, storeId),
        eq(manualPaymentEvidence.orderId, orderId),
        eq(manualPaymentEvidence.late, late),
      ),
    )
    .orderBy(desc(manualPaymentEvidence.submittedAt), desc(manualPaymentEvidence.id))
    .limit(1);
  if (!row) return null;
  return {
    evidence: row.evidence,
    review:
      row.decision && row.reason && row.reviewerEmail && row.reviewedAt
        ? {
            decision: row.decision,
            reason: row.reason,
            reviewerEmail: row.reviewerEmail,
            reviewedAt: row.reviewedAt,
          }
        : null,
  };
}

export async function loadManualPaymentSummary(
  executor: Executor,
  order: Pick<
    Order,
    | "storeId"
    | "id"
    | "paymentMethod"
    | "paymentStatus"
    | "paymentRecipientName"
    | "paymentRecipientPhone"
    | "paymentInstructionsAr"
    | "paymentInstructionsEn"
    | "paymentExpiresAt"
  >,
): Promise<ManualPaymentSummary> {
  const [attempt] = await executor
    .select({
      id: manualPaymentAttempts.id,
      state: manualPaymentAttempts.state,
      senderPhone: manualPaymentAttempts.senderPhone,
      submittedAt: manualPaymentAttempts.submittedAt,
    })
    .from(manualPaymentAttempts)
    .where(
      and(
        eq(manualPaymentAttempts.storeId, order.storeId),
        eq(manualPaymentAttempts.orderId, order.id),
      ),
    )
    .orderBy(desc(manualPaymentAttempts.createdAt), desc(manualPaymentAttempts.id))
    .limit(1);
  const [evidence, lateEvidence] = await Promise.all([
    evidenceView(executor, order.storeId, order.id, false),
    evidenceView(executor, order.storeId, order.id, true),
  ]);
  return {
    method: order.paymentMethod,
    status: order.paymentStatus,
    recipientName: order.paymentRecipientName,
    recipientPhone: order.paymentRecipientPhone,
    instructionsAr: order.paymentInstructionsAr,
    instructionsEn: order.paymentInstructionsEn,
    expiresAt: order.paymentExpiresAt,
    attempt: attempt ?? null,
    evidence,
    lateEvidence,
    exceptionOpen: Boolean(lateEvidence && !lateEvidence.review),
  };
}

export function paymentNeedsAttention(summary: ManualPaymentSummary | null): boolean {
  if (!summary) return false;
  if (summary.status === "wallet_under_review") return true;
  if (summary.status === "wallet_refund_due") return true;
  return summary.exceptionOpen;
}

export async function listOpenLatePaymentOrderIds(
  executor: Executor,
  storeId: string,
  orderIds: string[],
): Promise<Set<string>> {
  if (orderIds.length === 0) return new Set();
  const rows = await executor
    .select({ orderId: manualPaymentEvidence.orderId })
    .from(manualPaymentEvidence)
    .leftJoin(
      manualPaymentReviews,
      and(
        eq(manualPaymentReviews.evidenceId, manualPaymentEvidence.id),
        eq(manualPaymentReviews.storeId, manualPaymentEvidence.storeId),
      ),
    )
    .where(
      and(
        eq(manualPaymentEvidence.storeId, storeId),
        eq(manualPaymentEvidence.late, true),
        inArray(manualPaymentEvidence.orderId, orderIds),
        isNull(manualPaymentReviews.id),
      ),
    );
  return new Set(rows.map((row) => row.orderId));
}

export async function listOpenLatePaymentOrderIdsForStore(
  executor: Executor,
  storeId: string,
  limit: number,
): Promise<string[]> {
  const rows = await executor
    .select({ orderId: manualPaymentEvidence.orderId })
    .from(manualPaymentEvidence)
    .leftJoin(
      manualPaymentReviews,
      and(
        eq(manualPaymentReviews.evidenceId, manualPaymentEvidence.id),
        eq(manualPaymentReviews.storeId, manualPaymentEvidence.storeId),
      ),
    )
    .where(
      and(
        eq(manualPaymentEvidence.storeId, storeId),
        eq(manualPaymentEvidence.late, true),
        isNull(manualPaymentReviews.id),
      ),
    )
    .orderBy(desc(manualPaymentEvidence.submittedAt), desc(manualPaymentEvidence.id))
    .limit(limit);
  return rows.map((row) => row.orderId);
}
