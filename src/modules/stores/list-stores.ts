import { and, count, desc, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import type { Database } from "@/db/types";
import { invitations, memberships, stores } from "@/db/schema";
import { AppError, requirePlatformAdmin, type Principal } from "../identity";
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
  createdAt: Date;
  activeOwnerCount: number;
  pendingInvitationCount: number;
};

export async function listStoresForAdmin(
  db: Database,
  actor: Principal | null,
  input: { limit?: unknown; cursor?: unknown; now?: Date } = {},
): Promise<{ items: AdminStoreListItem[]; nextCursor: string | null }> {
  requirePlatformAdmin(actor);
  const limit = parsePageLimit(input.limit);
  const cursor = decodeStoreCursor(input.cursor);
  const now = input.now ?? new Date();

  const rows = await db
    .select({
      id: stores.id,
      name: stores.name,
      status: stores.status,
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
  const baseItems = hasMore ? rows.slice(0, limit) : rows;
  const last = baseItems.at(-1);
  const nextCursor =
    hasMore && last
      ? encodeStoreCursor({ createdAt: last.createdAt, id: last.id } satisfies StoreCursor)
      : null;
  if (baseItems.length === 0) return { items: [], nextCursor };

  const ids = baseItems.map((store) => store.id);
  const [ownerRows, invitationRows] = await Promise.all([
    db
      .select({ storeId: memberships.storeId, total: count() })
      .from(memberships)
      .where(
        and(
          inArray(memberships.storeId, ids),
          eq(memberships.status, "active"),
          eq(memberships.role, "owner"),
        ),
      )
      .groupBy(memberships.storeId),
    db
      .select({ storeId: invitations.storeId, total: count() })
      .from(invitations)
      .where(
        and(
          inArray(invitations.storeId, ids),
          isNull(invitations.acceptedAt),
          isNull(invitations.revokedAt),
          gt(invitations.expiresAt, now),
        ),
      )
      .groupBy(invitations.storeId),
  ]);
  const owners = new Map(ownerRows.map((row) => [row.storeId, Number(row.total)]));
  const pending = new Map(invitationRows.map((row) => [row.storeId, Number(row.total)]));

  const items = baseItems.map((store) => ({
    ...store,
    activeOwnerCount: owners.get(store.id) ?? 0,
    pendingInvitationCount: pending.get(store.id) ?? 0,
  }));

  return { items, nextCursor };
}

export type MerchantStoreListItem = {
  id: string;
  name: string;
  nameAr: string;
  nameEn: string;
  status: "draft" | "active" | "suspended";
  role: "owner" | "member";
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
    .where(and(eq(memberships.userId, actor.userId), eq(memberships.status, "active")))
    .orderBy(desc(stores.createdAt))
    .limit(50);
}
