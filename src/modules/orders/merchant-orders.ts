import { controlledOrderId, isControlledOrder } from "../controlled-cod";
import { and, asc, desc, eq, getTableColumns, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Executor } from "@/db/types";
import {
  manualPaymentEvidence,
  manualPaymentReviews,
  orderEvents,
  orderLines,
  orders,
  users,
  type Order,
  type OrderEvent,
  type OrderLine,
} from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  isMerchantWriter,
  type MerchantAccess,
  type Principal,
} from "../identity";
import {
  listOpenLatePaymentOrderIds,
  listOpenLatePaymentOrderIdsForStore,
  loadManualPaymentSummary,
  type ManualPaymentSummary,
} from "../payments";
import {
  ORDER_EVENT_PAGE_LIMIT,
  decodeMerchantOrderCursor,
  encodeMerchantOrderCursor,
  parseMerchantOrderLimit,
  parseNeedsAttentionLimit,
  assertOrderId,
} from "./validation";
import {
  availableOrderCommands,
  nextOrderAction,
  type OrderCommandName,
  type OrderNextAction,
} from "./state";

export type MerchantOrderListItem = Order & {
  controlledCod?: boolean;
  nextAction: OrderNextAction;
  needsAttention: boolean;
  paymentException: boolean;
};

export type OrderEventView = OrderEvent & { actorEmail: string };

export type MerchantOrderDetail = Order & {
  controlledCod?: boolean;
  lines: OrderLine[];
  events: OrderEventView[];
  nextAction: OrderNextAction;
  needsAttention: boolean;
  canOperate: boolean;
  availableCommands: OrderCommandName[];
  payment: ManualPaymentSummary;
  access: Pick<MerchantAccess, "role" | "storeStatus">;
};

export type MerchantOrderList = {
  items: MerchantOrderListItem[];
  nextCursor: string | null;
};

function withAction(order: Order, paymentException = false, marker: string | null = null): MerchantOrderListItem {
  const nextAction = nextOrderAction(order.fulfillmentStatus, {
    ...order,
    paymentException,
  }, order.fulfillmentMethod);
  return {
    ...order,
    nextAction,
    needsAttention: nextAction.needsAttention || paymentException,
    paymentException,
    ...(order.id === marker ? { controlledCod: true, nextAction: { ...nextAction, action: null } } : {}),
  };
}

/**
 * The canonical "needs attention" predicate (COD pending before collection,
 * wallet transfers under review or due a refund). Kept as one shared helper so
 * the list and the exact count read the same contract.
 */
function attentionOrderWhere() {
  return or(
    and(
      eq(orders.paymentMethod, "cod"),
      eq(orders.paymentStatus, "cod_pending"),
      inArray(orders.fulfillmentStatus, ["pending", "delivery_failed", "delivered"]),
    ),
    and(
      eq(orders.fulfillmentMethod, "pickup"),
      eq(orders.fulfillmentStatus, "ready_for_pickup"),
      eq(orders.paymentStatus, "wallet_verified"),
    ),
    and(
      eq(orders.paymentMethod, "manual_wallet"),
      inArray(orders.paymentStatus, ["wallet_under_review", "wallet_refund_due"]),
    ),
  );
}

function attentionIncludingLatePayments(db: Executor) {
  const latePayments = db.select({ id: manualPaymentEvidence.id })
    .from(manualPaymentEvidence)
    .leftJoin(manualPaymentReviews, and(
      eq(manualPaymentReviews.evidenceId, manualPaymentEvidence.id),
      eq(manualPaymentReviews.storeId, manualPaymentEvidence.storeId),
    ))
    .where(and(
      eq(manualPaymentEvidence.storeId, orders.storeId),
      eq(manualPaymentEvidence.orderId, orders.id),
      eq(manualPaymentEvidence.late, true),
      isNull(manualPaymentReviews.id),
    ));
  return or(attentionOrderWhere(), sql`exists (${latePayments})`);
}

