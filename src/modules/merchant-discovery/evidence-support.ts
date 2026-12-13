import "server-only";

import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database, Transaction } from "@/db/types";
import {
  AppError, assertUuid, lockAdminSession, requirePlatformAdmin, type Principal,
} from "@/modules/identity";
import { findOperation, recordOperation } from "@/modules/operations";
import { isCheckViolation, isForeignKeyViolation, isUniqueViolation } from "@/shared/postgres-errors";
import { lockDiscoveryProfile, lockDiscoveryWrite } from "./authorization";
import type { DiscoveryPage } from "./contracts";
import { allowFields, discoveryInstant, discoveryInt, discoveryObject, discoveryText, invalid } from "./validation";

type Admin = ReturnType<typeof requirePlatformAdmin>;
type LockedProfile = NonNullable<Awaited<ReturnType<typeof lockDiscoveryProfile>>>;

// Internal callers predating the console may omit the expectation. The HTTP
// adapters require it, including an explicit null for profile-only evidence.
export function expectedEvidenceStore(value: unknown): string | null | undefined {
  return value === undefined || value === null ? value : assertUuid(value, "expectedStoreId");
}

export function requireEvidenceStore(profile: LockedProfile, expected: string | null | undefined) {
  if (expected !== undefined && profile.storeId !== expected) throw new AppError("stale_revision", 409);
}

export type EvidenceMutationResult = {
  profileId: string;
  evidenceId: string;
  supersedesId: string | null;
  replayed: boolean;
};

type EvidenceWrite = (context: {
  tx: Transaction;
  admin: Admin;
  now: Date;
  profile: LockedProfile;
}) => Promise<{ evidenceId: string; supersedesId: string | null }>;

/**
 * Shared lock, idempotency and transaction-recheck path for immutable evidence.
 * The caller supplies only the normalized factual input and the insert itself.
 */
export async function writeDiscoveryEvidence(
  db: Database,
  actor: Principal | null,
  operation: string,
  operationKeyValue: unknown,
  profileIdValue: unknown,
  digestInput: Record<string, unknown>,
  write: EvidenceWrite,
  validateReplay?: (tx: Transaction, profileId: string, evidenceId: string) => Promise<unknown>,
): Promise<EvidenceMutationResult> {
  const admin = requirePlatformAdmin(actor);
  const operationKey = assertUuid(operationKeyValue, "operationKey");
  const profileId = assertUuid(profileIdValue, "profileId");
  const digest = createHash("sha256")
    .update(JSON.stringify({ profileId, ...digestInput }))
    .digest("hex");

  return db.transaction(async (tx) => {
    await lockDiscoveryWrite(tx, admin, operation, operationKey, false);
    const replay = await findOperation(tx, admin.userId, operation, operationKey);
    if (replay) {
      if (replay.digest !== digest || replay.profileId !== profileId
        || typeof replay.evidenceId !== "string"
        || (replay.supersedesId !== null && typeof replay.supersedesId !== "string")) {
        throw new AppError("conflict", 409);
      }
      await validateReplay?.(tx, profileId, replay.evidenceId);
      await lockAdminSession(tx, admin, false);
      return {
        profileId,
        evidenceId: replay.evidenceId,
        supersedesId: replay.supersedesId,
        replayed: true,
      };
    }

    const profile = await lockDiscoveryProfile(tx, profileId);
    if (!profile) throw new AppError("not_found", 404);
    // Recheck the Founder session after acquiring the profile lock. The insert
    // and replay record remain in the same transaction as this check.
    const { now } = await lockAdminSession(tx, admin, false);
    const result = await write({ tx, admin, now, profile });
    await recordOperation(tx, admin.userId, operation, operationKey, {
      digest, profileId, evidenceId: result.evidenceId, supersedesId: result.supersedesId,
    }, now);
    await lockAdminSession(tx, admin, false);
    return { profileId, evidenceId: result.evidenceId, supersedesId: result.supersedesId, replayed: false };
  });
}

const externalUrl = /(?:\bhttps?:\/\/|\bftp:\/\/|\bwww\.)/i;
const opaqueScheme = /\b(?:javascript|data|file|mailto|tel):/i;
const emailAddress = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;

/**
 * Content policy for new plain-text evidence: rejects external links, opaque
 * schemes and contact addresses. Operates on already-normalized text so
 * callers can separate structural parsing from the new-write content policy.
 */
