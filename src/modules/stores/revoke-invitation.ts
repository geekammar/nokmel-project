import { eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { invitationRecipientProofs, invitations } from "@/db/schema";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { AppError, assertUuid, lockAdminSession, lockFounder, requirePlatformAdmin, type Principal } from "../identity";
import { assertPendingInvitation } from "./issue-invitation";

export async function revokeInvitation(
  db: Database,
  actor: Principal | null,
  invitationId: unknown,
): Promise<{ invitationId: string; status: "revoked" }> {
  const admin = requirePlatformAdmin(actor);
  const id = assertUuid(invitationId, "invitationId");

  return db.transaction(async (tx) => {
    await lockFounder(tx, admin.userId);
    const [invitation] = await tx
      .select({
        id: invitations.id,
        storeId: invitations.storeId,
        acceptedAt: invitations.acceptedAt,
        revokedAt: invitations.revokedAt,
        expiresAt: invitations.expiresAt,
      })
      .from(invitations)
      .where(eq(invitations.id, id))
      .for("update")
      .limit(1);

    const { now } = await lockAdminSession(tx, admin, true);
    if (!invitation) throw new AppError("not_found", 404);
    if (invitation.acceptedAt) throw new AppError("invitation_used", 409);
    if (invitation.revokedAt) return { invitationId: id, status: "revoked" as const };
    assertPendingInvitation(invitation, now);

    await tx
      .update(invitations)
      .set({ revokedAt: now, revokedBy: admin.userId })
      .where(eq(invitations.id, id));
    await tx.delete(invitationRecipientProofs).where(eq(invitationRecipientProofs.invitationId, id));

    await appendAdministrativeAudit(tx, {
      action: "invitation.revoke", actorUserId: admin.userId, targetId: id, storeId: invitation.storeId,
      outcome: "succeeded", reason: "routine",
    });
    return { invitationId: id, status: "revoked" as const };
  });
}
