import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { inventory, inventoryReservations } from "@/db/schema";
import { AppError } from "../identity";
import { lockStockForSkus } from "./lock-stock";
import { ON_HAND_MAX } from "./validation";

export type ReservationItem = {
  skuId: string;
  quantity: number;
};

export async function sumActiveReservations(
  executor: Executor,
  storeId: string,
  skuIds: string[],
): Promise<Map<string, number>> {
  const unique = [...new Set(skuIds)];
  if (unique.length === 0) return new Map();
  const rows = await executor
    .select({
      skuId: inventoryReservations.skuId,
      quantity: sql<number>`coalesce(sum(${inventoryReservations.quantity}), 0)::int`,
    })
    .from(inventoryReservations)
    .where(
      and(
        eq(inventoryReservations.storeId, storeId),
        inArray(inventoryReservations.skuId, unique),
        eq(inventoryReservations.status, "active"),
      ),
    )
    .groupBy(inventoryReservations.skuId);
  return new Map(rows.map((row) => [row.skuId, row.quantity]));
}

export async function reserveOrderStock(
  executor: Executor,
  input: {
    storeId: string;
    orderId: string;
    items: ReservationItem[];
    now: Date;
  },
): Promise<void> {
  if (input.items.length === 0) throw new Error("An order must reserve at least one unit.");
  await executor.insert(inventoryReservations).values(
    input.items.map((item) => ({
      storeId: input.storeId,
      orderId: input.orderId,
      skuId: item.skuId,
      quantity: item.quantity,
      status: "active" as const,
      createdAt: input.now,
    })),
  );
}

export async function listOrderReservations(
  executor: Executor,
  storeId: string,
  orderId: string,
) {
  return executor
    .select()
    .from(inventoryReservations)
    .where(
      and(
        eq(inventoryReservations.storeId, storeId),
        eq(inventoryReservations.orderId, orderId),
      ),
    );
}

async function lockOrderReservations(
  executor: Executor,
  storeId: string,
  orderId: string,
) {
  const rows = await executor
    .select()
    .from(inventoryReservations)
    .where(
      and(
        eq(inventoryReservations.storeId, storeId),
        eq(inventoryReservations.orderId, orderId),
      ),
    )
    .orderBy(asc(inventoryReservations.skuId))
    .for("update");
  if (rows.length === 0) throw new AppError("order_stock_conflict", 409);
  if (rows.some((row) => row.status !== "active")) {
    throw new AppError("order_stock_conflict", 409);
  }
  return rows;
}

export async function consumeOrderReservations(
  executor: Executor,
  input: { storeId: string; orderId: string; now: Date },
): Promise<void> {
  const reservations = await lockOrderReservations(
    executor,
    input.storeId,
    input.orderId,
  );
  const stockRows = await lockStockForSkus(
    executor,
    input.storeId,
    reservations.map((row) => row.skuId),
  );
  const stockBySku = new Map(stockRows.map((row) => [row.skuId, row.onHand]));

  for (const reservation of reservations) {
    const onHand = stockBySku.get(reservation.skuId);
    if (onHand === undefined || onHand < reservation.quantity) {
      throw new AppError("order_stock_conflict", 409);
    }
    const [updated] = await executor
      .update(inventory)
      .set({
        onHand: onHand - reservation.quantity,
        updatedAt: input.now,
      })
      .where(
        and(
          eq(inventory.storeId, input.storeId),
          eq(inventory.skuId, reservation.skuId),
          eq(inventory.onHand, onHand),
        ),
      )
      .returning({ skuId: inventory.skuId });
    if (!updated) throw new AppError("order_stock_conflict", 409);
    stockBySku.set(reservation.skuId, onHand - reservation.quantity);
  }

  const consumed = await executor
    .update(inventoryReservations)
    .set({ status: "consumed", terminalAt: input.now })
    .where(
      and(
        eq(inventoryReservations.storeId, input.storeId),
        eq(inventoryReservations.orderId, input.orderId),
        eq(inventoryReservations.status, "active"),
      ),
    )
    .returning({ id: inventoryReservations.id });
  if (consumed.length !== reservations.length) {
    throw new AppError("order_stock_conflict", 409);
  }
}

export async function releaseOrderReservations(
  executor: Executor,
  input: { storeId: string; orderId: string; now: Date },
): Promise<void> {
  const reservations = await lockOrderReservations(
    executor,
    input.storeId,
    input.orderId,
  );
  const released = await executor
    .update(inventoryReservations)
    .set({ status: "released", terminalAt: input.now })
    .where(
      and(
        eq(inventoryReservations.storeId, input.storeId),
        eq(inventoryReservations.orderId, input.orderId),
        eq(inventoryReservations.status, "active"),
      ),
    )
    .returning({ id: inventoryReservations.id });
  if (released.length !== reservations.length) {
    throw new AppError("order_stock_conflict", 409);
  }
}

export async function restockReturnedOrder(
  executor: Executor,
  input: {
    storeId: string;
    items: ReservationItem[];
    now: Date;
  },
): Promise<void> {
  const quantities = new Map<string, number>();
  for (const item of input.items) {
    quantities.set(item.skuId, (quantities.get(item.skuId) ?? 0) + item.quantity);
  }
  const skuIds = [...quantities.keys()].sort();
  if (skuIds.length === 0) throw new AppError("order_stock_conflict", 409);
  const stockRows = await lockStockForSkus(executor, input.storeId, skuIds);
  const stockBySku = new Map(stockRows.map((row) => [row.skuId, row.onHand]));

  for (const skuId of skuIds) {
    const quantity = quantities.get(skuId) ?? 0;
    const onHand = stockBySku.get(skuId);
    if (onHand === undefined || quantity <= 0 || onHand + quantity > ON_HAND_MAX) {
      throw new AppError("order_stock_conflict", 409);
    }
    const [updated] = await executor
      .update(inventory)
      .set({ onHand: onHand + quantity, updatedAt: input.now })
      .where(
        and(
          eq(inventory.storeId, input.storeId),
          eq(inventory.skuId, skuId),
          eq(inventory.onHand, onHand),
        ),
      )
      .returning({ skuId: inventory.skuId });
    if (!updated) throw new AppError("order_stock_conflict", 409);
    stockBySku.set(skuId, onHand + quantity);
  }
}
