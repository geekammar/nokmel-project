import { and, eq, sql } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import {
  manualPaymentAttempts,
  manualPaymentEvidence,
  manualPaymentEvents,
  orders,
  type ManualPaymentEvidence,
  type Order,
} from "@/db/schema";
import { AppError, assertUuid } from "../identity";
import { enqueueTransferReviewTx } from "../notifications/enqueue";
import { isUniqueViolation } from "@/shared/postgres-errors";
import { detectContentType } from "../media";
import {
  assertPaymentBuyerActor,
  loadPaymentEvidenceForOrder,
  lockPaymentOrder,
  openManualPaymentAttemptTx,
  type PaymentAttemptMode,
} from "./attempts";
import { databasePaymentEvidenceStore } from "./database-evidence-store";
import { expireLockedOrderTx } from "./expiry";
import { assertManualPaymentCanStart } from "./state";
import {
  MANUAL_PAYMENT_EVIDENCE_MAX_BYTES,
  assertPaymentReference,
  assertPaymentSubmissionKey,
} from "./validation";

export type PaymentEvidenceInput =
  | {
      kind: "reference";
      reference: unknown;
    }
  | {
      kind: "screenshot";
      bytes: Buffer;
      contentType: unknown;
    };

export type SubmittedPaymentEvidence = {
  order: Order;
  evidence: ManualPaymentEvidence;
  late: boolean;
  replayed: boolean;
};

async function insertPaymentEvent(
  tx: Executor,
  input: {
    storeId: string;
    orderId: string;
    evidenceId: string;
    action: "submitted" | "late_submitted";
    fromPaymentStatus: Order["paymentStatus"];
    toPaymentStatus: Order["paymentStatus"];
    orderRevision: number;
    now: Date;
  },
): Promise<void> {
  await tx.insert(manualPaymentEvents).values({
    storeId: input.storeId,
    orderId: input.orderId,
    evidenceId: input.evidenceId,
    actorUserId: null,
    source: "buyer",
    action: input.action,
    fromPaymentStatus: input.fromPaymentStatus,
    toPaymentStatus: input.toPaymentStatus,
    orderRevision: input.orderRevision,
    reason: null,
    createdAt: input.now,
  });
}

function assertScreenshot(bytes: Buffer, contentType: unknown): { contentType: string; byteSize: number } {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MANUAL_PAYMENT_EVIDENCE_MAX_BYTES) {
    throw new AppError("media_invalid", 400, { field: "file" });
  }
  const detected = detectContentType(bytes);
  if (!detected || detected !== contentType) {
    throw new AppError("media_invalid", 400, { field: "file" });
  }
  return { contentType: detected, byteSize: bytes.length };
}

