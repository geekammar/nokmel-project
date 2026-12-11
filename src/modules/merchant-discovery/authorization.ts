import "server-only";

import { eq } from "drizzle-orm";
import { discoveryProfiles } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { AppError, lockAdminSession, lockFounder, type Principal } from "@/modules/identity";
import { lockOperation } from "@/modules/operations";

/** Follow identity's user -> operation -> factor -> session order. */
export async function lockDiscoveryWrite(
  tx: Transaction, admin: Principal, operation: string, operationKey: string, fresh: boolean,
) {
  await lockFounder(tx, admin.userId);
  await lockOperation(tx, admin.userId, operation, operationKey);
  return lockAdminSession(tx, admin, fresh);
}

/** Only after lockDiscoveryWrite; recheck lockAdminSession after any subsequent waits. */
export async function lockDiscoveryProfile(tx: Transaction, profileId: string) {
  const [profile] = await tx.select({
    id: discoveryProfiles.id,
    storeId: discoveryProfiles.storeId,
    revision: discoveryProfiles.revision,
    archivedAt: discoveryProfiles.archivedAt,
    pilotState: discoveryProfiles.pilotState,
    pilotType: discoveryProfiles.pilotType,
    pilotStartDate: discoveryProfiles.pilotStartDate,
    pilotEndDate: discoveryProfiles.pilotEndDate,
    pilotReviewDate: discoveryProfiles.pilotReviewDate,
  }).from(discoveryProfiles).where(eq(discoveryProfiles.id, profileId)).for("no key update");
  return profile;
}

export function requireDiscoveryRevision(
  profile: Awaited<ReturnType<typeof lockDiscoveryProfile>>, expectedRevision: number,
) {
  if (!profile) throw new AppError("not_found", 404);
  if (profile.revision !== expectedRevision) throw new AppError("stale_revision", 409);
  return profile;
}
