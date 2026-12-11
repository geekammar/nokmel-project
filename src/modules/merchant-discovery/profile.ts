import "server-only";

import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { discoveryNotes, discoveryProfiles as profiles, stores } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { AppError, assertUuid, lockAdminSession, requirePlatformAdmin, type Principal } from "@/modules/identity";
import { findOperation, recordOperation } from "@/modules/operations";
import { isCheckViolation, isForeignKeyViolation, isUniqueViolation } from "@/shared/postgres-errors";
import { lockDiscoveryProfile, lockDiscoveryWrite, requireDiscoveryRevision } from "./authorization";
import type { ProfileMutationResult } from "./contracts";
import { allowFields, discoveryEnum, discoveryInt, discoveryObject, invalid, parseProfileFields } from "./validation";

const operation = "discovery.profile";
const commands = ["edit", "link", "unlink", "archive", "restore"] as const;
const pilotFields = ["pilotState", "pilotType", "pilotStartDate", "pilotEndDate", "pilotReviewDate"] as const;

type ProfileFields = ReturnType<typeof parseProfileFields>;
type ProfileInput =
  | { command: "create"; fields: ProfileFields & { displayName: string } }
  | { command: "edit"; profileId: string; expectedRevision: number; fields: ProfileFields }
  | { command: "link"; profileId: string; expectedRevision: number; storeId: string }
  | { command: "unlink" | "archive" | "restore"; profileId: string; expectedRevision: number };
type Admin = ReturnType<typeof requirePlatformAdmin>;

export function createDiscoveryProfile(db: Database, actor: Principal | null, payload: unknown) {
  const admin = requirePlatformAdmin(actor);
  const input = discoveryObject(payload);
  allowFields(input, ["operationKey", "fields"]);
  const fields = parseProfileFields(input.fields);
  if (!fields.displayName) invalid("displayName");
  return writeProfile(db, admin, input.operationKey, { command: "create", fields: { ...fields, displayName: fields.displayName } });
}

export function changeDiscoveryProfile(db: Database, actor: Principal | null, profileIdValue: unknown, payload: unknown) {
  const admin = requirePlatformAdmin(actor);
  const input = discoveryObject(payload);
  const command = discoveryEnum(input.command, "command", commands);
  const allowed = ["operationKey", "command", "expectedRevision"];
  if (command === "edit") allowed.push("fields");
  if (command === "link") allowed.push("storeId");
  allowFields(input, allowed);
  const profileId = assertUuid(profileIdValue, "profileId");
  const expectedRevision = discoveryInt(input.expectedRevision, "expectedRevision");
  const base = { profileId, expectedRevision };
  if (command === "edit") {
    const fields = parseProfileFields(input.fields);
    if (Object.values(fields).every((value) => value === undefined)) invalid("fields");
    return writeProfile(db, admin, input.operationKey, { ...base, command, fields });
  }
  if (command === "link") {
    return writeProfile(db, admin, input.operationKey, { ...base, command, storeId: assertUuid(input.storeId, "storeId") });
  }
  return writeProfile(db, admin, input.operationKey, { ...base, command });
}

async function writeProfile(
  db: Database, admin: Admin, key: unknown, input: ProfileInput,
): Promise<ProfileMutationResult> {
  const operationKey = assertUuid(key, "operationKey");
  const digest = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const fresh = input.command !== "create" && input.command !== "edit";
  return db.transaction(async (tx) => {
    const { now } = await lockDiscoveryWrite(tx, admin, operation, operationKey, fresh);
    const replay = await findOperation(tx, admin.userId, operation, operationKey);
    if (replay) {
      if (replay.digest !== digest || typeof replay.profileId !== "string"
        || typeof replay.revision !== "number" || typeof replay.changed !== "boolean") {
        throw new AppError("conflict", 409);
      }
      return { profileId: replay.profileId, revision: replay.revision, changed: replay.changed, replayed: true };
    }

    const result = input.command === "create"
      ? await insertProfile(tx, admin, input.fields, now)
      : await updateProfile(tx, admin, input, operationKey, fresh);
    await recordOperation(tx, admin.userId, operation, operationKey, { digest, ...result }, now);
    // The FK/unique check, evidence and audit inserts can all wait. Check the
    // database clock once more with the identity locks held before committing.
    await lockAdminSession(tx, admin, fresh);
    return { ...result, replayed: false };
  });
}

