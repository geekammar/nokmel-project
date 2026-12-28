import { randomUUID } from "node:crypto";
import { and, eq, gt, isNull, ne } from "drizzle-orm";
import type { Executor } from "@/db/types";
import { invitationRecipientProofs, invitations, memberships, stores, users } from "@/db/schema";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import {
  AppError,
  assertUuid,
  generateOpaqueToken,
  hashToken,
  isMerchantWriter,
  lockAdminSession,
  lockFounder,
  normalizeEmail,
  requirePlatformAdmin,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import { createRecipientProof } from "./invitation-recipient-proof";
import { assertInvitationTtlHours, assertMemberRole, assertOperationKey, type MemberRole } from "./validation";

export type InvitationStatus = "pending" | "expired" | "used" | "revoked";

export type IssuedInvitation = {
  invitation: {
    id: string;
    email: string;
    role: MemberRole;
    expiresAt: Date;
    status: InvitationStatus;
  };
} & (
  | { token: string; verificationCode: string; replayed: false }
  | { token: null; verificationCode: null; replayed: true }
);

export function invitationStatus(
  row: Pick<typeof invitations.$inferSelect, "acceptedAt" | "revokedAt" | "expiresAt">,
  now: Date,
): InvitationStatus {
  if (row.revokedAt) return "revoked";
  if (row.acceptedAt) return "used";
  if (row.expiresAt <= now) return "expired";
  return "pending";
}

export function assertPendingInvitation(
  row: Parameters<typeof invitationStatus>[0],
  now: Date,
): void {
  const status = invitationStatus(row, now);
  if (status === "revoked") throw new AppError("invitation_revoked", 410);
  if (status === "used") throw new AppError("invitation_used", 409);
  if (status === "expired") throw new AppError("invitation_expired", 410);
}

type InvitationInput = { storeId: unknown; ttlHours?: unknown; operationKey: unknown };
type IssueIntent = { email: string; role: MemberRole };

export async function issueInvitation(
  db: Executor,
  actor: Principal | null,
  input: InvitationInput & { email: unknown; role: unknown },
): Promise<IssuedInvitation> {
  const admin = requirePlatformAdmin(actor);
  return writeInvitation(db, admin, input, {
    email: normalizeEmail(input.email),
    role: assertMemberRole(input.role),
  });
}

export async function reissueInvitation(
  db: Executor,
  actor: Principal | null,
  input: InvitationInput & { invitationId: unknown },
): Promise<IssuedInvitation> {
  const admin = requirePlatformAdmin(actor);
  return writeInvitation(db, admin, input, { previousInvitationId: assertUuid(input.invitationId, "invitationId") });
}

async function writeInvitation(
  db: Executor,
  admin: Principal,
  input: InvitationInput,
  intent: IssueIntent | { previousInvitationId: string },
): Promise<IssuedInvitation> {
  const storeId = assertUuid(input.storeId, "storeId");
  const ttlHours = assertInvitationTtlHours(input.ttlHours);
  const operationKey = assertOperationKey(input.operationKey);
  const action = "previousInvitationId" in intent ? "invitation.reissue" : "invitation.issue";

  return db.transaction(async (tx) => {
    await lockFounder(tx, admin.userId);
    await lockOperation(tx, admin.userId, action, operationKey);
    const existing = await findOperation(tx, admin.userId, action, operationKey);
    if (existing) {
      const { now } = await lockAdminSession(tx, admin, true);
      const [stored] = typeof existing.invitationId === "string"
        ? await tx.select().from(invitations).where(eq(invitations.id, existing.invitationId))
        : [];
      // Old records omit ttlHours; an omitted TTL then meant 72 hours.
      const usedDefault = input.ttlHours === undefined || input.ttlHours === null || input.ttlHours === "";
      const replayTtl = existing.ttlHours === undefined && usedDefault
        ? 72 : ttlHours;
      if (!stored || !isMerchantWriter(stored.role) || stored.storeId !== storeId
        || stored.expiresAt.getTime() - stored.createdAt.getTime() !== replayTtl * 3_600_000
        || ("previousInvitationId" in intent
          ? existing.previousInvitationId !== intent.previousInvitationId
          : stored.email !== intent.email || stored.role !== intent.role)) {
        throw new AppError("conflict", 409);
      }
      const { id, email, role, expiresAt } = stored;
      return {
        invitation: { id, email, role, expiresAt, status: invitationStatus(stored, now) },
        token: null, verificationCode: null, replayed: true,
      };
    }

    // Serialize issuance across founders. A store lock allows FK key-share
    // locks from acceptance, so acceptance and replacement can race on the invite.
    const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, storeId))
      .for("no key update");
    if (!store) throw new AppError("not_found", 404);

    const replacing = "previousInvitationId" in intent;
    const [previous] = replacing
      ? await tx.select().from(invitations).where(and(
        eq(invitations.id, intent.previousInvitationId), eq(invitations.storeId, storeId),
      )).for("update")
      : [];
    const { now } = await lockAdminSession(tx, admin, true);
    if (previous) assertPendingInvitation(previous, now);
    const recipient = replacing ? previous : intent;
    if (!recipient || recipient.email === "" || !isMerchantWriter(recipient.role)) throw new AppError("not_found", 404);
    const { email, role } = recipient;
    // Early feedback for the Founder. Acceptance repeats the check under the
    // recipient email lock; another pending invitation alone grants no access.
    const [otherActiveStore] = await tx.select({ id: memberships.id }).from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(users.email, email), eq(memberships.status, "active"), ne(memberships.storeId, storeId)))
      .limit(1);
    if (otherActiveStore) throw new AppError("starter_store_limit", 409);
    const [pending] = await tx.select({ id: invitations.id }).from(invitations).where(and(
      eq(invitations.storeId, storeId), eq(invitations.email, email),
      isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, now),
      previous ? ne(invitations.id, previous.id) : undefined,
    )).limit(1);
    if (pending) throw new AppError("invitation_pending", 409);

    if (previous) {
      await tx.update(invitations).set({ revokedAt: now, revokedBy: admin.userId })
        .where(eq(invitations.id, previous.id));
      await tx.delete(invitationRecipientProofs).where(eq(invitationRecipientProofs.invitationId, previous.id));
    }

    const id = randomUUID();
    const token = generateOpaqueToken();
    const expiresAt = new Date(now.getTime() + ttlHours * 3_600_000);
    await tx.insert(invitations).values({
      id, storeId, email, role, tokenHash: hashToken(token), expiresAt, createdBy: admin.userId, createdAt: now,
    });
    const verificationCode = await createRecipientProof(tx, { id, email });
    await recordOperation(tx, admin.userId, action, operationKey, {
      invitationId: id, ttlHours, ...(previous ? { previousInvitationId: previous.id } : {}),
    }, now);

    const audit = { actorUserId: admin.userId, targetId: id, storeId, operationId: operationKey,
      outcome: "succeeded", reason: "routine" } as const;
    await appendAdministrativeAudit(tx, previous
      ? { ...audit, action: "invitation.reissue", previousInvitationId: previous.id }
      : { ...audit, action: "invitation.issue" });
    return {
      invitation: { id, email, role, expiresAt, status: "pending" },
      token, verificationCode, replayed: false,
    };
  });
}
