import { and, eq, ne } from "drizzle-orm";
import type { Database } from "@/db/types";
import { invitationRecipientProofs, invitations, memberships, stores, users } from "@/db/schema";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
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
  normalizeEmail,
  verifyPassword,
  type IssuedSession,
} from "../identity";
import { checkRecipientProof } from "./invitation-recipient-proof";
import { isDiscoveryLinkInvitation, isDiscoveryOwnerDraft } from "./discovery-invitation-mode";
import { assertStoreName } from "./validation";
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
  input: { token: unknown; password: unknown; verificationCode?: unknown; storeName?: unknown; email?: unknown },
): Promise<AcceptedInvitation> {
  const token = assertOpaqueToken(input.token, "token");
  const password = assertPassword(input.password);
  const tokenHash = hashToken(token);

  try {
    const result = await db.transaction(async (tx) => {
      const [recipient] = await tx.select({ id: invitations.id, email: invitations.email, role: invitations.role, createdBy: invitations.createdBy, storeId: invitations.storeId, creatorId: stores.createdBy }).from(invitations)
        .innerJoin(stores, eq(stores.id, invitations.storeId)).where(eq(invitations.tokenHash, tokenHash));
      if (!recipient) throw new AppError("invitation_invalid", 404);
      const linkOnly = await isDiscoveryLinkInvitation(tx, recipient);
      if (recipient.email === "" && !linkOnly) throw new AppError("invitation_invalid", 404);
      const email = linkOnly ? normalizeEmail(input.email) : recipient.email;
      // Serialize this normalized email against the operator account recovery
      // and bootstrap paths before any availability check or insert.
      await lockEmailKey(tx, email);
      // Match admin mutation order: account before invitation. In particular
      // an invite addressed to a founder cannot deadlock their revoke request.
      const [existingUser] = await tx.select().from(users).where(eq(users.email, email)).for("update");
      if (existingUser?.isPlatformAdmin) throw new AppError("forbidden", 403);

      // For the self-setup workspace, take the store lock before the invitation
      // lock, matching Founder reissue/suspension order.
      if (await isDiscoveryOwnerDraft(tx, recipient.storeId, recipient.creatorId)) {
        await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, recipient.storeId)).for("no key update");
      }
      const [invitation] = await tx
        .select({
          id: invitations.id,
          storeId: invitations.storeId,
          email: invitations.email,
          createdBy: invitations.createdBy,
          role: invitations.role,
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
      if (linkOnly !== await isDiscoveryLinkInvitation(tx, invitation)) throw new AppError("invitation_invalid", 404);
      const proof = linkOnly ? null : await checkRecipientProof(tx, invitation, input.verificationCode);
      if (proof && !proof.valid) {
        await proof.recordFailure();
        return new AppError("invitation_proof_invalid", 403);
      }

      const [store] = await tx
        .select({ id: stores.id, name: stores.name, status: stores.status, createdBy: stores.createdBy,
          revision: stores.orderIntakeRevision, intake: stores.orderIntakeEnabled })
        .from(stores)
        .where(eq(stores.id, invitation.storeId))
        .limit(1);
      if (!store) throw new AppError("invitation_invalid", 404);
      const selfSetup = invitation.role === "owner" && await isDiscoveryOwnerDraft(tx, store.id, store.createdBy);
      if (linkOnly && !selfSetup) throw new AppError("invitation_invalid", 404);
      // A bearer link never grants access to an existing account, even if the
      // submitted email or password is correct. Legacy recipient proof remains unchanged.
      if (linkOnly && existingUser) throw new AppError("conflict", 409);
      let name = store.name;
      if (selfSetup) {
        if (store.status !== "draft") throw new AppError("store_inactive", 409);
        const [member] = await tx.select({ id: memberships.id }).from(memberships)
          .where(eq(memberships.storeId, store.id)).limit(1);
        if (member) throw new AppError("membership_exists", 409);
        name = assertStoreName(input.storeName);
      }

      if (existingUser) {
        const valid = await verifyPassword(existingUser.passwordHash, password);
        if (!valid) {
          await proof?.recordFailure();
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
          .values({ email, passwordHash, createdAt: writeStartedAt, updatedAt: writeStartedAt })
          .returning({ id: users.id, email: users.email, isPlatformAdmin: users.isPlatformAdmin });
        user = created;
      }

      const [existingMembership] = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(and(eq(memberships.storeId, store.id), eq(memberships.userId, user.id)))
        .limit(1);
      if (existingMembership) throw new AppError("membership_exists", 409);

      // The normalized email lock above serializes every invitation redemption for
      // this account, including two invitations to different stores. Existing
      // store data is not changed. An active membership in a suspended or draft
      // store also occupies the single Starter slot.
      const [otherActiveStore] = await tx.select({ id: memberships.id }).from(memberships)
        .where(and(eq(memberships.userId, user.id), eq(memberships.status, "active"), ne(memberships.storeId, store.id)))
        .limit(1);
      if (otherActiveStore) throw new AppError("starter_store_limit", 409);

      await tx.insert(memberships).values({
        storeId: store.id,
        userId: user.id,
        role: invitation.role,
        status: "active",
        createdAt: writeStartedAt,
      });

      if (selfSetup) {
        // Only the first redemption of an untouched Discovery workspace can
        // launch it. A founder control write always wins over onboarding.
        const launch = store.revision === 0 && store.intake;
        await tx.update(stores).set({
          name, nameAr: name, nameEn: name, updatedAt: writeStartedAt,
          ...(launch ? { status: "active" as const, orderIntakeRevision: 1 } : {}),
        }).where(eq(stores.id, store.id));
        if (launch) await appendAdministrativeAudit(tx, {
          action: "store.activate", actorUserId: user.id, targetId: store.id,
          operationId: invitation.id, outcome: "succeeded", reason: "routine",
        });
      }

      // A concurrent account insert can make the unique index wait even when
      // there was no user row to lock at the start of acceptance.
      const now = await databaseTime(tx);
      assertPendingInvitation(invitation, now);
      await tx
        .update(invitations)
        .set({ acceptedAt: now, acceptedBy: user.id })
        .where(eq(invitations.id, invitation.id));

      await tx.delete(invitationRecipientProofs).where(eq(invitationRecipientProofs.invitationId, invitation.id));
      const session = await issueSession(tx, user.id, now);
      if (!linkOnly) await appendAdministrativeAudit(tx, {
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
        store: { id: store.id, name },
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
