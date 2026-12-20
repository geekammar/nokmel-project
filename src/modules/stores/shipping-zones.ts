import { createHash } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { storeShippingZones } from "@/db/schema";
import { canonicalShippingZoneCreateValues, type ShippingZoneCreateReceipt, type ShippingZoneCreateValues } from "@/shared/shipping-zone-create";
import { normalizeDestination, uniqueShippingDestinations } from "@/shared/shipping-destination";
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

const ZONE_DESTINATIONS_MAX = 50;

export type ShippingZoneDestination = string;

/**
 * Normalizes and deduplicates destinations within a single group. The first
 * occurrence keeps its original spelling; later duplicates that normalize to
 * the same key are dropped so the group never self-conflicts.
 */
export function normalizeZoneDestinations(values: readonly unknown[]): ShippingZoneDestination[] {
  return uniqueShippingDestinations(values.map(item => assertShippingZoneName(item, "destinations")));
}

function parseDestinations(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > ZONE_DESTINATIONS_MAX) {
    throw new AppError("invalid_input", 400, { field: "destinations" });
  }
  return normalizeZoneDestinations(value);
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

export type ShippingZoneConflict = {
  zoneId: string;
  zoneNameAr: string;
  zoneNameEn: string;
  destination: string;
  otherZoneId: string;
  otherZoneNameAr: string;
  otherZoneNameEn: string;
};

/**
 * Serializes all shipping-zone mutations for one store so that competing
 * concurrent writes cannot bypass the destination-conflict invariant.
 */
