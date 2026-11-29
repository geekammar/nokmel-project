import { and, asc, eq } from "drizzle-orm";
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

export type ShippingZone = {
  id: string;
  storeId: string;
  nameAr: string;
  nameEn: string;
  feeMinor: number;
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
      enabled: storeShippingZones.enabled,
      revision: storeShippingZones.revision,
    })
    .from(storeShippingZones)
    .where(eq(storeShippingZones.storeId, storeId))
    .orderBy(asc(storeShippingZones.createdAt), asc(storeShippingZones.id))
    .limit(50);
}

export async function listEnabledShippingZones(
  db: Database,
  storeId: string,
): Promise<ShippingZone[]> {
  return db
    .select({
      id: storeShippingZones.id,
      storeId: storeShippingZones.storeId,
      nameAr: storeShippingZones.nameAr,
      nameEn: storeShippingZones.nameEn,
      feeMinor: storeShippingZones.feeMinor,
      enabled: storeShippingZones.enabled,
      revision: storeShippingZones.revision,
    })
    .from(storeShippingZones)
    .where(and(eq(storeShippingZones.storeId, storeId), eq(storeShippingZones.enabled, true)))
    .orderBy(asc(storeShippingZones.createdAt), asc(storeShippingZones.id))
    .limit(50);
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
    operationKey: unknown;
    now?: Date;
  },
): Promise<ShippingZone & { replayed: boolean }> {
  const storeId = assertUuid(input.storeId, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const nameAr = assertShippingZoneName(input.nameAr, "nameAr");
  const nameEn = assertShippingZoneName(input.nameEn, "nameEn");
  const feeMinor = assertShippingFeeMinor(input.feeMinor);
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
          enabled: storeShippingZones.enabled,
          revision: storeShippingZones.revision,
        })
        .from(storeShippingZones)
        .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, access.storeId)))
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
          enabled: storeShippingZones.enabled,
          revision: storeShippingZones.revision,
        })
        .from(storeShippingZones)
        .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, access.storeId)))
        .limit(1);
      if (!row) throw new AppError("conflict", 409);
      return { ...row, replayed: true };
    }

    const [current] = await tx
      .select({ revision: storeShippingZones.revision })
      .from(storeShippingZones)
      .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, access.storeId)))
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
        enabled,
        revision: current.revision + 1,
        updatedAt: now,
      })
      .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, access.storeId)))
      .returning({
        id: storeShippingZones.id,
        storeId: storeShippingZones.storeId,
        nameAr: storeShippingZones.nameAr,
        nameEn: storeShippingZones.nameEn,
        feeMinor: storeShippingZones.feeMinor,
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
