import { type ProductNameSnapshot } from "@/shared/product-name-snapshot";
import { and, asc, desc, eq, lt, or, sql } from "drizzle-orm";
import type { Executor } from "@/db/types";
import {
  orderLines,
  orderNumberCounters,
  orders,
  type Order,
  type OrderLine,
} from "@/db/schema";
import { snapshotOrderDeliveryTx } from "../fulfillment";
import { assertBuyerActor } from "./actor";
import {
  assertOrderId,
  decodeOrderCursor,
  encodeOrderCursor,
  parseOrderLimit,
} from "./validation";

export type BuyerOrder = Order;
export type BuyerOrderLine = OrderLine;
export type BuyerOrderWithLines = Order & { lines: OrderLine[] };

export type OrderList = {
  items: BuyerOrder[];
  nextCursor: string | null;
};

export type NewOrderLine = ProductNameSnapshot & {
  skuId: string;
  productId: string;
  skuCode: string;
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
};

export async function nextOrderNumberTx(
  tx: Executor,
  storeId: string,
): Promise<string> {
  const [counter] = await tx
    .insert(orderNumberCounters)
    .values({ storeId, lastNumber: 1000 })
    .onConflictDoUpdate({
      target: orderNumberCounters.storeId,
      set: { lastNumber: sql`${orderNumberCounters.lastNumber} + 1` },
    })
    .returning({ lastNumber: orderNumberCounters.lastNumber });
  if (!counter) throw new Error("Order number counter was not allocated.");
  return `NK-${String(counter.lastNumber).padStart(6, "0")}`;
}

export async function insertOrderTx(
  tx: Executor,
  input: {
    storeId: string;
    buyerId: string;
    orderNumber: string;
    fulfillmentMethod: Order["fulfillmentMethod"];
    pickupInstructionsAr: string;
    pickupInstructionsEn: string;
    customerName: string | null;
    customerPhone: string | null;
    addressText: string | null;
    zoneId: string | null;
    zoneNameAr: string | null;
    zoneNameEn: string | null;
    otherAreaSelected: boolean;
    paymentMethod: "cod" | "manual_wallet";
    paymentStatus: Order["paymentStatus"];
    paymentRecipientName: string | null;
    paymentRecipientPhone: string | null;
    paymentInstructionsAr: string | null;
    paymentInstructionsEn: string | null;
    paymentExpiresAt: Date | null;
    shippingFeeMinor: number;
    subtotalMinor: number;
    totalMinor: number;
    quoteId: string;
    quoteVersion: number;
    checkoutKey: string;
    inventoryTracking: boolean;
    lines: NewOrderLine[];
    now: Date;
  },
): Promise<BuyerOrderWithLines> {
  const [order] = await tx
    .insert(orders)
    .values({
      storeId: input.storeId,
      buyerId: input.buyerId,
      orderNumber: input.orderNumber,
      paymentMethod: input.paymentMethod,
      paymentStatus: input.paymentStatus,
      fulfillmentStatus: "pending",
      fulfillmentMethod: input.fulfillmentMethod,
      pickupInstructionsAr: input.pickupInstructionsAr,
      pickupInstructionsEn: input.pickupInstructionsEn,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      addressText: input.addressText,
      zoneId: input.zoneId,
      zoneNameAr: input.zoneNameAr,
      zoneNameEn: input.zoneNameEn,
      otherAreaSelected: input.otherAreaSelected,
      paymentRecipientName: input.paymentRecipientName,
      paymentRecipientPhone: input.paymentRecipientPhone,
      paymentInstructionsAr: input.paymentInstructionsAr,
      paymentInstructionsEn: input.paymentInstructionsEn,
      paymentExpiresAt: input.paymentExpiresAt,
      shippingFeeMinor: input.shippingFeeMinor,
      subtotalMinor: input.subtotalMinor,
      totalMinor: input.totalMinor,
      currency: "EGP",
      quoteId: input.quoteId,
      quoteVersion: input.quoteVersion,
      checkoutKey: input.checkoutKey,
      inventoryTracking: input.inventoryTracking,
      revision: 0,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .returning();
  const lines = await tx
    .insert(orderLines)
    .values(
      input.lines.map((line) => ({
        storeId: input.storeId,
        orderId: order.id,
        skuId: line.skuId,
        productId: line.productId,
        skuCode: line.skuCode,
        name: line.name,
        nameLocale: line.nameLocale,
        nameAr: line.nameAr,
        nameEn: line.nameEn,
        unitPriceMinor: line.unitPriceMinor,
        quantity: line.quantity,
        lineTotalMinor: line.lineTotalMinor,
        createdAt: input.now,
      })),
    )
    .returning();
  await snapshotOrderDeliveryTx(tx, input.storeId, order.id);
  return { ...order, lines };
}

export async function loadOrderLines(
  executor: Executor,
  storeId: string,
  orderId: string,
): Promise<BuyerOrderLine[]> {
  return executor
    .select()
    .from(orderLines)
    .where(and(eq(orderLines.storeId, storeId), eq(orderLines.orderId, orderId)))
    .orderBy(asc(orderLines.skuId));
}

export async function getBuyerOrder(
  executor: Executor,
  actorInput: unknown,
  orderIdValue: unknown,
): Promise<BuyerOrderWithLines | null> {
  const actor = assertBuyerActor(actorInput);
  const orderId = assertOrderId(orderIdValue);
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
  if (!order) return null;
  return { ...order, lines: await loadOrderLines(executor, actor.storeId, order.id) };
}

export async function loadOrderByCheckoutKey(
  executor: Executor,
  actorInput: unknown,
  checkoutKeyValue: string,
): Promise<BuyerOrderWithLines | null> {
  const actor = assertBuyerActor(actorInput);
  const [order] = await executor
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.checkoutKey, checkoutKeyValue),
        eq(orders.storeId, actor.storeId),
        eq(orders.buyerId, actor.buyerId),
      ),
    )
    .limit(1);
  if (!order) return null;
  return { ...order, lines: await loadOrderLines(executor, actor.storeId, order.id) };
}

export async function listBuyerOrders(
  executor: Executor,
  actorInput: unknown,
  input: { limit?: unknown; cursor?: unknown } = {},
): Promise<OrderList> {
  const actor = assertBuyerActor(actorInput);
  const limit = parseOrderLimit(input.limit);
  const cursor = decodeOrderCursor(input.cursor);
  const rows = await executor
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.storeId, actor.storeId),
        eq(orders.buyerId, actor.buyerId),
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
  const last = items.at(-1);
  return {
    items,
    nextCursor:
      hasMore && last
        ? encodeOrderCursor({ createdAt: last.createdAt, id: last.id })
        : null,
  };
}
