import "server-only";

import { and, desc, eq, getTableColumns, sql } from "drizzle-orm";
import {
  discoveryEvidenceSource, discoveryJourneyKey, discoveryMerchantActivity, discoveryNotes,
  discoveryProfiles as profiles,
} from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { founderRead } from "@/modules/founder-read-projections";
import { AppError, assertUuid, requirePlatformAdmin, type Principal } from "@/modules/identity";
import type { DiscoveryNote, DiscoveryHypothesis, DiscoveryPage, ManualJourneyKey,
  ManualMerchantActivity } from "./contracts";
import {
  assertNotFuture, beforeEvidence, effectiveNoteSql, evidencePage, evidencePlainText, evidenceRetractionReason,
  evidenceUtc, evidenceWriteError, noteSuccessorExists, parseEvidenceHistory, writeDiscoveryEvidence,
  expectedEvidenceStore, requireEvidenceStore, type EvidenceHistoryQuery,
} from "./evidence-support";
import {
  allowFields, discoveryEnum, discoveryInstant, discoveryInt, discoveryObject, discoveryReference, invalid,
} from "./validation";

const operation = "discovery.note";
const noteKinds = [
  "interview", "friction", "feature_request", "support", "positive_value", "stop_reason", "general", "follow_up",
  "journey",
] as const;
type UserNoteKind = (typeof noteKinds)[number];
type EvidenceSource = (typeof discoveryEvidenceSource.enumValues)[number];
type JourneyKey = ManualJourneyKey;
type MerchantActivity = ManualMerchantActivity;
type Admin = { userId: string };

const noteFields = [
  "kind", "body", "source", "occurredAt", "reference", "hypotheses", "durationMinutes", "taskContext",
  "journeyKey", "realCommerce", "merchantActivity", "independentlyCompleted",
] as const;

const hypothesisValues = [
  "H1", "H2", "H3", "H4", "H5", "H6", "H7", "H8", "H9", "H10", "H11", "H12",
] as const;

type ParsedNote = {
  kind: UserNoteKind;
  body: string;
  source: EvidenceSource;
  occurredAt: string;
  reference: string | null;
  hypotheses: DiscoveryHypothesis[] | null;
  durationMinutes: number | null;
  taskContext: string | null;
  journeyKey: JourneyKey | null;
  realCommerce: boolean | null;
  merchantActivity: MerchantActivity | null;
  independentlyCompleted: boolean | null;
};

type ParsedNotePatch = Partial<ParsedNote>;

export type DiscoveryNoteHistoryItem = DiscoveryNote & { effective: boolean };
export type DiscoverySupportSummary = {
  effectiveSupportCount: number;
  knownMinutes: number;
  unknownDurationCount: number;
};

export async function createDiscoveryNote(
  db: Database, actor: Principal | null, profileIdValue: unknown, payload: unknown,
) {
  requirePlatformAdmin(actor);
  const input = discoveryObject(payload);
  allowFields(input, ["operationKey", "expectedStoreId", "fields"]);
  const expectedStoreId = expectedEvidenceStore(input.expectedStoreId);
  const fields = parseNoteCreate(input.fields);
  return writeDiscoveryEvidence(db, actor, operation, input.operationKey, profileIdValue,
    { command: "create", expectedStoreId, fields }, async ({ tx, admin, now, profile }) => {
      requireEvidenceStore(profile, expectedStoreId);
      if (profile.archivedAt) throw new AppError("conflict", 409);
      assertNotFuture(fields.occurredAt, now, "occurredAt");
      if (fields.kind === "journey" && !profile.storeId) throw new AppError("conflict", 409);
      const [row] = await tx.insert(discoveryNotes).values(insertNote(fields, profile.id, profile.storeId, admin, now))
        .returning({ id: discoveryNotes.id });
      return { evidenceId: row.id, supersedesId: null };
    }).catch(translateNoteError);
}

export async function correctDiscoveryNote(
  db: Database, actor: Principal | null, profileIdValue: unknown, payload: unknown,
) {
  return correctNote(db, actor, profileIdValue, payload);
}

export async function retractDiscoveryNote(
  db: Database, actor: Principal | null, profileIdValue: unknown, payload: unknown,
) {
  return retractNote(db, actor, profileIdValue, payload);
}

