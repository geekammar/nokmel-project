import { historicalCodScope, ROOH_COD_STORE } from "../controlled-cod";
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Database, Executor, Transaction } from "@/db/types";
import {
  notificationDeliveryAttempts,
  notificationEvents,
  notificationIntents,
  type NotificationEvent,
  type NotificationTarget,
} from "@/db/schema";
import {
  NOTIFICATION_BATCH_LIMIT,
  NOTIFICATION_LEASE_MS,
  NOTIFICATION_MAX_ATTEMPTS,
  nextRetryAt,
  type NotificationDeliveryResult,
  type NotificationTransport,
} from "./contracts";
import { assertUuid } from "../identity";
import { buyerIntentReady, claimBuyerIntent, completeBuyerIntent } from "./delivery-intents";
import { loadTarget } from "./targets";

export type NotificationDispatchSummary = {
  eventsExamined: number;
  eventsSent: number;
  eventsRetried: number;
  eventsUnknown: number;
  eventsTerminal: number;
  eventsSuperseded: number;
  intentsExamined: number;
  intentsSent: number;
  intentsRetried: number;
  intentsUnknown: number;
  intentsTerminal: number;
};

export function emptyDispatchSummary(): NotificationDispatchSummary {
  return {
    eventsExamined: 0,
    eventsSent: 0,
    eventsRetried: 0,
    eventsUnknown: 0,
    eventsTerminal: 0,
    eventsSuperseded: 0,
    intentsExamined: 0,
    intentsSent: 0,
    intentsRetried: 0,
    intentsUnknown: 0,
    intentsTerminal: 0,
  };
}

type ClaimedEvent = { event: NotificationEvent; target: NotificationTarget };
type ExactOrderScope = { storeId: string; orderId: string; eventId: string };
type MerchantTransport = Pick<NotificationTransport, "deliverMerchant">;
type MerchantDispatchInput = { transport: MerchantTransport; now: Date; limit?: number; owner?: string; leaseMs?: number };

async function claimEvents(
  db: Database,
  input: { now: Date; limit: number; owner: string; leaseMs: number },
  scope: ExactOrderScope | null,
): Promise<{ claimed: ClaimedEvent[]; superseded: number; unknown: number }>  {
  return db.transaction(async (tx: Transaction) => {
    const rows = await tx
      .select()
      .from(notificationEvents)
      .where(
        and(
          !scope && historicalCodScope(ROOH_COD_STORE)
            ? sql`not exists (select 1 from public.staging_cod_permits p where p.store_id=${notificationEvents.storeId} and ${notificationEvents.aggregateType}='order' and p.consumed_order_id=${notificationEvents.aggregateId})`
            : undefined,
          ...(scope ? [eq(notificationEvents.storeId, scope.storeId), eq(notificationEvents.id, scope.eventId),
            eq(notificationEvents.aggregateType, "order"), eq(notificationEvents.aggregateId, scope.orderId),
            eq(notificationEvents.eventType, "order.placed"), eq(notificationEvents.dedupeKey, `order.placed:${scope.orderId}`)] : []),
          or(
            and(
              inArray(notificationEvents.status, ["pending", "failed"]),
              sql`${notificationEvents.attempts} < ${NOTIFICATION_MAX_ATTEMPTS}`,
              lte(notificationEvents.nextAttemptAt, input.now),
              or(
                isNull(notificationEvents.leaseUntil),
                lte(notificationEvents.leaseUntil, input.now),
              ),
            ),
            and(
              eq(notificationEvents.status, "processing"),
              lte(notificationEvents.leaseUntil, input.now),
            ),
          ),
        ),
      )
      .orderBy(asc(notificationEvents.createdAt), asc(notificationEvents.id))
      .limit(input.limit)
      .for("update", { skipLocked: true });

    const claimed: ClaimedEvent[] = [];
    let superseded = 0;
    let unknown = 0;
    for (const event of rows) {
      if (event.status === "processing") {
        await finishEvent(tx, {
          event,
          result: { outcome: "unknown", errorCode: "delivery_lease_expired" },
          now: input.now,
        });
        unknown += 1;
        continue;
      }
      const target = await loadTarget(tx, event.storeId, event.targetId);
      if (
        !target ||
        !target.active ||
        target.generation !== event.targetGeneration ||
        target.kind !== "merchant"
      ) {
        await tx
          .update(notificationEvents)
          .set({
            status: "superseded",
            nextAttemptAt: null,
            leaseUntil: null,
            leaseOwner: null,
            lastErrorCode: "target_generation_inactive",
            terminalAt: input.now,
            updatedAt: input.now,
          })
          .where(
            and(
              eq(notificationEvents.storeId, event.storeId),
              eq(notificationEvents.id, event.id),
            ),
          );
        superseded += 1;
        continue;
      }
      const [updated] = await tx
        .update(notificationEvents)
        .set({
          status: "processing",
          attempts: event.attempts + 1,
          leaseToken: event.leaseToken + 1,
          leaseUntil: new Date(input.now.getTime() + input.leaseMs),
          leaseOwner: input.owner,
          lastAttemptAt: input.now,
          updatedAt: input.now,
        })
        .where(
          and(
            eq(notificationEvents.storeId, event.storeId),
            eq(notificationEvents.id, event.id),
          ),
        )
        .returning();
      if (updated) claimed.push({ event: updated, target });
    }
    return { claimed, superseded, unknown };
  });
}

