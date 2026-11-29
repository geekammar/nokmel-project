import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { memberships, stores } from "@/db/schema";
import { AppError } from "./errors";
import type { Principal } from "./sessions";

export type MerchantAccess = {
  membershipId: string;
  role: "owner" | "member";
  storeId: string;
  storeStatus: "draft" | "active" | "suspended";
};

export function requirePlatformAdmin(principal: Principal | null): Principal {
  if (!principal || !principal.isPlatformAdmin) {
    throw new AppError("forbidden", 403);
  }
  return principal;
}

export async function requireMerchantAccess(
  db: Database,
  principal: Principal | null,
  storeId: string,
  mode: "read" | "write",
): Promise<MerchantAccess> {
  if (!principal) throw new AppError("forbidden", 403);

  const [row] = await db
    .select({
      membershipId: memberships.id,
      membershipStatus: memberships.status,
      role: memberships.role,
      storeId: stores.id,
      storeStatus: stores.status,
    })
    .from(memberships)
    .innerJoin(stores, eq(stores.id, memberships.storeId))
    .where(and(eq(memberships.userId, principal.userId), eq(memberships.storeId, storeId)))
    .limit(1);

  if (!row) throw new AppError("forbidden", 403);
  if (row.membershipStatus !== "active") throw new AppError("membership_revoked", 403);
  if (mode === "write" && row.storeStatus === "suspended") {
    throw new AppError("store_suspended", 403);
  }
  if (mode === "write" && row.storeStatus === "draft") {
    throw new AppError("store_inactive", 409);
  }

  return {
    membershipId: row.membershipId,
    role: row.role,
    storeId: row.storeId,
    storeStatus: row.storeStatus,
  };
}
