import { and, asc, desc, eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { storeShippingZones } from "@/db/schema";
import {
  AppError,
  assertUuid,
  requireMerchantWorkspaceAccess,
  type Principal,
} from "../identity";
import { findOperation, lockOperation, recordOperation } from "../operations";
import {
  assertOptionalBoolean,
  assertRevision,
  assertShippingFeeMinor,
  assertShippingZoneName,
} from "./validation";

function parseDestinations(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 50) {
    throw new AppError("invalid_input", 400, { field: "destinations" });
  }
  return [...new Set(value.map((item) => assertShippingZoneName(item, "destinations")))];
}

export type ShippingZone = {
  id: string;
  storeId: string;
  nameAr: string;
  nameEn: string;
  feeMinor: number;
  destinations: string[];
  enabled: boolean;
  revision: number;
};

export async function listShippingZones(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
): Promise<ShippingZone[]> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  return db
    .select({
      id: storeShippingZones.id,
      storeId: storeShippingZones.storeId,
      nameAr: storeShippingZones.nameAr,
      nameEn: storeShippingZones.nameEn,
      feeMinor: storeShippingZones.feeMinor,
      destinations: storeShippingZones.destinations,
      enabled: storeShippingZones.enabled,
      revision: storeShippingZones.revision,
    })
    .from(storeShippingZones)
    .where(and(eq(storeShippingZones.storeId, storeId), eq(storeShippingZones.flatRate, false)))
    .orderBy(asc(storeShippingZones.createdAt), asc(storeShippingZones.id))
    .limit(50);
}

export async function listEnabledShippingZones(
  db: Database,
  storeId: string,
  options: { includeFlatRate?: boolean } = {},
): Promise<ShippingZone[]> {
  return db
    .select({
      id: storeShippingZones.id,
      storeId: storeShippingZones.storeId,
      nameAr: storeShippingZones.nameAr,
      nameEn: storeShippingZones.nameEn,
      feeMinor: storeShippingZones.feeMinor,
      destinations: storeShippingZones.destinations,
      enabled: storeShippingZones.enabled,
      revision: storeShippingZones.revision,
    })
    .from(storeShippingZones)
    .where(and(
      eq(storeShippingZones.storeId, storeId),
      eq(storeShippingZones.enabled, true),
      options.includeFlatRate ? undefined : eq(storeShippingZones.flatRate, false),
    ))
    .orderBy(desc(storeShippingZones.flatRate), asc(storeShippingZones.createdAt), asc(storeShippingZones.id))
    .limit(options.includeFlatRate ? 51 : 50);
}

export async function createShippingZone(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    nameAr: unknown;
    nameEn: unknown;
    feeMinor: unknown;
    enabled?: unknown;
    destinations?: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<ShippingZone & { replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const nameAr = assertShippingZoneName(input.nameAr, "nameAr");
  const nameEn = assertShippingZoneName(input.nameEn, "nameEn");
  const feeMinor = assertShippingFeeMinor(input.feeMinor);
  const destinations = input.destinations === undefined ? undefined : parseDestinations(input.destinations);
  const enabled = assertOptionalBoolean(input.enabled, "enabled", true);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `store.zone.create:${access.storeId}`;
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      const zoneId = typeof existing.zoneId === "string" ? existing.zoneId : "";
      const [row] = await tx
        .select({
          id: storeShippingZones.id,
          storeId: storeShippingZones.storeId,
          nameAr: storeShippingZones.nameAr,
          nameEn: storeShippingZones.nameEn,
          feeMinor: storeShippingZones.feeMinor,
          destinations: storeShippingZones.destinations,
          enabled: storeShippingZones.enabled,
          revision: storeShippingZones.revision,
        })
        .from(storeShippingZones)
        .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, access.storeId), eq(storeShippingZones.flatRate, false)))
        .limit(1);
      if (!row) throw new AppError("conflict", 409);
      return { ...row, replayed: true };
    }

    const [created] = await tx
      .insert(storeShippingZones)
      .values({
        storeId: access.storeId,
        nameAr,
        nameEn,
        feeMinor,
        destinations,
        enabled,
        revision: 0,
        createdAt: now,
        updatedAt: now,
      })
      .returning({
        id: storeShippingZones.id,
        storeId: storeShippingZones.storeId,
        nameAr: storeShippingZones.nameAr,
        nameEn: storeShippingZones.nameEn,
        feeMinor: storeShippingZones.feeMinor,
        destinations: storeShippingZones.destinations,
        enabled: storeShippingZones.enabled,
        revision: storeShippingZones.revision,
      });

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      { zoneId: created.id, storeId: access.storeId },
      now,
    );
    return { ...created, replayed: false };
  });
}

export async function updateShippingZone(
  db: Database,
  actor: Principal | null,
  input: {
    storeId: unknown;
    zoneId: unknown;
    nameAr: unknown;
    nameEn: unknown;
    feeMinor: unknown;
    enabled: unknown;
    destinations?: unknown;
    expectedRevision: unknown;
    operationKey: unknown;
    now?: Date;
  },
): Promise<ShippingZone & { replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const zoneId = assertUuid(input.zoneId, "zoneId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const nameAr = assertShippingZoneName(input.nameAr, "nameAr");
  const nameEn = assertShippingZoneName(input.nameEn, "nameEn");
  const feeMinor = assertShippingFeeMinor(input.feeMinor);
  const destinations = input.destinations === undefined ? undefined : parseDestinations(input.destinations);
  if (typeof input.enabled !== "boolean") {
    throw new AppError("invalid_input", 400, { field: "enabled" });
  }
  const enabled = input.enabled;
  const expectedRevision = assertRevision(input.expectedRevision);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `store.zone.update:${access.storeId}`;
  const now = input.now ?? new Date();

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      const [row] = await tx
        .select({
          id: storeShippingZones.id,
          storeId: storeShippingZones.storeId,
          nameAr: storeShippingZones.nameAr,
          nameEn: storeShippingZones.nameEn,
          feeMinor: storeShippingZones.feeMinor,
          destinations: storeShippingZones.destinations,
          enabled: storeShippingZones.enabled,
          revision: storeShippingZones.revision,
        })
        .from(storeShippingZones)
        .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, access.storeId), eq(storeShippingZones.flatRate, false)))
        .limit(1);
      if (!row) throw new AppError("conflict", 409);
      return { ...row, replayed: true };
    }

    const [current] = await tx
      .select({ revision: storeShippingZones.revision })
      .from(storeShippingZones)
      .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, access.storeId), eq(storeShippingZones.flatRate, false)))
      .for("update")
      .limit(1);
    if (!current) throw new AppError("not_found", 404);
    if (current.revision !== expectedRevision) throw new AppError("stale_revision", 409);

    const [updated] = await tx
      .update(storeShippingZones)
      .set({
        nameAr,
        nameEn,
        feeMinor,
        destinations,
        enabled,
        revision: current.revision + 1,
        updatedAt: now,
      })
      .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, access.storeId), eq(storeShippingZones.flatRate, false)))
      .returning({
        id: storeShippingZones.id,
        storeId: storeShippingZones.storeId,
        nameAr: storeShippingZones.nameAr,
        nameEn: storeShippingZones.nameEn,
        feeMinor: storeShippingZones.feeMinor,
        destinations: storeShippingZones.destinations,
        enabled: storeShippingZones.enabled,
        revision: storeShippingZones.revision,
      });

    await recordOperation(
      tx,
      actor!.userId,
      operation,
      operationKey,
      { zoneId: updated.id, storeId: access.storeId, revision: updated.revision },
      now,
    );
    return { ...updated, replayed: false };
  });
}