async function safeDeliver(
  transport: MerchantTransport,
  event: NotificationEvent,
  target: NotificationTarget,
): Promise<NotificationDeliveryResult> {
  try {
    return await transport.deliverMerchant({ event, target });
  } catch {
    return { outcome: "unknown", errorCode: "transport_error" };
  }
}

async function safeDeliverBuyer(
  transport: NotificationTransport,
  intent: typeof notificationIntents.$inferSelect,
): Promise<NotificationDeliveryResult> {
  try {
    return await transport.deliverBuyer({ intent });
  } catch {
    return { outcome: "unknown", errorCode: "transport_error" };
  }
}

async function finishEvent(
  tx: Executor,
  input: {
    event: NotificationEvent;
    result: NotificationDeliveryResult;
    now: Date;
  },
): Promise<void> {
  const { event, result, now } = input;
  const retry = result.outcome === "retry";
  const sent = result.outcome === "sent";
  const unknown = result.outcome === "unknown";
  const retryAfterAt = retry
    ? nextRetryAt({
        attempts: event.attempts,
        now,
        retryAfterAt: result.retryAfterAt,
      })
    : null;
  const [updated] = await tx
    .update(notificationEvents)
    .set({
      status: sent ? "sent" : unknown ? "unknown" : "failed",
      nextAttemptAt: retry ? retryAfterAt : null,
      leaseUntil: null,
      leaseOwner: null,
      lastErrorCode: result.outcome === "sent" ? null : result.errorCode,
      sentAt: sent ? now : null,
      terminalAt: sent || unknown || result.outcome === "terminal" ? now : null,
      updatedAt: now,
    })
    .where(
      and(
        eq(notificationEvents.storeId, event.storeId),
        eq(notificationEvents.id, event.id),
        eq(notificationEvents.status, "processing"),
        eq(notificationEvents.leaseToken, event.leaseToken),
      ),
    )
    .returning({ id: notificationEvents.id });
  if (!updated) return;
  await tx.insert(notificationDeliveryAttempts).values({
    storeId: event.storeId,
    eventId: event.id,
    attempt: event.attempts,
    outcome: result.outcome,
    errorCode: result.outcome === "sent" ? null : result.errorCode,
    providerMessageId: result.outcome === "sent" ? result.providerMessageId : null,
    retryAfterAt,
    startedAt: event.lastAttemptAt ?? now,
    finishedAt: now,
  });
}


export function dispatchNotificationEvents(
  db: Database,
  input: MerchantDispatchInput & { transport: NotificationTransport },
): Promise<NotificationDispatchSummary> {
  return dispatchMerchantEvents(db, input, null);
}

/** Called only after a committed order. Never claim adjacent or older events. */
export function dispatchExactOrderPlacedEvent(
  db: Database,
  input: ExactOrderScope & { transport: MerchantTransport; now: Date },
): Promise<NotificationDispatchSummary> {
  return dispatchMerchantEvents(db, { transport: input.transport, now: input.now, limit: 1, owner: "stage-order-alert" }, {
    storeId: assertUuid(input.storeId, "storeId"), orderId: assertUuid(input.orderId, "orderId"), eventId: assertUuid(input.eventId, "eventId"),
  });
}

