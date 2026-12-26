import "server-only";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { invitations, memberships, sessions, stores, users } from "@/db/schema";
import type { Database } from "@/db/types";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { assertStorefrontReady, storefrontIdentityConfigured } from "@/modules/founder-read-projections";
import { AppError, assertUuid, databaseTime, hasLockedActiveOwner, type Principal } from "@/modules/identity";
import { isDiscoveryOnboardingEnabled } from "@/shared/staging-discovery";

export async function canLaunchDiscoveryStore(db: Database, actor: Principal, storeId: string) {
  if (!isDiscoveryOnboardingEnabled() || actor.isPlatformAdmin) return false;
  const [row] = await db.select({ id: invitations.id }).from(invitations).innerJoin(memberships,and(
    eq(memberships.storeId,invitations.storeId),eq(memberships.userId,actor.userId),eq(memberships.role,"owner"),eq(memberships.status,"active")))
    .where(and(eq(invitations.storeId,storeId),eq(invitations.acceptedBy,actor.userId),eq(invitations.role,"owner"),
      isNotNull(invitations.acceptedAt),isNull(invitations.revokedAt))).limit(1);
  return Boolean(row);
}

/** The owner can launch only a ready draft admitted via a Founder owner invitation.
 * This is not a resume operation; a pause or suspension is never undone here. */
export async function launchDiscoveryStore(db: Database, actor: Principal, storeIdValue: unknown, operationKeyValue: unknown) {
  if (!isDiscoveryOnboardingEnabled() || actor.isPlatformAdmin) throw new AppError("forbidden", 403);
  const storeId = assertUuid(storeIdValue, "storeId");
  const operationKey = assertUuid(operationKeyValue, "operationKey");
  return db.transaction(async tx=>{
    const [user] = await tx.select({ status: users.status }).from(users).where(eq(users.id,actor.userId)).for("update");
    const [store] = await tx.select({ status: stores.status, intake: stores.orderIntakeEnabled,
      revision: stores.orderIntakeRevision, identity: storefrontIdentityConfigured }).from(stores)
      .where(eq(stores.id,storeId)).for("no key update");
    if (user?.status !== "active" || !store || !await hasLockedActiveOwner(tx,storeId,actor.userId)) throw new AppError("forbidden",403);
    const [session] = await tx.select().from(sessions).where(and(eq(sessions.id,actor.sessionId),eq(sessions.userId,actor.userId))).for("share");
    const now = await databaseTime(tx);
    if (!session || session.revokedAt || session.expiresAt <= now || session.csrfTokenHash !== actor.csrfTokenHash) throw new AppError("forbidden",403);
    const [admission] = await tx.select({ id: invitations.id }).from(invitations).where(and(
      eq(invitations.storeId,storeId),eq(invitations.acceptedBy,actor.userId),eq(invitations.role,"owner"),
      isNotNull(invitations.acceptedAt),isNull(invitations.revokedAt))).limit(1);
    if (!admission || !store.intake) throw new AppError("forbidden",403);
    if (store.status === "active") return { status:"active" as const, changed:false };
    if (store.status !== "draft") throw new AppError("store_suspended",409);
    await assertStorefrontReady(tx,storeId,store.identity,now);
    if (session.expiresAt <= await databaseTime(tx)) throw new AppError("forbidden",403);
    await tx.update(stores).set({ status:"active", orderIntakeRevision:store.revision+1, updatedAt:now }).where(eq(stores.id,storeId));
    await appendAdministrativeAudit(tx,{action:"store.activate",actorUserId:actor.userId,targetId:storeId,
      operationId:operationKey,outcome:"succeeded",reason:"routine"});
    return {status:"active" as const,changed:true};
  });
}
