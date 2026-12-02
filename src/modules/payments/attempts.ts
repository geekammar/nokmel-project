import { and, desc, eq, isNull } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import {
  manualPaymentAttempts,
  manualPaymentEvidence,
  orders,
  type ManualPaymentAttempt,
  type ManualPaymentEvidence,
  type Order,
} from "@/db/schema";
import { AppError, assertUuid } from "../identity";
import { assertManualPaymentCanStart } from "./state";
import {
  assertPaymentOrderId,
  assertPaymentSenderPhone,
} from "./validation";

export type PaymentBuyerActor = {
  buyerId: string;
  storeId: string;
};

export type PaymentAttemptMode = "normal" | "late";

export type OpenedPaymentAttempt = {
  order: Order;
  attempt: ManualPaymentAttempt;
  mode: PaymentAttemptMode;
};

export function assertPaymentBuyerActor(value: unknown): PaymentBuyerActor {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppError("forbidden", 403);
  }
  const record = value as Record<string, unknown>;
  try {
    return {
      buyerId: assertUuid(record.buyerId, "buyerId"),
      storeId: assertUuid(record.storeId, "storeId"),
    };
  } catch {
    throw new AppError("forbidden", 403);
  }
}

export async function lockPaymentOrder(
  executor: Executor,
  actor: PaymentBuyerActor,
  orderIdValue: unknown,
): Promise<Order> {
  const orderId = assertPaymentOrderId(orderIdValue);
  const [order] = await executor
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.storeId, actor.storeId),
        eq(orders.buyerId, actor.buyerId),
      ),
    )
    .for("update")
    .limit(1);
  if (!order) throw new AppError("not_found", 404);
  return order;
}

export async function loadPaymentOrder(
  executor: Executor,
  actor: PaymentBuyerActor,
  orderIdValue: unknown,
): Promise<Order | null> {
  const orderId = assertPaymentOrderId(orderIdValue);
  const [order] = await executor
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.id, orderId),
        eq(orders.storeId, actor.storeId),
        eq(orders.buyerId, actor.buyerId),
      ),
    )
    .limit(1);
  return order ?? null;
}

async function openAttempt(
  tx: Executor,
  order: Order,
  now: Date,
): Promise<ManualPaymentAttempt> {
  const [existing] = await tx
    .select()
    .from(manualPaymentAttempts)
    .where(
      and(
        eq(manualPaymentAttempts.storeId, order.storeId),
        eq(manualPaymentAttempts.orderId, order.id),
        isNull(manualPaymentAttempts.submittedAt),
      ),
    )
    .orderBy(desc(manualPaymentAttempts.createdAt))
    .limit(1);
  if (existing) return existing;

  const [created] = await tx
    .insert(manualPaymentAttempts)
    .values({
      storeId: order.storeId,
      orderId: order.id,
      buyerId: order.buyerId,
      state: "sender_phone",
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  return created;
}

export async function openManualPaymentAttemptTx(
  tx: Executor,
  actorInput: unknown,
  input: { orderId: unknown; now?: Date },
): Promise<OpenedPaymentAttempt> {
  const actor = assertPaymentBuyerActor(actorInput);
  const now = input.now ?? new Date();
  const order = await lockPaymentOrder(tx, actor, input.orderId);
  const mode = assertManualPaymentCanStart(order);

  if (mode === "late") {
    const [late] = await tx
      .select({ id: manualPaymentEvidence.id })
      .from(manualPaymentEvidence)
      .where(
        and(
          eq(manualPaymentEvidence.storeId, order.storeId),
          eq(manualPaymentEvidence.orderId, order.id),
          eq(manualPaymentEvidence.late, true),
        ),
      )
      .limit(1);
    if (late) throw new AppError("payment_already_submitted", 409);
  }

  const attempt = await openAttempt(tx, order, now);
  return { order, attempt, mode };
}

export async function recordPaymentSenderPhoneTx(
  tx: Executor,
  actorInput: unknown,
  input: { orderId: unknown; senderPhone: unknown; now?: Date },
): Promise<OpenedPaymentAttempt> {
  const senderPhone = assertPaymentSenderPhone(input.senderPhone);
  const opened = await openManualPaymentAttemptTx(tx, actorInput, input);
  const now = input.now ?? new Date();
  const [updated] = await tx
    .update(manualPaymentAttempts)
    .set({
      senderPhone,
      state: "proof",
      updatedAt: now,
    })
    .where(
      and(
        eq(manualPaymentAttempts.id, opened.attempt.id),
        eq(manualPaymentAttempts.storeId, opened.order.storeId),
      ),
    )
    .returning();
  return { ...opened, attempt: updated };
}

export async function recordPaymentSenderPhone(
  db: Database,
  actor: unknown,
  input: { orderId: unknown; senderPhone: unknown; now?: Date },
): Promise<OpenedPaymentAttempt> {
  return db.transaction(async (tx) => recordPaymentSenderPhoneTx(tx, actor, input));
}

export async function loadPaymentEvidenceForOrder(
  executor: Executor,
  storeId: string,
  orderId: string,
  late: boolean,
): Promise<ManualPaymentEvidence | null> {
  const [row] = await executor
    .select()
    .from(manualPaymentEvidence)
    .where(
      and(
        eq(manualPaymentEvidence.storeId, storeId),
        eq(manualPaymentEvidence.orderId, orderId),
        eq(manualPaymentEvidence.late, late),
      ),
    )
    .orderBy(desc(manualPaymentEvidence.submittedAt), desc(manualPaymentEvidence.id))
    .limit(1);
  return row ?? null;
}
