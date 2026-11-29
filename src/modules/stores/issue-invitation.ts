import { eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { invitations, stores } from "@/db/schema";
import {
  AppError,
  assertUuid,
  generateOpaqueToken,
  hashToken,
  normalizeEmail,
  requirePlatformAdmin,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "./operation-key";
import {
  assertInvitationTtlHours,
  assertMemberRole,
  assertOperationKey,
  type MemberRole,
} from "./validation";

export type InvitationStatus = "pending" | "expired" | "used" | "revoked";

export type IssuedInvitation = {
  invitation: {
    id: string;
    email: string;
    role: MemberRole;
    expiresAt: Date;
    status: InvitationStatus;
  };
  token: string | null;
  replayed: boolean;
};

function statusOf(
  row: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date },
  now: Date,
): InvitationStatus {
  if (row.revokedAt) return "revoked";
  if (row.acceptedAt) return "used";
  if (row.expiresAt.getTime() <= now.getTime()) return "expired";
  return "pending";
}

export async function issueInvitation(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    email: unknown;
    role: unknown;
    ttlHours?: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<IssuedInvitation> {
  const admin = requirePlatformAdmin(actor);
  const storeId = assertUuid(input.storeId, "storeId");
  const email = normalizeEmail(input.email);
  const role = assertMemberRole(input.role);
  const ttlHours = assertInvitationTtlHours(input.ttlHours);
  const operationKey = assertOperationKey(input.operationKey);
  const now = input.now ?? new Date();
  const token = generateOpaqueToken();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(now.getTime() + ttlHours * 60 * 60 * 1000);

  return db.transaction(async (tx) => {
    await lockOperation(tx, admin.userId, "invitation.issue", operationKey);
    const existing = await findOperation(tx, admin.userId, "invitation.issue", operationKey);
    if (existing) {
      const invitationId = typeof existing.invitationId === "string" ? existing.invitationId : "";
      const [stored] = await tx
        .select({
          id: invitations.id,
          email: invitations.email,
          role: invitations.role,
          expiresAt: invitations.expiresAt,
          acceptedAt: invitations.acceptedAt,
          revokedAt: invitations.revokedAt,
        })
        .from(invitations)
        .where(eq(invitations.id, invitationId))
        .limit(1);
      if (!stored) throw new AppError("conflict", 409);
      return {
        invitation: {
          id: stored.id,
          email: stored.email,
          role: stored.role,
          expiresAt: stored.expiresAt,
          status: statusOf(stored, now),
        },
        token: null,
        replayed: true,
      };
    }

    const [store] = await tx
      .select({ id: stores.id })
      .from(stores)
      .where(eq(stores.id, storeId))
      .limit(1);
    if (!store) throw new AppError("not_found", 404);

    const [created] = await tx
      .insert(invitations)
      .values({
        storeId,
        email,
        role,
        tokenHash,
        expiresAt,
        createdBy: admin.userId,
        createdAt: now,
      })
      .returning({
        id: invitations.id,
        email: invitations.email,
        role: invitations.role,
        expiresAt: invitations.expiresAt,
      });

    await recordOperation(
      tx,
      admin.userId,
      "invitation.issue",
      operationKey,
      { invitationId: created.id },
      now,
    );

    return {
      invitation: { ...created, status: "pending" as const },
      token,
      replayed: false,
    };
  });
}
