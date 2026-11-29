import { and, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db/types";
import { sessions, users } from "@/db/schema";
import { requirePlatformAdmin } from "./authorization";
import { AppError } from "./errors";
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
    const [target] = await tx
      .select({
        id: users.id,
        isPlatformAdmin: users.isPlatformAdmin,
        status: users.status,
      })
      .from(users)
      .where(eq(users.id, targetUserId))
      .for("update")
      .limit(1);

    if (!target) throw new AppError("not_found", 404);

    if (target.isPlatformAdmin && target.status === "active") {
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

    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.userId, targetUserId), isNull(sessions.revokedAt)));

    return { userId: targetUserId, status: "disabled" as const };
  });
}