/** Pending transfer review: wallet orders whose proof awaits a decision. */
function transferReviewOrderWhere() {
  return and(
    eq(orders.paymentMethod, "manual_wallet"),
    eq(orders.paymentStatus, "wallet_under_review"),
  );
}

export async function loadOrderDetail(
  executor: Executor,
  storeId: string,
  orderId: string,
): Promise<MerchantOrderDetail | null> {
  const [order] = await executor
    .select()
    .from(orders)
    .where(and(eq(orders.storeId, storeId), eq(orders.id, orderId)))
    .limit(1);
  if (!order) return null;
  const lines = await executor
    .select()
    .from(orderLines)
    .where(and(eq(orderLines.storeId, storeId), eq(orderLines.orderId, orderId)))
    .orderBy(asc(orderLines.skuId))
    .limit(100);
  const events = await executor
    .select({
      id: orderEvents.id,
      storeId: orderEvents.storeId,
      orderId: orderEvents.orderId,
      actorUserId: orderEvents.actorUserId,
      source: orderEvents.source,
      command: orderEvents.command,
      fromFulfillmentStatus: orderEvents.fromFulfillmentStatus,
      toFulfillmentStatus: orderEvents.toFulfillmentStatus,
      fromPaymentStatus: orderEvents.fromPaymentStatus,
      toPaymentStatus: orderEvents.toPaymentStatus,
      orderRevision: orderEvents.orderRevision,
      note: orderEvents.note,
      addressBefore: orderEvents.addressBefore,
      addressAfter: orderEvents.addressAfter,
      result: orderEvents.result,
      createdAt: orderEvents.createdAt,
      actorEmail: users.email,
    })
    .from(orderEvents)
    .innerJoin(users, eq(users.id, orderEvents.actorUserId))
    .where(and(eq(orderEvents.storeId, storeId), eq(orderEvents.orderId, orderId)))
    .orderBy(asc(orderEvents.createdAt), asc(orderEvents.id))
    .limit(ORDER_EVENT_PAGE_LIMIT);
  const controlledCod = await isControlledOrder(executor, storeId, order.id);
  const payment = await loadManualPaymentSummary(executor, order);
  const nextAction = nextOrderAction(order.fulfillmentStatus, {
    ...order,
    paymentException: payment.exceptionOpen,
  }, order.fulfillmentMethod);
  return {
    ...order,
    lines,
    events,
    nextAction: controlledCod ? { ...nextAction, action: null } : nextAction,
    needsAttention: nextAction.needsAttention,
    canOperate: true,
    controlledCod,
    availableCommands: availableOrderCommands(order.fulfillmentStatus, order, order.fulfillmentMethod)
      .filter((command) => !controlledCod || command === "cancel"),
    payment,
    access: { role: "member", storeStatus: "active" },
  };
}

export async function getMerchantOrder(
  db: Executor,
  actor: Principal | null,
  storeIdValue: unknown,
  orderIdValue: unknown,
): Promise<MerchantOrderDetail> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const orderId = assertOrderId(orderIdValue);
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const detail = await loadOrderDetail(db, storeId, orderId);
  if (!detail) throw new AppError("not_found", 404);
  return {
    ...detail,
    canOperate: access.storeStatus === "active" && isMerchantWriter(access.role),
    availableCommands: isMerchantWriter(access.role) ? detail.availableCommands : [],
    access: { role: access.role, storeStatus: access.storeStatus },
  };
}

