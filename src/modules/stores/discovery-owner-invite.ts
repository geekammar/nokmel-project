import { eq } from "drizzle-orm";
import { stores } from "@/db/schema";
import type { Database } from "@/db/types";
import { isDiscoveryOnboardingEnabled } from "@/shared/staging-discovery";
import { AppError, normalizeEmail, requirePlatformAdmin, type Principal } from "../identity";
import { recordOperation } from "../operations";
import { discoveryOwnerMarker, isDiscoveryOwnerDraft } from "./discovery-invitation-mode";
import { issueDiscoveryLinkInvitation } from "./discovery-link-invitation";
import { createDraftStore } from "./create-draft-store";
import { issueInvitation } from "./issue-invitation";
import { assertOperationKey } from "./validation";

export { isDiscoveryOwnerDraft } from "./discovery-invitation-mode";

/** Allocate a blank workspace and its owner invitation atomically. */
export async function inviteDiscoveryOwner(db: Database, actor: Principal | null, input: {
  email?: unknown; operationKey: unknown;
}) {
  if (!isDiscoveryOnboardingEnabled()) throw new AppError("not_found", 404);
  const admin = requirePlatformAdmin(actor);
  const email = input.email === undefined ? undefined : normalizeEmail(input.email);
  const operationKey = assertOperationKey(input.operationKey);
  return db.transaction(async tx => {
    const { store, replayed } = await createDraftStore(tx, admin, { name: "متجر جديد / New store", operationKey });
    if (!await isDiscoveryOwnerDraft(tx, store.id, admin.userId)) {
      if (replayed) throw new AppError("conflict", 409);
      await recordOperation(tx, admin.userId, discoveryOwnerMarker, store.id, { storeId: store.id });
    }
    const issued = email === undefined
      ? await issueDiscoveryLinkInvitation(tx, admin, { storeId: store.id, operationKey })
      : await issueInvitation(tx, admin, { storeId: store.id, email, role: "owner", operationKey });
    const [current] = await tx.select({ id: stores.id, name: stores.name, status: stores.status })
      .from(stores).where(eq(stores.id, store.id));
    return { ...issued, store: current };
  });
}