export async function recordManualJourneyEvidence(
  db: Database, actor: Principal | null, profileIdValue: unknown, payload: unknown,
) {
  requirePlatformAdmin(actor);
  const input = discoveryObject(payload);
  allowFields(input, ["operationKey", "expectedStoreId", "fields"]);
  const fields = discoveryObject(input.fields);
  if (fields.kind !== undefined && fields.kind !== "journey") invalid("kind");
  return createDiscoveryNote(db, actor, profileIdValue, {
    operationKey: input.operationKey,
    expectedStoreId: input.expectedStoreId,
    fields: { ...fields, kind: "journey" },
  });
}

export async function correctManualJourneyEvidence(
  db: Database, actor: Principal | null, profileIdValue: unknown, payload: unknown,
) {
  return correctNote(db, actor, profileIdValue, payload, "journey");
}

export async function retractManualJourneyEvidence(
  db: Database, actor: Principal | null, profileIdValue: unknown, payload: unknown,
) {
  return retractNote(db, actor, profileIdValue, payload, "journey");
}

export function listDiscoveryNotes(
  db: Database,
  sessionToken: string | undefined,
  profileIdValue: unknown,
  query: (EvidenceHistoryQuery & { kind?: DiscoveryNote["kind"] }) | URLSearchParams = {},
): Promise<DiscoveryPage<DiscoveryNoteHistoryItem>> {
  return founderRead(db, sessionToken, async (tx) => {
    const profileId = assertUuid(profileIdValue, "profileId");
    const { input, before, effectiveOnly, storeId, limit } = parseEvidenceHistory(query, ["kind"]);
    const kind = input.kind === undefined ? undefined
      : discoveryEnum(input.kind, "kind", [...noteKinds, "pilot_history"]);
    await requireProfile(tx, profileId);
    const effective = effectiveNoteSql();
    const rows = await tx.select({
      ...getTableColumns(discoveryNotes),
      occurredAt: evidenceUtc(discoveryNotes.occurredAt),
      effective,
    })
      .from(discoveryNotes)
      .where(and(
        eq(discoveryNotes.profileId, profileId),
        kind ? eq(discoveryNotes.kind, kind) : undefined,
        storeId ? eq(discoveryNotes.storeId, storeId) : undefined,
        effectiveOnly ? effective : undefined,
        beforeEvidence(before, discoveryNotes.occurredAt, discoveryNotes.id),
      ))
      .orderBy(desc(discoveryNotes.occurredAt), desc(discoveryNotes.id))
      .limit(limit + 1);
    return evidencePage(rows, limit, ({ occurredAt }) => occurredAt);
  });
}

export function getSupportSummary(
  db: Database, sessionToken: string | undefined, profileIdValue: unknown,
): Promise<DiscoverySupportSummary> {
  return founderRead(db, sessionToken, async (tx) => {
    const profileId = assertUuid(profileIdValue, "profileId");
    await requireProfile(tx, profileId);
    const [row] = await tx.execute<{
      effective_support_count: number;
      known_minutes: number;
      unknown_duration_count: number;
    }>(sql`
      select count(*)::int as effective_support_count,
             coalesce(sum(n.duration_minutes), 0)::int as known_minutes,
             count(*) filter (where n.duration_minutes is null)::int as unknown_duration_count
      from discovery_notes n
      where n.profile_id = ${profileId} and n.kind = 'support'
        and n.retraction_reason is null
        and not exists (select 1 from discovery_notes successor where successor.supersedes_id = n.id)
    `);
    return {
      effectiveSupportCount: row?.effective_support_count ?? 0,
      knownMinutes: row?.known_minutes ?? 0,
      unknownDurationCount: row?.unknown_duration_count ?? 0,
    };
  });
}

async function requireProfile(tx: Transaction, profileId: string) {
  const [profile] = await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, profileId));
  if (!profile) throw new AppError("not_found", 404);
}

function parseNoteCreate(value: unknown): ParsedNote {
  const fields = discoveryObject(value);
  allowFields(fields, noteFields);
  const kind = discoveryEnum(fields.kind, "kind", noteKinds);
  return parseNoteValues(kind, fields) as ParsedNote;
}