async function insertProfile(tx: Transaction, admin: Admin, fields: ProfileFields & { displayName: string }, now: Date) {
  try {
    const [row] = await tx.insert(profiles).values({
      ...fields, createdBy: admin.userId, updatedBy: admin.userId, createdAt: now, updatedAt: now,
    }).returning({ profileId: profiles.id, revision: profiles.revision });
    return { ...row, changed: true };
  } catch (error) {
    if (isCheckViolation(error)) invalid("fields");
    throw error;
  }
}

async function updateProfile(
  tx: Transaction, admin: Admin, input: Exclude<ProfileInput, { command: "create" }>,
  operationKey: string, fresh: boolean,
) {
  const { profileId, command, expectedRevision } = input;
  const locked = await lockDiscoveryProfile(tx, profileId);
  const { now } = await lockAdminSession(tx, admin, fresh);
  const current = requireDiscoveryRevision(locked, expectedRevision);
  const noChange = { profileId, revision: expectedRevision, changed: false };
  let update: Partial<typeof profiles.$inferInsert>;

  switch (command) {
    case "edit":
      if (current.archivedAt) throw new AppError("conflict", 409);
      update = input.fields;
      break;
    case "link": {
      if (current.archivedAt) throw new AppError("conflict", 409);
      if (current.storeId === input.storeId) return noChange;
      if (current.storeId) throw new AppError("conflict", 409);
      const [store] = await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, input.storeId));
      if (!store) throw new AppError("not_found", 404);
      update = { storeId: input.storeId };
      break;
    }
    case "unlink":
      if (!current.storeId) return noChange;
      update = { storeId: null };
      break;
    case "archive":
      if (current.archivedAt) return noChange;
      update = { archivedAt: now, archivedBy: admin.userId };
      break;
    case "restore":
      if (!current.archivedAt) return noChange;
      update = { archivedAt: null, archivedBy: null };
      break;
  }

  if (expectedRevision === 2_147_483_647) throw new AppError("conflict", 409);
  const revision = expectedRevision + 1;
  const audit = { actorUserId: admin.userId, targetId: profileId, operationId: operationKey,
    outcome: "succeeded", reason: "operator_request" } as const;
  // Validate unlink against the outgoing relationship while it is still locked.
  if (command === "unlink" && current.storeId) {
    await appendAdministrativeAudit(tx, { ...audit, action: "discovery.unlink", discoveryStoreId: current.storeId });
  }
  try {
    await tx.update(profiles).set({
      ...update, updatedAt: now, updatedBy: admin.userId, revision,
    }).where(eq(profiles.id, profileId));
  } catch (error) {
    if (command === "link" && isUniqueViolation(error)) throw new AppError("conflict", 409);
    if (command === "link" && isForeignKeyViolation(error)) throw new AppError("not_found", 404);
    if (command === "edit" && isCheckViolation(error)) invalid("fields");
    throw error;
  }

  if (command === "edit") {
    if (current.pilotState && pilotFields.some((field) => update[field] !== undefined && update[field] !== current[field])) {
      await tx.insert(discoveryNotes).values({
        profileId, storeId: current.storeId, kind: "pilot_history", body: "Previous pilot state",
        source: "manual_record", occurredAt: now.toISOString(), createdAt: now.toISOString(), createdBy: admin.userId,
        pilotState: current.pilotState, pilotType: current.pilotType, pilotStartDate: current.pilotStartDate,
        pilotEndDate: current.pilotEndDate, pilotReviewDate: current.pilotReviewDate,
      });
    }
  } else if (command === "link") {
    await appendAdministrativeAudit(tx, { ...audit, action: "discovery.link", discoveryStoreId: input.storeId });
  } else if (command !== "unlink") {
    await appendAdministrativeAudit(tx, { ...audit, action: `discovery.${command}` });
  }
  return { profileId, revision, changed: true };
}
