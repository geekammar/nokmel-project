import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { categories, stores } from "@/db/schema";
import type { Database } from "@/db/types";
import { AppError, assertUuid, requireMerchantWorkspaceAccess, type Principal } from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { assertCategoryReplay, categoryCommandFingerprint } from "./category-authoring";

export async function moveCategory(db: Database, actor: Principal | null, input: {
  storeId: unknown; categoryId: unknown; neighborId: unknown; direction: unknown; operationKey: unknown;
}) {
  const storeId = assertUuid(input.storeId, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const id = assertUuid(input.categoryId, "categoryId");
  const neighbor = assertUuid(input.neighborId, "neighborId");
  if (id === neighbor || (input.direction !== "up" && input.direction !== "down"))
    throw new AppError("invalid_input", 400);
  const delta = input.direction === "up" ? -1 : 1;
  const key = assertUuid(input.operationKey, "operationKey");
  const operation = `catalog.category.move:${storeId}`;
  const fingerprint = categoryCommandFingerprint([id, neighbor, delta]);
  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, key);
    const prior = await findOperation(tx, actor!.userId, operation, key);
    if (prior) { assertCategoryReplay(prior, fingerprint, id); return { replayed: true }; }

    // Serialize moves in one store. A stale screen cannot shuffle a different neighbor.
    await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, storeId)).for("no key update");
    const rows = await tx.select({ id: categories.id, position: categories.displayPosition })
      .from(categories).where(eq(categories.storeId, storeId))
      .orderBy(asc(categories.displayPosition), asc(categories.createdAt), asc(categories.id))
      .limit(100); // Same bounds as the merchant's category list.
    const from = rows.findIndex(row => row.id === id);
    if (from === -1 || rows[from + delta]?.id !== neighbor) throw new AppError("stale_revision", 409);
    const to = from + delta;
    [rows[from], rows[to]] = [rows[to], rows[from]];
    // Assign only the touched prefix; unranked/new categories keep their original order after it.
    const changed = rows.slice(0, Math.max(from, to) + 1)
      .map((row, position) => ({ ...row, next: position }))
      .filter(row => row.position !== row.next);
    const positions = sql.join(changed.map(row => sql`when ${row.id}::uuid then ${row.next}::int`), sql` `);
    await tx.update(categories).set({ displayPosition: sql`case ${categories.id} ${positions} end` })
      .where(and(eq(categories.storeId, storeId), inArray(categories.id, changed.map(row => row.id))));
    await recordOperation(tx, actor!.userId, operation, key, { categoryId: id, fingerprint }, new Date());
    return { replayed: false };
  });
}
