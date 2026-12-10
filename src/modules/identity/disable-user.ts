import { and, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/types";
import { sessions, users } from "@/db/schema";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { lockAdminSession, requirePlatformAdmin } from "./authorization";
import { AppError } from "./errors";
import { lockIdentityUsers, lockMfaFactor, revokeFounderAccess } from "./mfa-state";
import type { Principal } from "./sessions";

export async function disableUserAccount(
  db: Database,
  actor: Principal | null,
  targetUserId: string,
  now = new Date(),
): Promise<{ userId: string; status: "disabled" }> {
  const admin = requirePlatformAdmin(actor);
  if (admin.userId === targetUserId) throw new AppError("cannot_disable_self", 409);

  return db.transaction(async (tx) => {
    const lockedUsers = await lockIdentityUsers(tx, admin.userId, targetUserId);
    const currentAdmin = lockedUsers.find(({ id }) => id === admin.userId);
    const target = lockedUsers.find(({ id }) => id === targetUserId);
    if (!currentAdmin?.isPlatformAdmin || currentAdmin.status !== "active") throw new AppError("forbidden", 403);
    if (target?.isPlatformAdmin) await lockMfaFactor(tx, targetUserId);
    await lockAdminSession(tx, admin, true);
    if (!target) throw new AppError("not_found", 404);
    if (target.status === "disabled") return { userId: targetUserId, status: "disabled" as const };

    if (target.isPlatformAdmin) {
      const [activeAdmins] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(users)
        .where(and(eq(users.isPlatformAdmin, true), eq(users.status, "active")));
      if (activeAdmins.count <= 1) throw new AppError("last_admin", 409);
    }

    await tx
      .update(users)
      .set({ status: "disabled", disabledAt: now, updatedAt: now })
      .where(eq(users.id, targetUserId));

    if (target.isPlatformAdmin) {
      await revokeFounderAccess(tx, targetUserId, now, true);
    } else {
      await tx.update(sessions).set({ revokedAt: now })
        .where(and(eq(sessions.userId, targetUserId), isNull(sessions.revokedAt)));
    }
    await appendAdministrativeAudit(tx, {
      action: target.isPlatformAdmin ? "founder.sessions.revoke" : "merchant.account.disable",
      actorUserId: admin.userId, targetId: targetUserId, outcome: "succeeded", reason: "operator_request",
    });

    return { userId: targetUserId, status: "disabled" as const };
  });
}