function parseNotePatch(value: unknown): ParsedNotePatch {
  const fields = discoveryObject(value);
  allowFields(fields, noteFields);
  const patch: ParsedNotePatch = {};
  if (Object.hasOwn(fields, "kind")) patch.kind = discoveryEnum(fields.kind, "kind", noteKinds);
  if (Object.hasOwn(fields, "body")) patch.body = evidencePlainText(fields.body, "body", 2000);
  if (Object.hasOwn(fields, "source")) patch.source = discoveryEnum(fields.source, "source", discoveryEvidenceSource.enumValues);
  if (Object.hasOwn(fields, "occurredAt")) patch.occurredAt = discoveryInstant(fields.occurredAt, "occurredAt");
  if (Object.hasOwn(fields, "reference")) {
    patch.reference = fields.reference === null ? null : discoveryReference(fields.reference);
  }
  if (Object.hasOwn(fields, "hypotheses")) patch.hypotheses = parseHypotheses(fields.hypotheses);
  if (Object.hasOwn(fields, "durationMinutes")) {
    patch.durationMinutes = fields.durationMinutes === null ? null
      : discoveryInt(fields.durationMinutes, "durationMinutes", 0, 1440);
  }
  if (Object.hasOwn(fields, "taskContext")) {
    patch.taskContext = fields.taskContext === null ? null : evidencePlainText(fields.taskContext, "taskContext", 500);
  }
  if (Object.hasOwn(fields, "journeyKey")) {
    patch.journeyKey = fields.journeyKey === null ? null
      : discoveryEnum(fields.journeyKey, "journeyKey", discoveryJourneyKey.enumValues);
  }
  if (Object.hasOwn(fields, "realCommerce")) {
    if (fields.realCommerce !== null && typeof fields.realCommerce !== "boolean") invalid("realCommerce");
    patch.realCommerce = fields.realCommerce as boolean | null;
  }
  if (Object.hasOwn(fields, "merchantActivity")) {
    patch.merchantActivity = fields.merchantActivity === null ? null
      : discoveryEnum(fields.merchantActivity, "merchantActivity", discoveryMerchantActivity.enumValues);
  }
  if (Object.hasOwn(fields, "independentlyCompleted")) {
    if (fields.independentlyCompleted !== null && typeof fields.independentlyCompleted !== "boolean") {
      invalid("independentlyCompleted");
    }
    patch.independentlyCompleted = fields.independentlyCompleted as boolean | null;
  }
  if (Object.keys(patch).length === 0) invalid("fields");
  return patch;
}

function parseNoteValues(kind: UserNoteKind, fields: Record<string, unknown>) {
  const body = evidencePlainText(fields.body, "body", 2000);
  const source = discoveryEnum(fields.source, "source", discoveryEvidenceSource.enumValues);
  const occurredAt = discoveryInstant(fields.occurredAt, "occurredAt");
  const reference = fields.reference === undefined || fields.reference === null
    ? null : discoveryReference(fields.reference);
  const hypotheses = fields.hypotheses === undefined || fields.hypotheses === null
    ? null : parseHypotheses(fields.hypotheses);
  const durationMinutes = fields.durationMinutes === undefined || fields.durationMinutes === null
    ? null : discoveryInt(fields.durationMinutes, "durationMinutes", 0, 1440);
  const taskContext = fields.taskContext === undefined || fields.taskContext === null
    ? null : evidencePlainText(fields.taskContext, "taskContext", 500);

  let journeyKey: JourneyKey | null = null;
  let realCommerce: boolean | null = null;
  let merchantActivity: MerchantActivity | null = null;
  let independentlyCompleted: boolean | null = null;

  if (kind === "journey") {
    journeyKey = discoveryEnum(fields.journeyKey, "journeyKey", discoveryJourneyKey.enumValues);
    if (fields.realCommerce !== true) invalid("realCommerce");
    realCommerce = true;
    if (durationMinutes !== null) invalid("durationMinutes");
    if (journeyKey === "independent_merchant_use") {
      merchantActivity = discoveryEnum(fields.merchantActivity, "merchantActivity", discoveryMerchantActivity.enumValues);
      if (fields.independentlyCompleted !== true) invalid("independentlyCompleted");
      independentlyCompleted = true;
    } else {
      requireAbsent(fields.merchantActivity, "merchantActivity");
      requireAbsent(fields.independentlyCompleted, "independentlyCompleted");
    }
  } else {
    requireAbsent(fields.journeyKey, "journeyKey");
    requireAbsent(fields.realCommerce, "realCommerce");
    requireAbsent(fields.merchantActivity, "merchantActivity");
    requireAbsent(fields.independentlyCompleted, "independentlyCompleted");
    if (durationMinutes !== null && kind !== "interview" && kind !== "support") invalid("durationMinutes");
  }

  return {
    kind, body, source, occurredAt, reference, hypotheses, durationMinutes, taskContext,
    journeyKey, realCommerce, merchantActivity, independentlyCompleted,
  };
}

