import { and, eq, inArray, sql } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { inventoryReservations } from "@/db/schema";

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
