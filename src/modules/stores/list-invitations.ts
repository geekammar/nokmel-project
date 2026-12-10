import { desc, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { invitationRecipientProofs, invitations } from "@/db/schema";
import { assertUuid, requirePlatformAdmin, type Principal } from "../identity";
import { invitationStatus, type InvitationStatus } from "./issue-invitation";
import type { MemberRole } from "./validation";

export type InvitationListItem = {
  id: string;
  email: string;
  role: MemberRole;
  expiresAt: Date;
  createdAt: Date;
  status: InvitationStatus;
  hasRecipientCode: boolean;
};

export async function listInvitations(
  db: Database,
  actor: Principal | null,
  storeId: unknown,
  now = new Date(),
): Promise<InvitationListItem[]> {
  requirePlatformAdmin(actor);
  const id = assertUuid(storeId, "storeId");
  const rows = await db
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      expiresAt: invitations.expiresAt,
      createdAt: invitations.createdAt,
      acceptedAt: invitations.acceptedAt,
      revokedAt: invitations.revokedAt,
      proofId: invitationRecipientProofs.invitationId,
    })
    .from(invitations)
    .leftJoin(invitationRecipientProofs, eq(invitationRecipientProofs.invitationId, invitations.id))
    .where(eq(invitations.storeId, id))
    .orderBy(desc(invitations.createdAt))
    .limit(50);

  return rows
    .map((row) => ({
      id: row.id,
      email: row.email,
      role: row.role,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      status: invitationStatus(row, now),
      hasRecipientCode: row.proofId !== null,
    }));
}