function requireAbsent(value: unknown, field: string) {
  if (value !== undefined && value !== null) invalid(field);
}

function parseHypotheses(value: unknown): DiscoveryHypothesis[] | null {
  if (value === null || value === undefined) return null;
  if (!Array.isArray(value) || value.length > 12) invalid("hypotheses");
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string" || !hypothesisValues.includes(entry as (typeof hypothesisValues)[number])) {
      invalid("hypotheses");
    }
    if (seen.has(entry)) invalid("hypotheses");
    seen.add(entry);
  }
  return [...seen].sort((first, second) => Number(first.slice(1)) - Number(second.slice(1))) as DiscoveryHypothesis[];
}

function mergedNote(predecessor: DiscoveryNote, patch: ParsedNotePatch, now: Date): {
  fields: ParsedNote; storeId: string | null;
} {
  if (predecessor.kind === "pilot_history") invalid("kind");
  const kind = predecessor.kind as UserNoteKind;
  if (patch.kind !== undefined && patch.kind !== kind) invalid("kind");

  const merged: ParsedNote = {
    kind,
    body: patch.body ?? predecessor.body,
    source: patch.source ?? predecessor.source,
    occurredAt: patch.occurredAt ?? predecessor.occurredAt,
    reference: patch.reference !== undefined ? patch.reference : predecessor.reference,
    hypotheses: patch.hypotheses !== undefined ? patch.hypotheses : predecessor.hypotheses as DiscoveryHypothesis[] | null,
    durationMinutes: patch.durationMinutes !== undefined ? patch.durationMinutes : predecessor.durationMinutes,
    taskContext: patch.taskContext !== undefined ? patch.taskContext : predecessor.taskContext,
    journeyKey: patch.journeyKey !== undefined ? patch.journeyKey : predecessor.journeyKey as JourneyKey | null,
    realCommerce: patch.realCommerce !== undefined ? patch.realCommerce : predecessor.realCommerce,
    merchantActivity: patch.merchantActivity !== undefined ? patch.merchantActivity : predecessor.merchantActivity as MerchantActivity | null,
    independentlyCompleted: patch.independentlyCompleted !== undefined
      ? patch.independentlyCompleted : predecessor.independentlyCompleted,
  };
  assertNotFuture(merged.occurredAt, now, "occurredAt");
  if (kind === "journey") {
    if (!merged.journeyKey || merged.journeyKey !== predecessor.journeyKey) invalid("journeyKey");
    if (merged.realCommerce !== true) invalid("realCommerce");
    if (merged.durationMinutes !== null) invalid("durationMinutes");
    if (merged.journeyKey === "independent_merchant_use") {
      if (!merged.merchantActivity || merged.independentlyCompleted !== true) invalid("independentlyCompleted");
    } else if (merged.merchantActivity !== null || merged.independentlyCompleted !== null) {
      invalid("merchantActivity");
    }
  } else {
    if (merged.journeyKey !== null || merged.realCommerce !== null
      || merged.merchantActivity !== null || merged.independentlyCompleted !== null) invalid("kind");
    if (merged.durationMinutes !== null && kind !== "interview" && kind !== "support") invalid("durationMinutes");
  }
  // Historical store scope comes from the predecessor, never today's link.
  return { fields: merged, storeId: predecessor.storeId };
}

function insertNote(
  fields: ParsedNote, profileId: string, storeId: string | null, admin: Admin, now: Date,
): typeof discoveryNotes.$inferInsert {
  return {
    profileId,
    storeId,
    kind: fields.kind,
    body: fields.body,
    source: fields.source,
    reference: fields.reference,
    hypotheses: fields.hypotheses,
    durationMinutes: fields.durationMinutes,
    taskContext: fields.taskContext,
    independentlyCompleted: fields.independentlyCompleted,
    journeyKey: fields.journeyKey,
    realCommerce: fields.realCommerce,
    merchantActivity: fields.merchantActivity,
    occurredAt: fields.occurredAt,
    createdAt: now.toISOString(),
    createdBy: admin.userId,
  };
}

