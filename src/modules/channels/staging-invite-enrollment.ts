import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { invitations, managedBotEnrollments } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { hasLockedActiveOwner } from "@/modules/identity";
import { isDiscoveryProductionEnabled, isDiscoveryStagingService } from "@/shared/staging-discovery";

/** Grandfather only a verified, accepted Founder owner invitation. The caller
 * must be the authenticated owner starting a link, in its store transaction.
 * Never restore or replace an existing enrollment; never touch Telegram here.
 */
export async function pendingStagingInviteEnrollment(
  tx: Transaction, storeId: string, ownerId: string,
) {
  if (!(isDiscoveryStagingService() || isDiscoveryProductionEnabled()) || !await hasLockedActiveOwner(tx, storeId, ownerId)) return null;
  const [existing] = await tx.select({ storeId: managedBotEnrollments.storeId })
    .from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, storeId)).limit(1);
  if (existing) return null;
  const [invite] = await tx.select({
    createdBy: invitations.createdBy, acceptedAt: invitations.acceptedAt,
  }).from(invitations).where(and(
    eq(invitations.storeId, storeId), eq(invitations.acceptedBy, ownerId),
    eq(invitations.role, "owner"), isNotNull(invitations.acceptedAt), isNull(invitations.revokedAt),
  )).orderBy(desc(invitations.acceptedAt), desc(invitations.id)).limit(1);
  return invite?.acceptedAt ? { createdBy: invite.createdBy, acceptedAt: invite.acceptedAt } : null;
}

export async function ensureStagingInviteEnrollment(
  tx: Transaction, storeId: string, ownerId: string, now: Date,
): Promise<void> {
  const invite = await pendingStagingInviteEnrollment(tx, storeId, ownerId);
  if (!invite) return;
  await tx.insert(managedBotEnrollments).values({
    storeId, ownerId, status: "active", approvedBy: invite.createdBy,
    approvedAt: invite.acceptedAt, reviewedAt: now,
  }).onConflictDoNothing({ target: managedBotEnrollments.storeId });
}
