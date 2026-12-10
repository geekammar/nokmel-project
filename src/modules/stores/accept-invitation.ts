import { and, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { invitations, memberships, stores, users } from "@/db/schema";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import {
  AppError,
  assertOpaqueToken,
  assertPassword,
  hashPassword,
  hashToken,
  issueSession,
  verifyPassword,
  type IssuedSession,
} from "../identity";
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
  input: { token: unknown; password: unknown; now?: Date },
): Promise<AcceptedInvitation> {
  const token = assertOpaqueToken(input.token, "token");
  const password = assertPassword(input.password);
  const now = input.now ?? new Date();
  const tokenHash = hashToken(token);

  try {
    return await db.transaction(async (tx) => {
      const [recipient] = await tx.select({ email: invitations.email }).from(invitations)
        .where(eq(invitations.tokenHash, tokenHash));
      if (!recipient) throw new AppError("invitation_invalid", 404);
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
          expiresAt: invitations.expiresAt,
          acceptedAt: invitations.acceptedAt,
          revokedAt: invitations.revokedAt,
        })
        .from(invitations)
        .where(eq(invitations.tokenHash, tokenHash))
        .for("update")
        .limit(1);

      if (!invitation || invitation.email !== recipient.email) throw new AppError("invitation_invalid", 404);
      if (invitation.revokedAt) throw new AppError("invitation_revoked", 410);
      if (invitation.acceptedAt) throw new AppError("invitation_used", 409);
      if (invitation.expiresAt.getTime() <= now.getTime()) {
        throw new AppError("invitation_expired", 410);
      }

      const [store] = await tx
        .select({ id: stores.id, name: stores.name })
        .from(stores)
        .where(eq(stores.id, invitation.storeId))
        .limit(1);
      if (!store) throw new AppError("invitation_invalid", 404);

      let user: { id: string; email: string; isPlatformAdmin: boolean };
      if (existingUser) {
        const valid = await verifyPassword(existingUser.passwordHash, password);
        if (!valid) throw new AppError("invalid_credentials", 401);
        if (existingUser.status !== "active") throw new AppError("account_disabled", 403);
        user = {
          id: existingUser.id,
          email: existingUser.email,
          isPlatformAdmin: existingUser.isPlatformAdmin,
        };
      } else {
        const passwordHash = await hashPassword(password);
        const [created] = await tx
          .insert(users)
          .values({ email: invitation.email, passwordHash, createdAt: now, updatedAt: now })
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
        createdAt: now,
      });

      await tx
        .update(invitations)
        .set({ acceptedAt: now, acceptedBy: user.id })
        .where(eq(invitations.id, invitation.id));

      const session = await issueSession(tx, user.id, now);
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
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (isUniqueViolation(error)) throw new AppError("conflict", 409);
    throw error;
  }
}
