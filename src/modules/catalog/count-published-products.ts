import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/db/types";
import { products } from "@/db/schema";
import {
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";

/**
 * Store-scoped, membership-checked count of published products. This is a
 * read-only view-model query for the merchant home; it does not expose any
 * buyer data and does not change any write path.
 */
export async function countPublishedProducts(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
): Promise<number> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(products)
    .where(and(eq(products.storeId, storeId), eq(products.status, "published")));
  return Number(row?.count ?? 0);
}
