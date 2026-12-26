import "server-only";

import { isDiscoveryStagingService } from "@/shared/staging-discovery";
import { eq } from "drizzle-orm";
import { stores } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { assertStorefrontReady, founderRead, storefrontIdentityConfigured } from "@/modules/founder-read-projections";
import { AppError, assertUuid, lockAdminSession, lockFounder, requirePlatformAdmin, type Principal } from "@/modules/identity";
import { findOperation, lockOperation, recordOperation } from "@/modules/operations";
import { assertRevision } from "@/modules/stores";

const operation = "store.control";
const auditActions = {
  activate: "store.activate",
  pause: "store.orders.pause",
  resume: "store.orders.resume",
  suspend: "store.orders.pause",
  restore: "store.orders.resume",
} as const;

const controlFields = {
  storeId: stores.id,
  lifecycleStatus: stores.status,
  orderIntakeEnabled: stores.orderIntakeEnabled,
  orderIntakeRevision: stores.orderIntakeRevision,
};

type StoreControl = Pick<typeof stores.$inferSelect, "orderIntakeEnabled" | "orderIntakeRevision"> & {
  storeId: string;
  lifecycleStatus: (typeof stores.$inferSelect)["status"];
};

function storeControlView(store: StoreControl) {
  return {
    storeId: store.storeId,
    lifecycleStatus: store.lifecycleStatus,
    orderIntakeEnabled: store.orderIntakeEnabled,
    orderIntakeRevision: store.orderIntakeRevision,
    acceptingNewOrders: store.lifecycleStatus === "active" && store.orderIntakeEnabled,
  };
}

function controlQuery(tx: Transaction, storeId: string) {
  return tx.select({ ...controlFields, identityConfigured: storefrontIdentityConfigured })
    .from(stores).where(eq(stores.id, storeId)).limit(1);
}

export function getStoreControl(db: Database, sessionToken: string | undefined, storeIdValue: unknown) {
  return founderRead(db, sessionToken, async (tx) => {
    const storeId = assertUuid(storeIdValue, "storeId");
    const [store] = await controlQuery(tx, storeId);
    if (!store) throw new AppError("not_found", 404);
    return storeControlView(store);
  });
}

export async function changeStoreControl(
  db: Database,
  actor: Principal | null,
  input: { storeId: unknown; command: unknown; expectedRevision: unknown; operationKey: unknown },
) {
  const admin = requirePlatformAdmin(actor);
  const storeId = assertUuid(input.storeId, "storeId");
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const { command } = input;
  if (command !== "activate" && command !== "pause" && command !== "resume" && command !== "suspend" && command !== "restore") {
    throw new AppError("invalid_input", 400, { field: "command" });
  }
  if ((command === "suspend" || command === "restore") && !isDiscoveryStagingService()) throw new AppError("not_found", 404);
  if (typeof input.expectedRevision !== "number") {
    throw new AppError("invalid_input", 400, { field: "expectedRevision" });
  }
  const expectedRevision = assertRevision(input.expectedRevision);

  return db.transaction(async (tx) => {
    await lockFounder(tx, admin.userId);
    await lockOperation(tx, admin.userId, operation, operationKey);
    const existing = await findOperation(tx, admin.userId, operation, operationKey);
    if (existing) {
      await lockAdminSession(tx, admin, true);
      if (existing.storeId !== storeId || existing.command !== command || existing.expectedRevision !== expectedRevision) {
        throw new AppError("conflict", 409);
      }
      return { store: existing.store as ReturnType<typeof storeControlView>, changed: existing.changed === true, replayed: true };
    }

    // Conflicts with checkout's FOR SHARE, but not FK checks on the store ID.
    const [current] = await controlQuery(tx, storeId).for("no key update");
    const { now } = await lockAdminSession(tx, admin, true);
    if (!current) throw new AppError("not_found", 404);
    if (current.orderIntakeRevision !== expectedRevision) throw new AppError("stale_revision", 409);
    if (current.lifecycleStatus === "suspended" && command !== "restore") throw new AppError("store_suspended", 409);
    if (command === "restore" && current.lifecycleStatus !== "suspended") throw new AppError("store_inactive", 409);
    if ((command === "pause" || command === "resume") && current.lifecycleStatus !== "active") {
      throw new AppError("store_inactive", 409);
    }

    const lifecycleStatus = command === "suspend" ? "suspended" : command === "restore" ? "draft" : command === "activate" ? "active" : current.lifecycleStatus;
    const orderIntakeEnabled = command === "activate" ? current.orderIntakeEnabled : command === "resume" || command === "restore";
    const activating = command === "activate" && lifecycleStatus !== current.lifecycleStatus;
    if (activating) await assertStorefrontReady(tx, storeId, current.identityConfigured, now);
    const changed = lifecycleStatus !== current.lifecycleStatus || orderIntakeEnabled !== current.orderIntakeEnabled;
    let store = storeControlView(current);
    if (changed) {
      // Readiness checks can wait on concurrent setup changes. Refresh step-up
      // validation after those locks, before applying an actual activation.
      const checkedAt = activating ? (await lockAdminSession(tx, admin, true)).now : now;
      const [updated] = await tx.update(stores).set({
        status: lifecycleStatus,
        orderIntakeEnabled,
        orderIntakeRevision: expectedRevision + 1,
        updatedAt: checkedAt,
      }).where(eq(stores.id, storeId)).returning(controlFields);
      store = storeControlView(updated);
      await appendAdministrativeAudit(tx, {
        action: auditActions[command], actorUserId: admin.userId, targetId: storeId,
        operationId: operationKey, outcome: "succeeded", reason: "operator_request",
      });
    }
    await recordOperation(tx, admin.userId, operation, operationKey, {
      storeId, command, expectedRevision, store, changed,
    }, now);
    return { store, changed, replayed: false };
  });
}

export { launchDiscoveryStore, canLaunchDiscoveryStore } from "./discovery-launch";