async function lockStoreZones(tx: Executor, storeId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"store.shipping-zones:" + storeId}))`);
}

/**
 * Finds the first destination of `candidate` that also appears in another
 * ACTIVE group of the same store. Disabled groups never conflict, and the
 * candidate never conflicts with itself.
 */
export function findShippingZoneConflict(
  candidate: Pick<ShippingZone, "id" | "nameAr" | "nameEn" | "destinations" | "enabled">,
  others: readonly ShippingZone[],
): ShippingZoneConflict | null {
  if (!candidate.enabled) return null;
  const normalized = new Map<string, string>();
  for (const destination of candidate.destinations) {
    const key = normalizeDestination(destination);
    if (key.length > 0 && !normalized.has(key)) normalized.set(key, destination);
  }
  for (const other of others) {
    if (other.id === candidate.id || !other.enabled) continue;
    for (const destination of other.destinations) {
      const key = normalizeDestination(destination);
      const mine = normalized.get(key);
      if (mine !== undefined) {
        return {
          zoneId: candidate.id,
          zoneNameAr: candidate.nameAr,
          zoneNameEn: candidate.nameEn,
          destination: mine,
          otherZoneId: other.id,
          otherZoneNameAr: other.nameAr,
          otherZoneNameEn: other.nameEn,
        };
      }
    }
  }
  return null;
}

async function loadActiveZones(tx: Executor, storeId: string): Promise<ShippingZone[]> {
  // The authoritative conflict check must cover EVERY active group of the
  // store, not only a display-sized first page, so no limit applies here.
  return tx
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
    .orderBy(asc(storeShippingZones.createdAt), asc(storeShippingZones.id));
}

function assertNoConflict(
  candidate: {
    id: string;
    nameAr: string;
    nameEn: string;
    destinations: string[];
    enabled: boolean;
  },
  zones: ShippingZone[],
): void {
  const conflict = findShippingZoneConflict(candidate, zones);
  if (conflict) {
    throw new AppError("shipping_destination_conflict", 409, {
      field: "destinations",
      details: {
        destination: conflict.destination,
        zoneId: conflict.otherZoneId,
        zoneNameAr: conflict.otherZoneNameAr,
        zoneNameEn: conflict.otherZoneNameEn,
      },
    });
  }
}

export async function listShippingZones(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
): Promise<ShippingZone[]> {
  const storeId = assertUuid(storeIdValue, "storeId");
  await requireMerchantWorkspaceAccess(db, actor, storeId, "read");
  // No artificial row limit: historical groups beyond any display-sized page
  // must stay visible and editable (the conflict audit also needs them all).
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
    .orderBy(asc(storeShippingZones.createdAt), asc(storeShippingZones.id));
}

/**
 * Non-destructive audit of pre-existing destination overlaps between ACTIVE
 * groups. Legacy conflicts are surfaced for the merchant to resolve by
 * editing or disabling one of the involved groups; nothing is deleted or
 * reassigned here.
 */
export function auditShippingZoneConflicts(
  zones: readonly ShippingZone[],
): ShippingZoneConflict[] {
  const conflicts: ShippingZoneConflict[] = [];
  const active = zones.filter((zone) => zone.enabled);
  for (let index = 0; index < active.length; index += 1) {
    // Compare every pair exactly once. Passing all later zones in one call
    // would report only the first matching group and hide additional legacy
    // overlaps from the merchant resolution UI.
    for (let otherIndex = index + 1; otherIndex < active.length; otherIndex += 1) {
      const found = findShippingZoneConflict(active[index], [active[otherIndex]]);
      if (found) conflicts.push(found);
    }
  }
  return conflicts;
}

export async function listEnabledShippingZones(
  db: Database,
  storeId: string,
  options: { includeFlatRate?: boolean } = {},
): Promise<(ShippingZone & { flatRate: boolean })[]> {
  // No row limit: the chooser renders a bounded button set while search must
  // still discover any covered destination.
  return db
    .select({
      id: storeShippingZones.id,
      storeId: storeShippingZones.storeId,
      nameAr: storeShippingZones.nameAr,
      nameEn: storeShippingZones.nameEn,
      feeMinor: storeShippingZones.feeMinor,
      destinations: storeShippingZones.destinations,
      enabled: storeShippingZones.enabled,
      flatRate: storeShippingZones.flatRate,
      revision: storeShippingZones.revision,
    })
    .from(storeShippingZones)
    .where(and(
      eq(storeShippingZones.storeId, storeId),
      eq(storeShippingZones.enabled, true),
      options.includeFlatRate ? undefined : eq(storeShippingZones.flatRate, false),
    ))
    .orderBy(desc(storeShippingZones.flatRate), asc(storeShippingZones.createdAt), asc(storeShippingZones.id));
}


function zoneCreateFingerprint(zone: ShippingZoneCreateValues): string {
  return createHash("sha256").update(canonicalShippingZoneCreateValues(zone)).digest("hex");
}

async function loadBoundCreatedZone(
  db: Executor,
  storeId: string,
  receipt: Record<string, unknown>,
): Promise<ShippingZone | null> {
  // Older unbound receipts cannot establish exactly which values committed.
  if (receipt.storeId !== storeId || receipt.revision !== 0 ||
      typeof receipt.fingerprint !== "string" || typeof receipt.zoneId !== "string") return null;
  const zoneId = assertUuid(receipt.zoneId, "zoneId");
  const [zone] = await db.select({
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
    .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, storeId), eq(storeShippingZones.flatRate, false)))
    .limit(1);
  return zone?.revision === receipt.revision && zoneCreateFingerprint(zone) === receipt.fingerprint ? zone : null;
}

export async function getShippingZoneCreateReceipt(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  operationKeyValue: unknown,
  digest: unknown,
): Promise<ShippingZoneCreateReceipt> {
  const storeId = assertUuid(storeIdValue, "storeId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const operationKey = assertUuid(operationKeyValue, "operationKey");
  if (digest !== null && (typeof digest !== "string" || !/^[0-9a-f]{64}$/.test(digest))) {
    throw new AppError("invalid_input", 400, { field: "commandDigest" });
  }
  const receipt = await findOperation(db, actor!.userId, `store.zone.create:${access.storeId}`, operationKey);
  if (!receipt) return { status: "missing" };
  if (digest !== null && receipt.fingerprint !== digest) return { status: "review" };
  const zone = await loadBoundCreatedZone(db, access.storeId, receipt);
  // A restored tab has only an opaque key, not the original input. It can
  // find the live saved version, but cannot confirm any unsent draft values.
  if (!zone) return { status: "review" };
  return digest === null
    ? { status: "previously-saved", id: zone.id, feeMinor: zone.feeMinor, commandDigest: zoneCreateFingerprint(zone) }
    : { status: "saved", id: zone.id, feeMinor: zone.feeMinor };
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
  const destinations = parseDestinations(input.destinations) ?? [];
  const enabled = assertOptionalBoolean(input.enabled, "enabled", true);
  const operationKey = assertUuid(input.operationKey, "operationKey");
  const operation = `store.zone.create:${access.storeId}`;
  const now = input.now ?? new Date();
  const fingerprint = zoneCreateFingerprint({ nameAr, nameEn, feeMinor, destinations, enabled });

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      if (existing.fingerprint !== fingerprint) throw new AppError("conflict", 409);
      const row = await loadBoundCreatedZone(tx, access.storeId, existing);
      if (!row) throw new AppError("stale_revision", 409);
      return { ...row, replayed: true };
    }

    await lockStoreZones(tx, access.storeId);
    if (enabled) {
      const others = await loadActiveZones(tx, access.storeId);
      assertNoConflict({ id: "", nameAr, nameEn, destinations, enabled }, others);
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
      { zoneId: created.id, storeId: access.storeId, revision: created.revision, fingerprint },
      now,
    );
    return { ...created, replayed: false };
  });
}

export async function getShippingZoneEditStatus(
  db: Database,
  actor: Principal | null,
  storeIdValue: unknown,
  zoneIdValue: unknown,
) {
  const storeId = assertUuid(storeIdValue, "storeId");
  const zoneId = assertUuid(zoneIdValue, "zoneId");
  const access = await requireMerchantWorkspaceAccess(db, actor, storeId, "write");
  const [row] = await db.select({
    id: storeShippingZones.id, storeId: storeShippingZones.storeId, revision: storeShippingZones.revision,
  })
    .from(storeShippingZones)
    .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, access.storeId), eq(storeShippingZones.flatRate, false)))
    .limit(1);
  if (!row) throw new AppError("not_found", 404);
  return row;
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
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([zoneId, expectedRevision, nameAr, nameEn, feeMinor, destinations, enabled]))
    .digest("hex");

  return db.transaction(async (tx) => {
    await lockOperation(tx, actor!.userId, operation, operationKey);
    const existing = await findOperation(tx, actor!.userId, operation, operationKey);
    if (existing) {
      // A legacy receipt has no payload binding; don't claim it matches.
      if (existing.zoneId !== zoneId || existing.fingerprint !== fingerprint ||
          existing.revision !== expectedRevision + 1) throw new AppError("conflict", 409);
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
      .select({
        revision: storeShippingZones.revision,
        destinations: storeShippingZones.destinations,
      })
      .from(storeShippingZones)
      .where(and(eq(storeShippingZones.id, zoneId), eq(storeShippingZones.storeId, access.storeId), eq(storeShippingZones.flatRate, false)))
      .for("update")
      .limit(1);
    if (!current) throw new AppError("not_found", 404);
    if (current.revision !== expectedRevision) throw new AppError("stale_revision", 409);

    // When destinations are omitted the stored list is preserved, and the
    // conflict check validates the EFFECTIVE resulting destinations — never
    // an empty placeholder. This also keeps historical rows beyond the
    // per-group input cap editable (e.g. disabling them) non-destructively.
    const effectiveDestinations = destinations ?? current.destinations;

    if (enabled) {
      await lockStoreZones(tx, access.storeId);
      const others = await loadActiveZones(tx, access.storeId);
      assertNoConflict({
        id: zoneId,
        nameAr,
        nameEn,
        destinations: effectiveDestinations,
        enabled,
      }, others);
    }

    const [updated] = await tx
      .update(storeShippingZones)
      .set({
        nameAr,
        nameEn,
        feeMinor,
        destinations: effectiveDestinations,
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
      { zoneId: updated.id, storeId: access.storeId, revision: updated.revision, fingerprint },
      now,
    );
    return { ...updated, replayed: false };
  });
}

