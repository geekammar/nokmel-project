import { and, asc, desc, eq, inArray, lt, or } from "drizzle-orm";
import type { Executor } from "@/db/types";
import {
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
  nextAction: OrderNextAction;
  needsAttention: boolean;
  paymentException: boolean;
};

export type OrderEventView = OrderEvent & { actorEmail: string };

export type MerchantOrderDetail = Order & {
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

function withAction(order: Order, paymentException = false): MerchantOrderListItem {
  const nextAction = nextOrderAction(order.fulfillmentStatus, {
    ...order,
    paymentException,
  });
  return {
    ...order,
    nextAction,
    needsAttention: nextAction.needsAttention || paymentException,
    paymentException,
  };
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
  const payment = await loadManualPaymentSummary(executor, order);
  const nextAction = nextOrderAction(order.fulfillmentStatus, {
    ...order,
    paymentException: payment.exceptionOpen,
  });
  return {
    ...order,
    lines,
    events,
    nextAction,
    needsAttention: nextAction.needsAttention,
    canOperate: true,
    availableCommands: availableOrderCommands(order.fulfillmentStatus, order),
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
    canOperate: access.storeStatus === "active",
    access: { role: access.role, storeStatus: access.storeStatus },
  };
}

export async function listMerchantOrders(
  db: Executor,
  actor: Principal | null,
  storeIdValue: unknown,
  input: { limit?: unknown; cursor?: unknown } = {},
): Promise<MerchantOrderList> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const limit = parseMerchantOrderLimit(input.limit);
  const cursor = decodeMerchantOrderCursor(input.cursor);
  const rows = await db
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.storeId, storeId),
        cursor
          ? or(
              lt(orders.createdAt, cursor.createdAt),
              and(eq(orders.createdAt, cursor.createdAt), lt(orders.id, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const lateOrderIds = await listOpenLatePaymentOrderIds(
    db,
    storeId,
    items.map((order) => order.id),
  );
  const last = items.at(-1);
  return {
    items: items.map((order) => withAction(order, lateOrderIds.has(order.id))),
    nextCursor:
      hasMore && last
        ? encodeMerchantOrderCursor({ createdAt: last.createdAt, id: last.id })
        : null,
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
    .where(
      and(
        eq(orders.storeId, storeId),
        or(
          and(
            eq(orders.paymentMethod, "cod"),
            eq(orders.paymentStatus, "cod_pending"),
            inArray(orders.fulfillmentStatus, ["pending", "delivery_failed", "delivered"]),
          ),
          and(
            eq(orders.paymentMethod, "manual_wallet"),
            inArray(orders.paymentStatus, ["wallet_under_review", "wallet_refund_due"]),
          ),
        ),
      ),
    )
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
  return [...merged.values()]
    .sort((left, right) => {
      const time = right.createdAt.getTime() - left.createdAt.getTime();
      return time !== 0 ? time : right.id.localeCompare(left.id);
    })
    .slice(0, limit)
    .map((order) => withAction(order, lateOrderIds.includes(order.id)));
}