export async function submitManualPaymentEvidenceTx(
  tx: Executor,
  actorInput: unknown,
  input: {
    orderId: unknown;
    submissionKey: unknown;
    evidence: unknown;
    now?: Date;
  },
): Promise<SubmittedPaymentEvidence> {
  const actor = assertPaymentBuyerActor(actorInput);
  const submissionKey = assertPaymentSubmissionKey(input.submissionKey);
  const now = input.now ?? new Date();

  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`payments.evidence:${actor.storeId}:${submissionKey}`}))`,
  );

  const [existing] = await tx
    .select()
    .from(manualPaymentEvidence)
    .where(
      and(
        eq(manualPaymentEvidence.storeId, actor.storeId),
        eq(manualPaymentEvidence.submissionKey, submissionKey),
      ),
    )
    .limit(1);
  if (existing) {
    const order = await lockPaymentOrder(tx, actor, existing.orderId);
    return { order, evidence: existing, late: existing.late, replayed: true };
  }

  let order = await lockPaymentOrder(tx, actor, input.orderId);
  if (await expireLockedOrderTx(tx, order, now)) {
    order = await lockPaymentOrder(tx, actor, input.orderId);
  }
  const mode: PaymentAttemptMode = assertManualPaymentCanStart(order);
  const opened = await openManualPaymentAttemptTx(tx, actor, {
    orderId: input.orderId,
    now,
  });
  if (opened.mode !== mode) throw new AppError("conflict", 409);
  if (!opened.attempt.senderPhone) {
    throw new AppError("payment_sender_phone_required", 409);
  }

  const evidenceInput = input.evidence;
  if (!evidenceInput || typeof evidenceInput !== "object" || Array.isArray(evidenceInput)) {
    throw new AppError("invalid_input", 400, { field: "evidence" });
  }
  const record = evidenceInput as Record<string, unknown>;
  let kind: "reference" | "screenshot";
  let referenceText: string | null = null;
  let contentType: string | null = null;
  let byteSize: number | null = null;
  let bytes: Buffer | null = null;
  if (record.kind === "reference") {
    kind = "reference";
    referenceText = assertPaymentReference(record.reference);
  } else if (record.kind === "screenshot") {
    kind = "screenshot";
    if (!Buffer.isBuffer(record.bytes)) {
      throw new AppError("media_invalid", 400, { field: "file" });
    }
    const screenshot = assertScreenshot(record.bytes, record.contentType);
    contentType = screenshot.contentType;
    byteSize = screenshot.byteSize;
    bytes = record.bytes;
  } else {
    throw new AppError("invalid_input", 400, { field: "evidence" });
  }

  const late = mode === "late";
  const [evidence] = await tx
    .insert(manualPaymentEvidence)
    .values({
      storeId: order.storeId,
      orderId: order.id,
      buyerId: order.buyerId,
      attemptId: opened.attempt.id,
      kind,
      senderPhone: opened.attempt.senderPhone,
      referenceText,
      contentType,
      byteSize,
      late,
      submissionKey,
      submittedAt: now,
      createdAt: now,
    })
    .returning();

  if (kind === "screenshot" && bytes) {
    try {
      await databasePaymentEvidenceStore.put(tx, {
        evidenceId: evidence.id,
        storeId: order.storeId,
        bytes,
      });
    } catch (error) {
      await databasePaymentEvidenceStore.remove(tx, evidence.id).catch(() => undefined);
      throw error;
    }
  }

  await tx
    .update(manualPaymentAttempts)
    .set({ state: "submitted", submittedAt: now, updatedAt: now })
    .where(
      and(
        eq(manualPaymentAttempts.id, opened.attempt.id),
        eq(manualPaymentAttempts.storeId, order.storeId),
      ),
    );

  const nextStatus: Order["paymentStatus"] = late ? order.paymentStatus : "wallet_under_review";
  const nextRevision = late ? order.revision : order.revision + 1;
  let updatedOrder = order;
  if (!late) {
    const [updated] = await tx
      .update(orders)
      .set({
        paymentStatus: nextStatus,
        revision: nextRevision,
        updatedAt: now,
      })
      .where(
        and(
          eq(orders.storeId, order.storeId),
          eq(orders.id, order.id),
          eq(orders.revision, order.revision),
        ),
      )
      .returning();
    if (!updated) throw new AppError("stale_revision", 409);
    updatedOrder = updated;
  }

  await insertPaymentEvent(tx, {
    storeId: order.storeId,
    orderId: order.id,
    evidenceId: evidence.id,
    action: late ? "late_submitted" : "submitted",
    fromPaymentStatus: order.paymentStatus,
    toPaymentStatus: nextStatus,
    orderRevision: nextRevision,
    now,
  });

  if (!late) {
    await enqueueTransferReviewTx(tx, {
      storeId: order.storeId,
      orderId: order.id,
      orderNumber: updatedOrder.orderNumber,
      totalMinor: updatedOrder.totalMinor,
      currency: updatedOrder.currency,
      evidenceId: evidence.id,
      now,
    });
  }

  return { order: updatedOrder, evidence, late, replayed: false };
}

export async function submitManualPaymentEvidence(
  db: Database,
  actor: unknown,
  input: {
    orderId: unknown;
    submissionKey: unknown;
    evidence: unknown;
    now?: Date;
  },
): Promise<SubmittedPaymentEvidence> {
  try {
    return await db.transaction(async (tx) => submitManualPaymentEvidenceTx(tx, actor, input));
  } catch (error) {
    if (isUniqueViolation(error)) {
      const actorValue = assertPaymentBuyerActor(actor);
      const submissionKey =
        typeof input.submissionKey === "string" ? input.submissionKey : "";
      const [existing] = await db
        .select()
        .from(manualPaymentEvidence)
        .where(
          and(
            eq(manualPaymentEvidence.storeId, actorValue.storeId),
            eq(manualPaymentEvidence.submissionKey, submissionKey),
          ),
        )
        .limit(1);
      if (existing) {
        const order = await db
          .select()
          .from(orders)
          .where(
            and(
              eq(orders.storeId, actorValue.storeId),
              eq(orders.id, existing.orderId),
              eq(orders.buyerId, actorValue.buyerId),
            ),
          )
          .limit(1);
        if (order[0]) {
          return { order: order[0], evidence: existing, late: existing.late, replayed: true };
        }
      }
      throw new AppError("payment_evidence_duplicate", 409);
    }
    throw error;
  }
}

export async function latestPaymentEvidence(
  executor: Executor,
  storeId: string,
  orderId: string,
): Promise<{ normal: ManualPaymentEvidence | null; late: ManualPaymentEvidence | null }> {
  const [normal, late] = await Promise.all([
    loadPaymentEvidenceForOrder(executor, storeId, orderId, false),
    loadPaymentEvidenceForOrder(executor, storeId, orderId, true),
  ]);
  return { normal, late };
}

export async function getPaymentEvidenceById(
  executor: Executor,
  storeIdValue: unknown,
  evidenceIdValue: unknown,
): Promise<ManualPaymentEvidence | null> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const evidenceId = assertUuid(evidenceIdValue, "evidenceId");
  const [row] = await executor
    .select()
    .from(manualPaymentEvidence)
    .where(
      and(
        eq(manualPaymentEvidence.storeId, storeId),
        eq(manualPaymentEvidence.id, evidenceId),
      ),
    )
    .limit(1);
  return row ?? null;
}
