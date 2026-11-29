import { and, eq } from "drizzle-orm";
import { AppError, assertUuid } from "../identity";
import type { Executor } from "@/db/types";
import { inventory } from "@/db/schema";
import { assertOnHand } from "./validation";

export type StockRow = {
  skuId: string;
  storeId: string;
  onHand: number;
};

export async function lockSkuStock(
  tx: Executor,
  storeId: string,
  skuId: string,
): Promise<StockRow> {
  const [row] = await tx
    .select({ skuId: inventory.skuId, storeId: inventory.storeId, onHand: inventory.onHand })
    .from(inventory)
    .where(and(eq(inventory.storeId, storeId), eq(inventory.skuId, skuId)))
    .for("update")
    .limit(1);
  if (!row) throw new AppError("conflict", 409);
  return row;
}

export async function lockStockForSkus(
  tx: Executor,
  storeId: string,
  skuIds: string[],
): Promise<StockRow[]> {
  const unique = [...new Set(skuIds.map((skuId) => assertUuid(skuId, "skuId")))].sort();
  const rows: StockRow[] = [];
  for (const skuId of unique) {
    rows.push(await lockSkuStock(tx, storeId, skuId));
  }
  return rows;
}

export async function setOnHand(
  tx: Executor,
  input: { storeId: string; skuId: string; onHand: number; now: Date },
): Promise<StockRow> {
  const onHand = assertOnHand(input.onHand);
  await lockSkuStock(tx, input.storeId, input.skuId);
  const [row] = await tx
    .update(inventory)
    .set({ onHand, updatedAt: input.now })
    .where(and(eq(inventory.storeId, input.storeId), eq(inventory.skuId, input.skuId)))
    .returning({ skuId: inventory.skuId, storeId: inventory.storeId, onHand: inventory.onHand });
  return row;
}
