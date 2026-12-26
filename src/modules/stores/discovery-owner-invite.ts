import { eq } from "drizzle-orm";
import { stores } from "@/db/schema";
import type { Database, Executor } from "@/db/types";
import { isDiscoveryOnboardingEnabled, isDiscoveryStagingService } from "@/shared/staging-discovery";
import { AppError, normalizeEmail, requirePlatformAdmin, type Principal } from "../identity";
import { findOperation, recordOperation } from "../operations";
import { createDraftStore } from "./create-draft-store";
import { issueInvitation } from "./issue-invitation";
import { assertOperationKey } from "./validation";

const marker = "discovery.owner.store";
export async function isDiscoveryOwnerDraft(db: Executor, storeId: string, creatorId: string) {
  if (!isDiscoveryStagingService()) return false;
  return (await findOperation(db, creatorId, marker, storeId))?.storeId === storeId;
}

/** Allocate a blank workspace and its owner invitation atomically. */
export async function inviteDiscoveryOwner(db: Database, actor: Principal | null, input: {
  email: unknown; operationKey: unknown;
}) {
  if (!isDiscoveryOnboardingEnabled()) throw new AppError("not_found", 404);
  const admin = requirePlatformAdmin(actor);
  const email = normalizeEmail(input.email);
  const operationKey = assertOperationKey(input.operationKey);
  return db.transaction(async tx => {
    const { store } = await createDraftStore(tx, admin, { name: "متجر جديد / New store", operationKey });
    const issued = await issueInvitation(tx, admin, { storeId: store.id, email, role: "owner", operationKey });
    if (!await isDiscoveryOwnerDraft(tx, store.id, admin.userId)) {
      if (issued.replayed) throw new AppError("conflict", 409);
      await recordOperation(tx, admin.userId, marker, store.id, { storeId: store.id });
    }
    const [current] = await tx.select({ id: stores.id, name: stores.name, status: stores.status })
      .from(stores).where(eq(stores.id, store.id));
    return { ...issued, store: current };
  });
}
