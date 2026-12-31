import { and, eq, sql } from "drizzle-orm";
import type { Executor, Transaction } from "@/db/types";
import { memberships, sessions, stores } from "@/db/schema";
import { AppError } from "./errors";
import { isMerchantWriter, isSupportedMerchantRole, type SupportedMerchantRole } from "./merchant-roles";
import { databaseTime, hasFreshMfa, lockMfaFactor, usableMfaFactor } from "./mfa-state";
import type { Principal } from "./sessions";

export type MerchantAccess = {
  membershipId: string;
  role: SupportedMerchantRole;
  storeId: string;
  storeStatus: "draft" | "active" | "suspended";
};

export function requirePlatformAdmin(principal: Principal | null): Principal & { mfaVerifiedAt: Date } {
  if (!principal?.isPlatformAdmin || !principal.mfaVerifiedAt) {
    throw new AppError("forbidden", 403);
  }
  return { ...principal, mfaVerifiedAt: principal.mfaVerifiedAt };
}

export function requireFreshPlatformAdmin(principal: Principal): void {
  if (!hasFreshMfa(principal.mfaVerifiedAt, new Date())) throw new AppError("mfa_step_up_required", 403);
}

/** The caller must hold (and have validated) the active founder's user lock. */
export async function lockAdminSession(tx: Transaction, principal: Principal, fresh: boolean) {
  const admin = requirePlatformAdmin(principal);
  const factor = await lockMfaFactor(tx, admin.userId);
  const [session] = await tx.select().from(sessions)
    .where(and(eq(sessions.id, admin.sessionId), eq(sessions.userId, admin.userId))).for("update");
  const now = await databaseTime(tx);
  if (!factor || !usableMfaFactor(factor) || !session?.mfaVerifiedAt
    || session.csrfTokenHash !== admin.csrfTokenHash || session.revokedAt || session.expiresAt <= now
    || session.mfaGeneration !== factor.generation) {
    throw new AppError("forbidden", 403);
  }
  if (fresh && !hasFreshMfa(session.mfaVerifiedAt, now)) throw new AppError("mfa_step_up_required", 403);
  return { factor, session, now };
}

// Only the private function takes the privileged membership row lock. Store
// and user rows are still locked by the caller under its ordinary privileges.
function lockedMembership(storeId: string, userId: string) {
  return sql`nokmel_private.lock_membership(${storeId}::uuid, ${userId}::uuid)`;
}

type AccessRow = {
  membershipId: string;
  membershipStatus: typeof memberships.$inferSelect.status;
  role: typeof memberships.$inferSelect.role;
  storeId: string;
  storeStatus: MerchantAccess["storeStatus"];
};

export async function hasLockedActiveOwner(db: Executor, storeId: string, userId: string) {
  const rows = await db.execute(sql`
    select m.id from ${lockedMembership(storeId, userId)} as m
    join public.stores as s on s.id = m.store_id
    join public.users as u on u.id = m.user_id
    where m.role = 'owner' and m.status = 'active' and s.status <> 'suspended' and u.status = 'active'
    for share of s, u`);
  return rows.length > 0;
}

async function loadMerchantAccess(
  db: Executor,
  principal: Pick<Principal, "userId"> | null,
  storeId: string,
  mode: "read" | "write",
  lock = false,
): Promise<MerchantAccess> {
  if (!principal) throw new AppError("forbidden", 403);

  const query = db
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
  const [row] = lock ? await db.execute<AccessRow>(sql`
    select m.id as "membershipId", m.status as "membershipStatus", m.role,
           s.id as "storeId", s.status as "storeStatus"
    from ${lockedMembership(storeId, principal.userId)} as m
    join public.stores as s on s.id = m.store_id for share of s`) : await query;

  if (!row) throw new AppError("forbidden", 403);
  if (row.membershipStatus !== "active") throw new AppError("membership_revoked", 403);
  if (!isSupportedMerchantRole(row.role) || (mode === "write" && !isMerchantWriter(row.role))) {
    throw new AppError("forbidden", 403);
  }

  return {
    membershipId: row.membershipId,
    role: row.role,
    storeId: row.storeId,
    storeStatus: row.storeStatus,
  };
}

export async function requireMerchantAccess(
  db: Executor,
  principal: Pick<Principal, "userId"> | null,
  storeId: string,
  mode: "read" | "write",
  options?: { lock: true },
): Promise<MerchantAccess> {
  const access = await loadMerchantAccess(db, principal, storeId, mode, options?.lock);
  if (mode === "write" && access.storeStatus === "suspended") {
    throw new AppError("store_suspended", 403);
  }
  if (mode === "write" && access.storeStatus === "draft") {
    throw new AppError("store_inactive", 409);
  }
  return access;
}

export async function requireMerchantWorkspaceAccess(
  db: Executor,
  principal: Principal | null,
  storeId: string,
  mode: "read" | "write",
  options?: { lock: true },
): Promise<MerchantAccess> {
  const access = await loadMerchantAccess(db, principal, storeId, mode, options?.lock);
  if (mode === "write" && access.storeStatus === "suspended") {
    throw new AppError("store_suspended", 403);
  }
  return access;
}