async function correctNote(
  db: Database,
  actor: Principal | null,
  profileIdValue: unknown,
  payload: unknown,
  expectedKind?: UserNoteKind,
) {
  requirePlatformAdmin(actor);
  const input = discoveryObject(payload);
  allowFields(input, ["operationKey", "supersedesId", "fields"]);
  const supersedesId = assertUuid(input.supersedesId, "supersedesId");
  const patch = parseNotePatch(input.fields);
  return writeDiscoveryEvidence(db, actor, operation, input.operationKey, profileIdValue,
    { command: "correct", supersedesId, fields: patch }, async ({ tx, admin, now, profile }) => {
      const predecessor = await loadNotePredecessor(tx, profile.id, supersedesId, expectedKind);
      if (predecessor.retractionReason !== null) throw new AppError("conflict", 409);
      if ((await noteSuccessorExists(tx, predecessor.id)).length > 0) throw new AppError("conflict", 409);
      const merged = mergedNote(predecessor, patch, now);
      const [row] = await tx.insert(discoveryNotes).values({
        ...insertNote(merged.fields, profile.id, merged.storeId, admin, now),
        supersedesId: predecessor.id,
      }).returning({ id: discoveryNotes.id });
      return { evidenceId: row.id, supersedesId: predecessor.id };
    }, expectedKind && ((tx, profileId, id) => loadNotePredecessor(tx, profileId, id, expectedKind)))
    .catch(translateNoteError);
}

async function retractNote(
  db: Database,
  actor: Principal | null,
  profileIdValue: unknown,
  payload: unknown,
  expectedKind?: UserNoteKind,
) {
  requirePlatformAdmin(actor);
  const input = discoveryObject(payload);
  allowFields(input, ["operationKey", "supersedesId", "retractionReason"]);
  const supersedesId = assertUuid(input.supersedesId, "supersedesId");
  const retractionReason = evidenceRetractionReason(input.retractionReason);
  return writeDiscoveryEvidence(db, actor, operation, input.operationKey, profileIdValue,
    { command: "retract", supersedesId, retractionReason }, async ({ tx, admin, now, profile }) => {
      const predecessor = await loadNotePredecessor(tx, profile.id, supersedesId, expectedKind);
      if (predecessor.retractionReason !== null) throw new AppError("conflict", 409);
      if ((await noteSuccessorExists(tx, predecessor.id)).length > 0) throw new AppError("conflict", 409);
      const [row] = await tx.insert(discoveryNotes).values({
        profileId: profile.id,
        storeId: predecessor.storeId,
        kind: predecessor.kind,
        body: predecessor.body,
        source: predecessor.source,
        reference: predecessor.reference,
        hypotheses: predecessor.hypotheses,
        durationMinutes: predecessor.durationMinutes,
        taskContext: predecessor.taskContext,
        independentlyCompleted: predecessor.independentlyCompleted,
        journeyKey: predecessor.journeyKey,
        realCommerce: predecessor.realCommerce,
        merchantActivity: predecessor.merchantActivity,
        occurredAt: predecessor.occurredAt,
        createdAt: now.toISOString(),
        createdBy: admin.userId,
        supersedesId: predecessor.id,
        retractionReason,
      }).returning({ id: discoveryNotes.id });
      return { evidenceId: row.id, supersedesId: predecessor.id };
    }, expectedKind && ((tx, profileId, id) => loadNotePredecessor(tx, profileId, id, expectedKind)))
    .catch(translateNoteError);
}

async function loadNotePredecessor(
  tx: Transaction, profileId: string, id: string, expectedKind?: UserNoteKind,
): Promise<DiscoveryNote> {
  const [predecessor] = await tx.select({
    ...getTableColumns(discoveryNotes), occurredAt: evidenceUtc(discoveryNotes.occurredAt),
  }).from(discoveryNotes)
    .where(and(eq(discoveryNotes.id, id), eq(discoveryNotes.profileId, profileId)));
  if (!predecessor) throw new AppError("not_found", 404);
  if (predecessor.kind === "pilot_history") invalid("kind");
  if (expectedKind && predecessor.kind !== expectedKind) invalid("kind");
  return predecessor;
}

function translateNoteError(error: unknown): never {
  evidenceWriteError(error);
}