async function dispatchMerchantEvents(db: Database, input: MerchantDispatchInput, scope: ExactOrderScope | null): Promise<NotificationDispatchSummary> {
  const summary = emptyDispatchSummary();
  const limit = input.limit ?? NOTIFICATION_BATCH_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Notification event limit must be between 1 and 100.");
  }
  const owner = input.owner ?? "notification-dispatcher";
  const leaseMs = input.leaseMs ?? NOTIFICATION_LEASE_MS;
  const claimed = await claimEvents(db, {
    now: input.now,
    limit,
    owner,
    leaseMs,
  }, scope);
  summary.eventsSuperseded = claimed.superseded;
  summary.eventsUnknown = claimed.unknown;
  summary.eventsExamined = claimed.claimed.length + claimed.unknown;

  for (const { event, target } of claimed.claimed) {
    const result = await safeDeliver(input.transport, event, target);
    await db.transaction((tx) => finishEvent(tx, { event, result, now: input.now }));
    if (result.outcome === "sent") summary.eventsSent += 1;
    else if (result.outcome === "retry") summary.eventsRetried += 1;
    else if (result.outcome === "unknown") summary.eventsUnknown += 1;
    else summary.eventsTerminal += 1;
  }
  return summary;
}

function applyIntentResult(
  summary: NotificationDispatchSummary,
  result: NotificationDeliveryResult,
): void {
  if (result.outcome === "sent") summary.intentsSent += 1;
  else if (result.outcome === "retry") summary.intentsRetried += 1;
  else if (result.outcome === "unknown") summary.intentsUnknown += 1;
  else summary.intentsTerminal += 1;
}

export async function dispatchBuyerIntentById(
  db: Database,
  input: {
    intentId: string;
    transport: NotificationTransport;
    now: Date;
    owner?: string;
  },
): Promise<"sent" | "retry" | "unknown" | "terminal" | "skipped"> {
  const intent = await claimBuyerIntent(db, {
    intentId: input.intentId,
    owner: input.owner ?? "channel-delivery",
    now: input.now,
  });
  if (!intent) return "skipped";
  const result = await safeDeliverBuyer(input.transport, intent);
  await completeBuyerIntent(db, { intent, result, now: input.now });
  return result.outcome;
}

export async function dispatchBuyerIntents(
  db: Database,
  input: {
    transport: NotificationTransport;
    now: Date;
    limit?: number;
    owner?: string;
    leaseMs?: number;
  },
): Promise<NotificationDispatchSummary> {
  const summary = emptyDispatchSummary();
  const limit = input.limit ?? NOTIFICATION_BATCH_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error("Notification intent limit must be between 1 and 100.");
  }
  const owner = input.owner ?? "notification-dispatcher";
  const leaseMs = input.leaseMs ?? NOTIFICATION_LEASE_MS;
  const rows = await db.transaction(async (tx) => {
    const candidates = await tx
      .select()
      .from(notificationIntents)
      .where(and(buyerIntentReady(input.now), historicalCodScope(ROOH_COD_STORE)
        ? sql`not exists (select 1 from public.staging_cod_permits p where p.store_id=${notificationIntents.storeId} and p.consumed_order_id=${notificationIntents.orderId})`
        : undefined))
      .orderBy(asc(notificationIntents.createdAt), asc(notificationIntents.id))
      .limit(limit)
      .for("update", { skipLocked: true });
    const claimed: typeof candidates = [];
    for (const intent of candidates) {
      if (intent.leaseUntil) {
        await completeBuyerIntent(tx, {
          intent,
          result: { outcome: "unknown", errorCode: "delivery_lease_expired" },
          now: input.now,
        });
        summary.intentsUnknown += 1;
        continue;
      }
      const [updated] = await tx
        .update(notificationIntents)
        .set({
          attempts: intent.attempts + 1,
          leaseToken: intent.leaseToken + 1,
          leaseUntil: new Date(input.now.getTime() + leaseMs),
          leaseOwner: owner,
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
      if (updated) claimed.push(updated);
    }
    return claimed;
  });

  summary.intentsExamined = rows.length + summary.intentsUnknown;
  for (const intent of rows) {
    const result = await safeDeliverBuyer(input.transport, intent);
    await completeBuyerIntent(db, { intent, result, now: input.now });
    applyIntentResult(summary, result);
  }
  return summary;
}

export async function dispatchAllNotifications(
  db: Database,
  input: {
    transport: NotificationTransport;
    now: Date;
    eventLimit?: number;
    intentLimit?: number;
    owner?: string;
  },
): Promise<NotificationDispatchSummary> {
  const events = await dispatchNotificationEvents(db, {
    transport: input.transport,
    now: input.now,
    limit: input.eventLimit,
    owner: input.owner,
  });
  const intents = await dispatchBuyerIntents(db, {
    transport: input.transport,
    now: input.now,
    limit: input.intentLimit,
    owner: input.owner,
  });
  return {
    ...events,
    intentsExamined: intents.intentsExamined,
    intentsSent: intents.intentsSent,
    intentsRetried: intents.intentsRetried,
    intentsUnknown: intents.intentsUnknown,
    intentsTerminal: intents.intentsTerminal,
  };
}
