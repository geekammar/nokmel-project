import { eq } from "drizzle-orm";
import { stores, type invitations } from "@/db/schema";
import type { Executor } from "@/db/types";
import { isDiscoveryOnboardingEnabled, isDiscoveryService } from "@/shared/staging-discovery";
import { findOperation } from "../operations";

export const discoveryOwnerMarker = "discovery.owner.store";
export const discoveryLinkMarker = "discovery.owner.invitation.link";

/** Empty email is reserved for link-only Discovery owner invites. The durable
 * operation marker is mandatory: missing proof alone never authorizes a link. */
export async function isDiscoveryOwnerDraft(db: Executor, storeId: string, creatorId: string) {
  return isDiscoveryService() &&
    (await findOperation(db, creatorId, discoveryOwnerMarker, storeId))?.storeId === storeId;
}
export async function isDiscoveryLinkInvitation(db: Executor, row: Pick<typeof invitations.$inferSelect, "id" | "email" | "role" | "storeId" | "createdBy">) {
  if (row.email !== "" || row.role !== "owner") return false;
  const marker = await findOperation(db, row.createdBy, discoveryLinkMarker, row.id);
  return marker?.storeId === row.storeId && marker?.mode === "link-v1";
}
export async function canIssueDiscoveryLink(db: Executor, storeId: string) {
  if (!isDiscoveryOnboardingEnabled()) return false;
  const [store] = await db.select({ createdBy: stores.createdBy, status: stores.status }).from(stores).where(eq(stores.id, storeId));
  return !!store && store.status === "draft" && await isDiscoveryOwnerDraft(db, storeId, store.createdBy);
}
