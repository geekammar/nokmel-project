import { eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { invitations } from "@/db/schema";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { AppError, assertUuid, databaseTime, hasFreshMfa, lockAdminSession, lockFounder, requirePlatformAdmin, type Principal } from "../identity";

export async function revokeInvitation(
  db: Database,
  actor: Principal | null,
  invitationId: unknown,
  now = new Date(),
): Promise<{ invitationId: string; status: "revoked" }> {
  const admin = requirePlatformAdmin(actor);
  const id = assertUuid(invitationId, "invitationId");

  return db.transaction(async (tx) => {
    await lockFounder(tx, admin.userId);
    const { session } = await lockAdminSession(tx, admin, true);
    const [invitation] = await tx
      .select({
        id: invitations.id,
        storeId: invitations.storeId,
        acceptedAt: invitations.acceptedAt,
        revokedAt: invitations.revokedAt,
      })
      .from(invitations)
      .where(eq(invitations.id, id))
      .for("update")
      .limit(1);

    if (!hasFreshMfa(session.mfaVerifiedAt, await databaseTime(tx))) throw new AppError("mfa_step_up_required", 403);
    if (!invitation) throw new AppError("not_found", 404);
    if (invitation.acceptedAt) throw new AppError("invitation_used", 409);
    if (invitation.revokedAt) return { invitationId: id, status: "revoked" as const };

    await tx
      .update(invitations)
      .set({ revokedAt: now, revokedBy: admin.userId })
      .where(eq(invitations.id, id));

    await appendAdministrativeAudit(tx, {
      action: "invitation.revoke", actorUserId: admin.userId, targetId: id, storeId: invitation.storeId,
      outcome: "succeeded", reason: "routine",
    });
    return { invitationId: id, status: "revoked" as const };
  });
}
