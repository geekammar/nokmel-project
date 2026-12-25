import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { invitationRecipientProofs, invitations, managedBotEnrollments, memberships, stores, users } from "@/db/schema";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { isDiscoveryStagingService } from "@/shared/staging-discovery";
import {
  AppError,
  assertOpaqueToken,
  assertPassword,
  databaseTime,
  hashPassword,
  hashToken,
  isMerchantWriter,
  issueSession,
  lockEmailKey,
  verifyPassword,
  type IssuedSession,
} from "../identity";
import { checkRecipientProof } from "./invitation-recipient-proof";
import { assertPendingInvitation } from "./issue-invitation";
import type { MemberRole } from "./validation";

export type AcceptedInvitation = {
  session: IssuedSession;
  user: { id: string; email: string; isPlatformAdmin: boolean };
  store: { id: string; name: string };
  role: MemberRole;
  newAccount: boolean;
};

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  while (current && typeof current === "object") {
    if ("code" in current && (current as { code?: unknown }).code === "23505") return true;
    current = "cause" in current ? (current as { cause?: unknown }).cause : undefined;
  }
  return false;
}

export async function acceptInvitation(
  db: Database,
  input: { token: unknown; password: unknown; verificationCode: unknown },
): Promise<AcceptedInvitation> {
  const token = assertOpaqueToken(input.token, "token");
  const password = assertPassword(input.password);
  const tokenHash = hashToken(token);

  try {
    const result = await db.transaction(async (tx) => {
      const [recipient] = await tx.select({ email: invitations.email }).from(invitations)
        .where(eq(invitations.tokenHash, tokenHash));
      if (!recipient) throw new AppError("invitation_invalid", 404);
      // Serialize this normalized email against the operator account recovery
      // and bootstrap paths before any availability check or insert.
      await lockEmailKey(tx, recipient.email);
      // Match admin mutation order: account before invitation. In particular
      // an invite addressed to a founder cannot deadlock their revoke request.
      const [existingUser] = await tx.select().from(users).where(eq(users.email, recipient.email)).for("update");
      if (existingUser?.isPlatformAdmin) throw new AppError("forbidden", 403);

      const [invitation] = await tx
        .select({
          id: invitations.id,
          storeId: invitations.storeId,
          email: invitations.email,
          role: invitations.role,
          createdBy: invitations.createdBy,
          expiresAt: invitations.expiresAt,
          acceptedAt: invitations.acceptedAt,
          revokedAt: invitations.revokedAt,
        })
        .from(invitations)
        .where(eq(invitations.tokenHash, tokenHash))
        .for("update")
        .limit(1);

      if (!invitation || invitation.email !== recipient.email || !isMerchantWriter(invitation.role)) {
        throw new AppError("invitation_invalid", 404);
      }
      assertPendingInvitation(invitation, await databaseTime(tx));
      const proof = await checkRecipientProof(tx, invitation, input.verificationCode);
      if (!proof.valid) {
        await proof.recordFailure();
        return new AppError("invitation_proof_invalid", 403);
      }

      const [store] = await tx
        .select({ id: stores.id, name: stores.name })
        .from(stores)
        .where(eq(stores.id, invitation.storeId))
        .limit(1);
      if (!store) throw new AppError("invitation_invalid", 404);

      if (existingUser) {
        const valid = await verifyPassword(existingUser.passwordHash, password);
        if (!valid) {
          await proof.recordFailure();
          return new AppError("invalid_credentials", 401);
        }
        if (existingUser.status !== "active") throw new AppError("account_disabled", 403);
      }

      const passwordHash = existingUser?.passwordHash ?? await hashPassword(password);
      const writeStartedAt = await databaseTime(tx);
      assertPendingInvitation(invitation, writeStartedAt);
      let user: AcceptedInvitation["user"];
      if (existingUser) {
        const { id, email, isPlatformAdmin } = existingUser;
        user = { id, email, isPlatformAdmin };
      } else {
        const [created] = await tx
          .insert(users)
          .values({ email: invitation.email, passwordHash, createdAt: writeStartedAt, updatedAt: writeStartedAt })
          .returning({ id: users.id, email: users.email, isPlatformAdmin: users.isPlatformAdmin });
        user = created;
      }

      const [existingMembership] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.storeId, store.id), eq(memberships.userId, user.id)))
        .limit(1);
      if (existingMembership) throw new AppError("membership_exists", 409);

      await tx.insert(memberships).values({
        storeId: store.id,
        userId: user.id,
        role: invitation.role,
        status: "active",
        createdAt: writeStartedAt,
      });

      // A concurrent account insert can make the unique index wait even when
      // there was no user row to lock at the start of acceptance.
      const now = await databaseTime(tx);
      assertPendingInvitation(invitation, now);
      await tx
        .update(invitations)
        .set({ acceptedAt: now, acceptedBy: user.id })
        .where(eq(invitations.id, invitation.id));

      // A verified Founder owner invitation is the authorization for managed
      // bots on the isolated discovery Stage. This does not enable Telegram,
      // bind an actor, activate a store or restore a revoked enrollment.
      if (invitation.role === "owner" && isDiscoveryStagingService()) {
        await tx.insert(managedBotEnrollments).values({
          storeId: store.id, ownerId: user.id, status: "active",
          approvedBy: invitation.createdBy, approvedAt: now, reviewedAt: now,
        }).onConflictDoNothing({ target: managedBotEnrollments.storeId });
      }

      await tx.delete(invitationRecipientProofs).where(eq(invitationRecipientProofs.invitationId, invitation.id));
      const session = await issueSession(tx, user.id, now);
      await appendAdministrativeAudit(tx, {
        action: "invitation.verify_recipient", actorUserId: user.id, targetId: invitation.id,
        storeId: store.id, outcome: "succeeded", reason: "routine",
      });
      await appendAdministrativeAudit(tx, {
        action: "invitation.accept", actorUserId: user.id, targetId: invitation.id,
        storeId: store.id, outcome: "succeeded", reason: "routine",
      });

      return {
        session,
        user,
        store,
        role: invitation.role,
        newAccount: !existingUser,
      };
    });
    // Proof denials commit only the bounded attempt counter.
    if (result instanceof AppError) throw result;
    return result;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (isUniqueViolation(error)) throw new AppError("conflict", 409);
    throw error;
  }
}