async function readOrderPage(
  db: Executor,
  storeId: string,
  input: { limit?: unknown; cursor?: unknown },
  filter?: SQL,
) {
  const limit = parseMerchantOrderLimit(input.limit);
  const cursor = decodeMerchantOrderCursor(input.cursor);
  const rows = await db
    .select({
      order: getTableColumns(orders),
      preciseCreatedAt: sql<string>`to_char(${orders.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    })
    .from(orders)
    .where(and(
      eq(orders.storeId, storeId),
      filter,
      cursor
        ? sql`(${orders.createdAt}, ${orders.id}) < (${cursor.preciseCreatedAt ?? cursor.createdAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`
        : undefined,
    ))
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(({ order }) => order),
    nextCursor: rows.length > limit && last
      ? encodeMerchantOrderCursor({
          id: last.order.id,
          createdAt: last.order.createdAt,
          preciseCreatedAt: last.preciseCreatedAt,
        })
      : null,
  };
}

export async function listMerchantOrders(
  db: Executor,
  actor: Principal | null,
  storeIdValue: unknown,
  input: { limit?: unknown; cursor?: unknown; attentionOnly?: boolean } = {},
): Promise<MerchantOrderList> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const { items, nextCursor } = await readOrderPage(
    db, storeId, input, input.attentionOnly ? attentionIncludingLatePayments(db) : undefined,
  );
  const lateOrderIds = await listOpenLatePaymentOrderIds(
    db,
    storeId,
    items.map((order) => order.id),
  );
  const marker = await controlledOrderId(db, storeId);
  return {
    items: items.map((order) => withAction(order, lateOrderIds.has(order.id), marker)),
    nextCursor,
  };
}

export async function listOrdersNeedingAttention(
  db: Executor,
  actor: Principal | null,
  storeIdValue: unknown,
  input: { limit?: unknown } = {},
): Promise<MerchantOrderListItem[]> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const limit = parseNeedsAttentionLimit(input.limit);
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.storeId, storeId), attentionOrderWhere()))
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(limit);

  const lateOrderIds = await listOpenLatePaymentOrderIdsForStore(db, storeId, limit);
  const lateRows =
    lateOrderIds.length > 0
      ? await db
          .select()
          .from(orders)
          .where(and(eq(orders.storeId, storeId), inArray(orders.id, lateOrderIds)))
      : [];
  const merged = new Map<string, Order>();
  for (const order of [...rows, ...lateRows]) merged.set(order.id, order);
  const marker = await controlledOrderId(db, storeId);
  return [...merged.values()]
    .sort((left, right) => {
      const time = right.createdAt.getTime() - left.createdAt.getTime();
      return time !== 0 ? time : right.id.localeCompare(left.id);
    })
    .slice(0, limit)
    .map((order) => withAction(order, lateOrderIds.includes(order.id), marker));
}

/**
 * Exact store-scoped count of orders needing attention: the canonical
 * predicate plus open late-payment exceptions on orders outside it. Read-only
 * view-model query for the merchant home; payment queries are unchanged.
 */
export async function countOrdersNeedingAttention(
  db: Executor,
  actor: Principal | null,
  storeIdValue: unknown,
): Promise<number> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orders)
    .where(and(eq(orders.storeId, storeId), attentionIncludingLatePayments(db)));
  return Number(row?.count ?? 0);
}

/** Exact store-scoped count of wallet transfers awaiting merchant review. */
export async function countOrdersNeedingTransferReview(
  db: Executor,
  actor: Principal | null,
  storeIdValue: unknown,
): Promise<number> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orders)
    .where(and(eq(orders.storeId, storeId), transferReviewOrderWhere()));
  return Number(row?.count ?? 0);
}

/**
 * Cursor-paginated list of wallet transfers awaiting merchant review, in the
 * same order as the merchant orders list. A transfer under review cannot carry
 * a late exception (late evidence is recorded only after a payment decision),
 * so items are built with `paymentException: false`.
 */
export async function listOrdersNeedingTransferReview(
  db: Executor,
  actor: Principal | null,
  storeIdValue: unknown,
  input: { limit?: unknown; cursor?: unknown } = {},
): Promise<MerchantOrderList> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const { items, nextCursor } = await readOrderPage(db, storeId, input, transferReviewOrderWhere());
  return {
    items: items.map((order) => withAction(order)),
    nextCursor,
  };
}
