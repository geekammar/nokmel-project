import { randomUUID } from "node:crypto";
import { and, eq, gt, isNull, ne } from "drizzle-orm";
import { invitationRecipientProofs, invitations, memberships, stores } from "@/db/schema";
import type { Executor } from "@/db/types";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { AppError, assertUuid, generateOpaqueToken, hashToken, lockAdminSession, lockFounder, requirePlatformAdmin, type Principal } from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { canIssueDiscoveryLink, discoveryLinkMarker, isDiscoveryLinkInvitation } from "./discovery-invitation-mode";
import { assertPendingInvitation, invitationStatus } from "./issue-invitation";
import { assertInvitationTtlHours, assertOperationKey } from "./validation";

/** Founder-only. Explicitly replace a pending owner invite on the same blank
 * workspace, or issue its first link. No token/code is retained in receipts. */
export async function issueDiscoveryLinkInvitation(db: Executor, actor: Principal | null, input: {
  storeId: unknown; operationKey: unknown; ttlHours?: unknown; previousInvitationId?: unknown;
}) {
  const admin = requirePlatformAdmin(actor);
  const storeId = assertUuid(input.storeId, "storeId");
  const operationKey = assertOperationKey(input.operationKey);
  const ttlHours = assertInvitationTtlHours(input.ttlHours);
  const previousId = input.previousInvitationId === undefined ? null : assertUuid(input.previousInvitationId, "invitationId");
  const action = previousId ? "invitation.reissue" : "invitation.issue";
  return db.transaction(async tx => {
    await lockFounder(tx, admin.userId);
    await lockOperation(tx, admin.userId, action, operationKey);
    const existing = await findOperation(tx, admin.userId, action, operationKey);
    const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, storeId)).for("no key update");
    if (!store || !await canIssueDiscoveryLink(tx, storeId)) throw new AppError("not_found", 404);
    const { now } = await lockAdminSession(tx, admin, true);
    if (existing) {
      const [row] = typeof existing.invitationId === "string" ? await tx.select().from(invitations).where(eq(invitations.id, existing.invitationId)) : [];
      if (!row || row.storeId !== storeId || !await isDiscoveryLinkInvitation(tx, row) ||
          existing.ttlHours !== ttlHours || (existing.previousInvitationId ?? null) !== previousId) throw new AppError("conflict", 409);
      return { invitation: { id: row.id, email: row.email, role: row.role, expiresAt: row.expiresAt, status: invitationStatus(row, now) }, token: null, verificationCode: null, replayed: true as const };
    }
    const [member] = await tx.select({ id: memberships.id }).from(memberships).where(eq(memberships.storeId, storeId)).limit(1);
    if (member) throw new AppError("membership_exists", 409);
    const [previous] = previousId ? await tx.select().from(invitations).where(and(eq(invitations.id, previousId), eq(invitations.storeId, storeId))).for("update") : [];
    if (previousId && (!previous || previous.role !== "owner")) throw new AppError("not_found", 404);
    if (previous) assertPendingInvitation(previous, now);
    const [pending] = await tx.select({ id: invitations.id }).from(invitations).where(and(
      eq(invitations.storeId, storeId), eq(invitations.role, "owner"), isNull(invitations.acceptedAt),
      isNull(invitations.revokedAt), gt(invitations.expiresAt, now), previous ? ne(invitations.id, previous.id) : undefined,
    )).limit(1);
    if (pending) throw new AppError("invitation_pending", 409);
    if (previous) {
      await tx.update(invitations).set({ revokedAt: now, revokedBy: admin.userId }).where(eq(invitations.id, previous.id));
      await tx.delete(invitationRecipientProofs).where(eq(invitationRecipientProofs.invitationId, previous.id));
    }
    const id = randomUUID(), token = generateOpaqueToken(), expiresAt = new Date(now.getTime() + ttlHours * 3_600_000);
    await tx.insert(invitations).values({ id, storeId, email: "", role: "owner", tokenHash: hashToken(token), expiresAt, createdBy: admin.userId, createdAt: now });
    await recordOperation(tx, admin.userId, discoveryLinkMarker, id, { storeId, mode: "link-v1" }, now);
    await recordOperation(tx, admin.userId, action, operationKey, { invitationId: id, ttlHours, ...(previous ? { previousInvitationId: previous.id } : {}) }, now);
    const audit = { actorUserId: admin.userId, targetId: id, storeId, operationId: operationKey, outcome: "succeeded", reason: "routine" } as const;
    await appendAdministrativeAudit(tx, previous ? { ...audit, action: "invitation.reissue", previousInvitationId: previous.id } : { ...audit, action: "invitation.issue" });
    return { invitation: { id, email: "", role: "owner" as const, expiresAt, status: "pending" as const }, token, verificationCode: null, replayed: false as const };
  });
}
