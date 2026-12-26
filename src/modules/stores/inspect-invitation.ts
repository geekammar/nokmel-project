import { eq, sql } from "drizzle-orm";
import type { Database } from "@/db/types";
import { invitations, stores, users } from "@/db/schema";
import { AppError, assertOpaqueToken, hashToken, isMerchantWriter } from "../identity";

import { isDiscoveryOwnerDraft } from "./discovery-owner-invite";
import type { InvitableMerchantRole } from "./validation";

export type InvitationInspection = {
  invitationId: string;
  storeId: string;
  storeName: string;
  email: string;
  role: InvitableMerchantRole;
  expiresAt: Date;
  accountExists: boolean;
  selfSetup?: boolean;
};

export async function inspectInvitation(
  db: Database,
  rawToken: unknown,
): Promise<InvitationInspection> {
  const token = assertOpaqueToken(rawToken, "token");
  const [row] = await db
    .select({
      id: invitations.id,
      storeId: invitations.storeId,
      storeName: stores.name,
      creatorId: stores.createdBy,
      email: invitations.email,
      role: invitations.role,
      expiresAt: invitations.expiresAt,
      expired: sql<boolean>`${invitations.expiresAt} <= clock_timestamp()`,
      acceptedAt: invitations.acceptedAt,
      revokedAt: invitations.revokedAt,
    })
    .from(invitations)
    .innerJoin(stores, eq(stores.id, invitations.storeId))
    .where(eq(invitations.tokenHash, hashToken(token)))
    .limit(1);

  if (!row || !isMerchantWriter(row.role)) throw new AppError("invitation_invalid", 404);
  if (row.revokedAt) throw new AppError("invitation_revoked", 410);
  if (row.acceptedAt) throw new AppError("invitation_used", 409);
  if (row.expired) throw new AppError("invitation_expired", 410);

  const [account] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, row.email))
    .limit(1);

  return {
    invitationId: row.id,
    storeId: row.storeId,
    storeName: row.storeName,
    email: row.email,
    role: row.role,
    expiresAt: row.expiresAt,
    accountExists: Boolean(account),
    ...(row.role === "owner" && await isDiscoveryOwnerDraft(db, row.storeId, row.creatorId) ? { selfSetup: true } : {}),
  };
}
