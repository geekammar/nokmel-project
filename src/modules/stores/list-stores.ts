import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { Database } from "@/db/types";
import { memberships, stores } from "@/db/schema";
import { AppError, requirePlatformAdmin, supportedMerchantRoles, type Principal, type SupportedMerchantRole } from "../identity";
import {
  decodeStoreCursor,
  encodeStoreCursor,
  parsePageLimit,
  type StoreCursor,
} from "./validation";

export type AdminStoreListItem = {
  id: string;
  name: string;
  status: "draft" | "active" | "suspended";
  orderIntakeEnabled: boolean;
  orderIntakeRevision: number;
  createdAt: Date;
};

export async function listStoresForAdmin(
  db: Database,
  actor: Principal | null,
  input: { limit?: unknown; cursor?: unknown } = {},
): Promise<{ items: AdminStoreListItem[]; nextCursor: string | null }> {
  requirePlatformAdmin(actor);
  const limit = parsePageLimit(input.limit);
  const cursor = decodeStoreCursor(input.cursor);

  const rows = await db
    .select({
      id: stores.id,
      name: stores.name,
      status: stores.status,
      orderIntakeEnabled: stores.orderIntakeEnabled,
      orderIntakeRevision: stores.orderIntakeRevision,
      createdAt: stores.createdAt,
    })
    .from(stores)
    .where(
      cursor
        ? or(
            lt(stores.createdAt, cursor.createdAt),
            and(eq(stores.createdAt, cursor.createdAt), lt(stores.id, cursor.id)),
          )
        : undefined,
    )
    .orderBy(desc(stores.createdAt), desc(stores.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items.at(-1);
  const nextCursor =
    hasMore && last
      ? encodeStoreCursor({ createdAt: last.createdAt, id: last.id } satisfies StoreCursor)
      : null;
  return { items, nextCursor };
}

export type MerchantStoreListItem = {
  id: string;
  name: string;
  nameAr: string;
  nameEn: string;
  status: "draft" | "active" | "suspended";
  role: SupportedMerchantRole;
};

export async function listStoresForMerchant(
  db: Database,
  actor: Principal | null,
): Promise<MerchantStoreListItem[]> {
  if (!actor) throw new AppError("forbidden", 403);
  return db
    .select({
      id: stores.id,
      name: stores.name,
      nameAr: stores.nameAr,
      nameEn: stores.nameEn,
      status: stores.status,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(stores, eq(stores.id, memberships.storeId))
    .where(and(
      eq(memberships.userId, actor.userId), eq(memberships.status, "active"),
      // Keep the viewer-capable reader safe while the prior enum is still live.
      inArray(sql<string>`${memberships.role}::text`, [...supportedMerchantRoles]),
    ))
    .orderBy(desc(stores.createdAt))
    .limit(50);
}
