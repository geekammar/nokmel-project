import { and, eq } from "drizzle-orm";
import { invitationRecipientProofs, invitations } from "@/db/schema";
import type { Database } from "@/db/types";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { AppError, assertUuid, isMerchantWriter, lockAdminSession, lockFounder, requirePlatformAdmin, type Principal } from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { createRecipientProof } from "./invitation-recipient-proof";
import { assertPendingInvitation, invitationStatus, type InvitationStatus } from "./issue-invitation";
import { assertOperationKey, type MemberRole } from "./validation";

export async function prepareInvitationRecipient(
  db: Database,
  actor: Principal | null,
  input: { storeId: unknown; invitationId: unknown; operationKey: unknown },
): Promise<{
  invitation: { id: string; email: string; role: MemberRole; expiresAt: Date; status: InvitationStatus };
  token: null;
  verificationCode: string | null;
  replayed: boolean;
}> {
  const admin = requirePlatformAdmin(actor);
  const storeId = assertUuid(input.storeId, "storeId");
  const invitationId = assertUuid(input.invitationId, "invitationId");
  const operationKey = assertOperationKey(input.operationKey);
  const action = "invitation.prepare_recipient";

  return db.transaction(async (tx) => {
    await lockFounder(tx, admin.userId);
    await lockOperation(tx, admin.userId, action, operationKey);
    const existing = await findOperation(tx, admin.userId, action, operationKey);
    const [row] = await tx.select().from(invitations)
      .where(and(eq(invitations.storeId, storeId), eq(invitations.id, invitationId))).for("update");
    const { now } = await lockAdminSession(tx, admin, true);
    if (existing && (existing.invitationId !== invitationId || existing.storeId !== storeId || !row)) {
      throw new AppError("conflict", 409);
    }
    if (!row || row.email === "" || !isMerchantWriter(row.role)) throw new AppError("not_found", 404);
    const { id, email, role, expiresAt } = row;
    const invitation = { id, email, role, expiresAt, status: invitationStatus(row, now) };
    if (existing) return { invitation, token: null, verificationCode: null, replayed: true };

    assertPendingInvitation(row, now);
    const [proof] = await tx.select({ id: invitationRecipientProofs.invitationId }).from(invitationRecipientProofs)
      .where(eq(invitationRecipientProofs.invitationId, id));
    if (proof) throw new AppError("conflict", 409);

    // Historical invitations retain their original link and lifetime.
    const verificationCode = await createRecipientProof(tx, { id, email });
    await recordOperation(tx, admin.userId, action, operationKey, { invitationId, storeId }, now);
    await appendAdministrativeAudit(tx, {
      action, actorUserId: admin.userId, targetId: id, storeId, operationId: operationKey,
      outcome: "succeeded", reason: "routine",
    });
    return { invitation, token: null, verificationCode, replayed: false };
  });
}