export function assertEvidencePlainText(text: string, field: string): void {
  if (externalUrl.test(text) || opaqueScheme.test(text) || emailAddress.test(text)) invalid(field);
}

/** Plain research text: no control characters, external links or contact addresses. */
export function evidencePlainText(value: unknown, field: string, max: number): string {
  const text = discoveryText(value, field, max);
  assertEvidencePlainText(text, field);
  return text;
}

export function evidenceRetractionReason(value: unknown): string {
  return evidencePlainText(value, "retractionReason", 500);
}

export function assertNotFuture(instant: string, now: Date, field: string): void {
  const [seconds, fractional = ""] = instant.slice(0, -1).split(".");
  const exact = `${seconds}.${fractional.padEnd(6, "0")}Z`;
  if (exact > now.toISOString().replace("Z", "000Z")) invalid(field);
}

export const evidenceUtc = (column: AnyPgColumn) =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

type EvidenceCursor = { instant: string; id: string };
export type EvidenceHistoryQuery = { limit?: number; cursor?: string; effectiveOnly?: boolean; storeId?: string };

export function parseEvidenceHistory(query: unknown, extraFields: readonly string[]) {
  const fields = ["limit", "cursor", "effectiveOnly", "storeId", ...extraFields];
  let input: Record<string, unknown>;
  if (query instanceof URLSearchParams) {
    input = Object.create(null) as Record<string, unknown>;
    for (const [key, value] of query) {
      if (!fields.includes(key) || Object.hasOwn(input, key)) invalid();
      input[key] = value;
    }
  } else {
    input = discoveryObject(query);
    allowFields(input, fields);
  }
  const { cursor, effectiveOnly, limit, storeId } = input;
  let before: EvidenceCursor | undefined;
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || cursor.length !== 64 || cursor[27] !== ".") invalid("cursor");
    before = { instant: discoveryInstant(cursor.slice(0, 27), "cursor"), id: assertUuid(cursor.slice(28), "cursor") };
  }
  if (effectiveOnly !== undefined && effectiveOnly !== true && effectiveOnly !== false
    && effectiveOnly !== "true" && effectiveOnly !== "false") invalid("effectiveOnly");
  return {
    input,
    before,
    effectiveOnly: effectiveOnly === true || effectiveOnly === "true",
    storeId: storeId === undefined ? undefined : assertUuid(storeId, "storeId"),
    limit: limit === undefined ? 20 : discoveryInt(
      typeof limit === "string" && /^\d{1,2}$/.test(limit) ? Number(limit) : limit, "limit", 1, 50,
    ),
  };
}

export function beforeEvidence(cursor: EvidenceCursor | undefined, instant: AnyPgColumn, id: AnyPgColumn) {
  return cursor ? sql`(${instant}, ${id}) < (${cursor.instant}::timestamptz, ${cursor.id}::uuid)` : undefined;
}

export function evidencePage<T extends { id: string }>(
  rows: T[], limit: number, getInstant: (row: T) => string,
): DiscoveryPage<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: last && rows.length > limit ? `${getInstant(last)}.${last.id}` : null };
}

export function evidenceWriteError(error: unknown): never {
  if (isUniqueViolation(error)) throw new AppError("conflict", 409);
  if (isCheckViolation(error) || isForeignKeyViolation(error)) invalid();
  throw error;
}

/**
 * Effective evidence is an affirmative row with no withdrawal marker and no
 * successor in the same table. The successor lookup is intentionally unfiltered
 * so a later correction or withdrawal always prevents resurrection.
 */
export function effectiveNoteSql(alias = "discovery_notes") {
  const table = sql.identifier(alias);
  return sql<boolean>`${table}.retraction_reason is null and not exists (
    select 1 from discovery_notes successor where successor.supersedes_id = ${table}.id
  )`;
}

export function effectiveObservationSql(alias = "value_observations") {
  const table = sql.identifier(alias);
  return sql<boolean>`${table}.retraction_reason is null and not exists (
    select 1 from value_observations successor where successor.supersedes_id = ${table}.id
  )`;
}

export function noteSuccessorExists(tx: Transaction, id: string) {
  return tx.execute<{ id: string }>(sql`
    select id from discovery_notes where supersedes_id = ${id} limit 1
  `);
}

export function observationSuccessorExists(tx: Transaction, id: string) {
  return tx.execute<{ id: string }>(sql`
    select id from value_observations where supersedes_id = ${id} limit 1
  `);
}
