import "server-only";

import { and, desc, eq, getTableColumns, inArray, isNotNull } from "drizzle-orm";
import {
  discoveryEvidenceSource, discoveryMetric, discoveryPhase, discoveryProfiles as profiles, valueObservations,
} from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { founderRead } from "@/modules/founder-read-projections";
import { AppError, assertUuid, requirePlatformAdmin, type Principal } from "@/modules/identity";
import type { DiscoveryPage, ValueObservation } from "./contracts";
import {
  assertNotFuture, beforeEvidence, effectiveObservationSql, evidencePage, evidencePlainText, evidenceRetractionReason,
  evidenceUtc, evidenceWriteError, observationSuccessorExists, parseEvidenceHistory, writeDiscoveryEvidence,
  expectedEvidenceStore, requireEvidenceStore, type EvidenceHistoryQuery,
} from "./evidence-support";
import {
  allowFields, discoveryDate, discoveryEnum, discoveryInstant, discoveryMeasurement, discoveryObject,
  invalid,
} from "./validation";

const operation = "discovery.observation";
const metricUnits = {
  order_entry_duration: "seconds",
  order_admin_duration: "seconds",
  lost_orders: "count",
  operational_errors: "count",
  tool_count: "count",
  manual_steps: "count",
  perceived_value: null,
} as const;
type Metric = keyof typeof metricUnits;
type Phase = (typeof discoveryPhase.enumValues)[number];
type Unit = "seconds" | "count";
type EvidenceSource = (typeof discoveryEvidenceSource.enumValues)[number];
type Admin = { userId: string };

const observationFields = [
  "metric", "phase", "numericValue", "unit", "qualitativeText", "periodStart", "periodEnd",
  "comparisonContext", "limitations", "source", "observedAt",
] as const;

type ParsedObservation = {
  metric: Metric;
  phase: Phase;
  numericValue: string | null;
  unit: Unit | null;
  qualitativeText: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  comparisonContext: string;
  limitations: string | null;
  source: EvidenceSource;
  observedAt: string;
};

type ParsedObservationPatch = Partial<ParsedObservation>;

export type ValueObservationHistoryItem = ValueObservation & { effective: boolean };

export type ValueComparison =
  | {
    comparable: true;
    metric: Metric;
    unit: Unit;
    baselineId: string;
    comparisonId: string;
    baselineValue: string;
    comparisonValue: string;
    absoluteDifference: string;
    signedDifference: string;
    direction: "increase" | "decrease" | "unchanged";
    percentageChange: string | null;
    percentageUnavailableReason: "zero_baseline" | null;
  }
  | { comparable: false; reason: string };

export async function createValueObservation(
  db: Database, actor: Principal | null, profileIdValue: unknown, payload: unknown,
) {
  requirePlatformAdmin(actor);
  const input = discoveryObject(payload);
  allowFields(input, ["operationKey", "expectedStoreId", "fields"]);
  const expectedStoreId = expectedEvidenceStore(input.expectedStoreId);
  const fields = parseObservationCreate(input.fields);
  return writeDiscoveryEvidence(db, actor, operation, input.operationKey, profileIdValue,
    { command: "create", expectedStoreId, fields }, async ({ tx, admin, now, profile }) => {
      requireEvidenceStore(profile, expectedStoreId);
      if (profile.archivedAt) throw new AppError("conflict", 409);
      assertNotFuture(fields.observedAt, now, "observedAt");
      const [row] = await tx.insert(valueObservations).values(
        insertObservation(fields, profile.id, profile.storeId, admin, now),
      ).returning({ id: valueObservations.id });
      return { evidenceId: row.id, supersedesId: null };
    }).catch(translateObservationError);
}

export async function correctValueObservation(
  db: Database, actor: Principal | null, profileIdValue: unknown, payload: unknown,
) {
  requirePlatformAdmin(actor);
  const input = discoveryObject(payload);
  allowFields(input, ["operationKey", "supersedesId", "fields"]);
  const supersedesId = assertUuid(input.supersedesId, "supersedesId");
  const patch = parseObservationPatch(input.fields);
  return writeDiscoveryEvidence(db, actor, operation, input.operationKey, profileIdValue,
    { command: "correct", supersedesId, fields: patch }, async ({ tx, admin, now, profile }) => {
      const predecessor = await loadObservationPredecessor(tx, profile.id, supersedesId);
      if (predecessor.retractionReason !== null) throw new AppError("conflict", 409);
      if ((await observationSuccessorExists(tx, predecessor.id)).length > 0) throw new AppError("conflict", 409);
      const merged = mergeObservation(predecessor, patch, now);
      const [row] = await tx.insert(valueObservations).values({
        ...insertObservation(merged, profile.id, predecessor.storeId, admin, now),
        supersedesId: predecessor.id,
      }).returning({ id: valueObservations.id });
      return { evidenceId: row.id, supersedesId: predecessor.id };
    }).catch(translateObservationError);
}

export async function retractValueObservation(
  db: Database, actor: Principal | null, profileIdValue: unknown, payload: unknown,
) {
  requirePlatformAdmin(actor);
  const input = discoveryObject(payload);
  allowFields(input, ["operationKey", "supersedesId", "retractionReason"]);
  const supersedesId = assertUuid(input.supersedesId, "supersedesId");
  const retractionReason = evidenceRetractionReason(input.retractionReason);
  return writeDiscoveryEvidence(db, actor, operation, input.operationKey, profileIdValue,
    { command: "retract", supersedesId, retractionReason }, async ({ tx, admin, now, profile }) => {
      const predecessor = await loadObservationPredecessor(tx, profile.id, supersedesId);
      if (predecessor.retractionReason !== null) throw new AppError("conflict", 409);
      if ((await observationSuccessorExists(tx, predecessor.id)).length > 0) throw new AppError("conflict", 409);
      const [row] = await tx.insert(valueObservations).values({
        profileId: profile.id,
        storeId: predecessor.storeId,
        metric: predecessor.metric,
        phase: predecessor.phase,
        numericValue: predecessor.numericValue,
        unit: predecessor.unit,
        qualitativeText: predecessor.qualitativeText,
        periodStart: predecessor.periodStart,
        periodEnd: predecessor.periodEnd,
        comparisonContext: predecessor.comparisonContext,
        limitations: predecessor.limitations,
        source: predecessor.source,
        observedAt: predecessor.observedAt,
        createdAt: now.toISOString(),
        createdBy: admin.userId,
        supersedesId: predecessor.id,
        retractionReason,
      }).returning({ id: valueObservations.id });
      return { evidenceId: row.id, supersedesId: predecessor.id };
    }).catch(translateObservationError);
}

export function listValueObservations(
  db: Database,
  sessionToken: string | undefined,
  profileIdValue: unknown,
  query: (EvidenceHistoryQuery & { metric?: Metric }) | URLSearchParams = {},
  comparison?: { selected?: readonly string[] },
): Promise<DiscoveryPage<ValueObservationHistoryItem>> {
  return founderRead(db, sessionToken, async (tx) => {
    const profileId = assertUuid(profileIdValue, "profileId");
    const { input, before, effectiveOnly, storeId, limit } = parseEvidenceHistory(query, ["metric"]);
    const metric = input.metric === undefined ? undefined
      : discoveryEnum(input.metric, "metric", discoveryMetric.enumValues);
    const selected = comparison?.selected?.map((id) => assertUuid(id, "observationId"));
    if (selected && (selected.length === 0 || selected.length > 2)) invalid("observationId");
    await requireProfile(tx, profileId);
    const effective = effectiveObservationSql();
    const rows = await tx.select({
      ...getTableColumns(valueObservations),
      observedAt: evidenceUtc(valueObservations.observedAt),
      effective,
    })
      .from(valueObservations)
      .where(and(
        eq(valueObservations.profileId, profileId),
        comparison ? isNotNull(valueObservations.numericValue) : undefined,
        selected ? inArray(valueObservations.id, selected) : undefined,
        metric ? eq(valueObservations.metric, metric) : undefined,
        storeId ? eq(valueObservations.storeId, storeId) : undefined,
        effectiveOnly ? effective : undefined,
        beforeEvidence(before, valueObservations.observedAt, valueObservations.id),
      ))
      .orderBy(desc(valueObservations.observedAt), desc(valueObservations.id))
      .limit(limit + 1);
    return evidencePage(rows, limit, ({ observedAt }) => observedAt);
  });
}

export function getValueComparison(
  db: Database, sessionToken: string | undefined, baselineIdValue: unknown, comparisonIdValue: unknown,
  profileIdValue?: string,
): Promise<ValueComparison> {
  return founderRead(db, sessionToken, async (tx) => {
    const baselineId = assertUuid(baselineIdValue, "baselineId");
    const comparisonId = assertUuid(comparisonIdValue, "comparisonId");
    const effective = effectiveObservationSql();
    const rows = await tx.select({ ...getTableColumns(valueObservations), effective })
      .from(valueObservations)
      .where(and(
        inArray(valueObservations.id, [baselineId, comparisonId]),
        profileIdValue === undefined ? undefined : eq(valueObservations.profileId, assertUuid(profileIdValue, "profileId")),
      ));
    const baseline = rows.find(({ id }) => id === baselineId);
    const comparison = rows.find(({ id }) => id === comparisonId);
    if (!baseline || !comparison) throw new AppError("not_found", 404);
    if (!baseline.effective || !comparison.effective) return { comparable: false, reason: "not_effective" };
    return compareValueObservations(baseline, comparison);
  });
}

/** Pure exact comparison. Callers must supply effective rows for a durable result. */
export function compareValueObservations(
  baseline: ValueObservation, comparison: ValueObservation,
): ValueComparison {
  if (baseline.retractionReason !== null || comparison.retractionReason !== null) {
    return { comparable: false, reason: "retracted" };
  }
  if (baseline.profileId !== comparison.profileId) return { comparable: false, reason: "different_profile" };
  if (baseline.storeId !== comparison.storeId) return { comparable: false, reason: "different_store" };
  if (baseline.metric !== comparison.metric) return { comparable: false, reason: "different_metric" };
  if (baseline.metric === "perceived_value") return { comparable: false, reason: "qualitative_metric" };
  if (!baseline.unit || !comparison.unit) return { comparable: false, reason: "missing_unit" };
  if (baseline.unit !== comparison.unit) return { comparable: false, reason: "different_unit" };
  if (!baseline.numericValue || !comparison.numericValue) return { comparable: false, reason: "missing_numeric_value" };
  if (baseline.comparisonContext !== comparison.comparisonContext) {
    return { comparable: false, reason: "different_comparison_context" };
  }
  if (periodSpan(baseline) !== periodSpan(comparison)) {
    return { comparable: false, reason: "different_period" };
  }
  if (baseline.phase !== "before" || comparison.phase === "before") {
    return { comparable: false, reason: "invalid_phases" };
  }

  const numericPattern = baseline.unit === "seconds"
    ? /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/
    : /^(?:0|[1-9]\d{0,8})$/;
  if (!numericPattern.test(baseline.numericValue) || !numericPattern.test(comparison.numericValue)) {
    return { comparable: false, reason: "invalid_numeric_value" };
  }
  const scale = baseline.unit === "seconds" ? 1000n : 1n;
  const baselineScaled = toScaled(baseline.numericValue, scale);
  const comparisonScaled = toScaled(comparison.numericValue, scale);
  const signed = comparisonScaled - baselineScaled;
  const absolute = signed < 0n ? -signed : signed;
  const percentage = baselineScaled > 0n ? divideRound(signed * 10_000n, baselineScaled) : null;
  return {
    comparable: true,
    metric: baseline.metric as Metric,
    unit: baseline.unit,
    baselineId: baseline.id,
    comparisonId: comparison.id,
    baselineValue: formatScaled(baselineScaled, scale),
    comparisonValue: formatScaled(comparisonScaled, scale),
    absoluteDifference: formatScaled(absolute, scale),
    signedDifference: formatScaled(signed, scale),
    direction: signed > 0n ? "increase" : signed < 0n ? "decrease" : "unchanged",
    percentageChange: percentage === null ? null : formatScaled(percentage, 100n),
    percentageUnavailableReason: percentage === null ? "zero_baseline" : null,
  };
}

function periodSpan({ periodStart, periodEnd }: ValueObservation): number | null {
  return periodStart && periodEnd
    ? Date.parse(`${periodEnd}T00:00:00Z`) - Date.parse(`${periodStart}T00:00:00Z`)
    : null;
}

function parseObservationCreate(value: unknown): ParsedObservation {
  const fields = discoveryObject(value);
  allowFields(fields, observationFields);
  const metric = discoveryEnum(fields.metric, "metric", discoveryMetric.enumValues) as Metric;
  const phase = discoveryEnum(fields.phase, "phase", discoveryPhase.enumValues);
  const source = discoveryEnum(fields.source, "source", discoveryEvidenceSource.enumValues);
  const observedAt = discoveryInstant(fields.observedAt, "observedAt");
  const comparisonContext = evidencePlainText(fields.comparisonContext, "comparisonContext", 500);
  const limitations = fields.limitations === undefined || fields.limitations === null
    ? null : evidencePlainText(fields.limitations, "limitations", 500);
  const period = parsePeriod(fields);
  const expectedUnit = metricUnits[metric];
  let numericValue: string | null = null;
  let unit: Unit | null = null;
  let qualitativeText: string | null = null;

  if (expectedUnit === null) {
    requireAbsent(fields.numericValue, "numericValue");
    requireAbsent(fields.unit, "unit");
    qualitativeText = evidencePlainText(fields.qualitativeText, "qualitativeText", 1000);
  } else {
    requireAbsent(fields.qualitativeText, "qualitativeText");
    if (fields.unit !== undefined && fields.unit !== null && fields.unit !== expectedUnit) invalid("unit");
    numericValue = discoveryMeasurement(fields.numericValue, expectedUnit);
    unit = expectedUnit;
  }

  return {
    metric, phase, numericValue, unit, qualitativeText, periodStart: period.start, periodEnd: period.end,
    comparisonContext, limitations, source, observedAt,
  };
}

function parseObservationPatch(value: unknown): ParsedObservationPatch {
  const fields = discoveryObject(value);
  allowFields(fields, observationFields);
  const patch: ParsedObservationPatch = {};
  if (Object.hasOwn(fields, "metric")) {
    patch.metric = discoveryEnum(fields.metric, "metric", discoveryMetric.enumValues) as Metric;
  }
  if (Object.hasOwn(fields, "phase")) {
    patch.phase = discoveryEnum(fields.phase, "phase", discoveryPhase.enumValues);
  }
  if (Object.hasOwn(fields, "numericValue")) {
    if (fields.numericValue !== null
      && (typeof fields.numericValue !== "string"
        || !/^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(fields.numericValue))) invalid("numericValue");
    patch.numericValue = fields.numericValue as string | null;
  }
  if (Object.hasOwn(fields, "unit")) {
    if (fields.unit !== null && fields.unit !== "seconds" && fields.unit !== "count") invalid("unit");
    patch.unit = fields.unit as Unit | null;
  }
  if (Object.hasOwn(fields, "qualitativeText")) {
    patch.qualitativeText = fields.qualitativeText === null ? null
      : evidencePlainText(fields.qualitativeText, "qualitativeText", 1000);
  }
  if (Object.hasOwn(fields, "periodStart") || Object.hasOwn(fields, "periodEnd")) {
    const period = parsePeriod(fields);
    patch.periodStart = period.start;
    patch.periodEnd = period.end;
  }
  if (Object.hasOwn(fields, "comparisonContext")) {
    patch.comparisonContext = evidencePlainText(fields.comparisonContext, "comparisonContext", 500);
  }
  if (Object.hasOwn(fields, "limitations")) {
    patch.limitations = fields.limitations === null ? null : evidencePlainText(fields.limitations, "limitations", 500);
  }
  if (Object.hasOwn(fields, "source")) {
    patch.source = discoveryEnum(fields.source, "source", discoveryEvidenceSource.enumValues);
  }
  if (Object.hasOwn(fields, "observedAt")) {
    patch.observedAt = discoveryInstant(fields.observedAt, "observedAt");
  }
  if (Object.keys(patch).length === 0) invalid("fields");
  return patch;
}

function parsePeriod(fields: Record<string, unknown>): { start: string | null; end: string | null } {
  const start = fields.periodStart;
  const end = fields.periodEnd;
  if ((start === undefined) !== (end === undefined)) invalid("periodStart");
  if (start === undefined || start === null || end === null) {
    if (start === null && end === null) return { start: null, end: null };
    if (start === undefined && end === undefined) return { start: null, end: null };
    invalid("periodStart");
  }
  const parsedStart = discoveryDate(start, "periodStart");
  const parsedEnd = discoveryDate(end, "periodEnd");
  if (parsedStart > parsedEnd) invalid("periodEnd");
  return { start: parsedStart, end: parsedEnd };
}

function requireAbsent(value: unknown, field: string) {
  if (value !== undefined && value !== null) invalid(field);
}

function mergeObservation(
  predecessor: ValueObservation, patch: ParsedObservationPatch, now: Date,
): ParsedObservation {
  const metric = predecessor.metric as Metric;
  if (patch.metric !== undefined && patch.metric !== metric) invalid("metric");
  if (patch.phase !== undefined && patch.phase !== predecessor.phase) invalid("phase");
  const expectedUnit = metricUnits[metric];
  if (expectedUnit === null) {
    if (patch.numericValue !== undefined && patch.numericValue !== null) invalid("numericValue");
    if (patch.unit !== undefined && patch.unit !== null) invalid("unit");
  } else {
    if (patch.qualitativeText !== undefined && patch.qualitativeText !== null) invalid("qualitativeText");
    if (patch.unit !== undefined && patch.unit !== null && patch.unit !== expectedUnit) invalid("unit");
  }
  const unit = expectedUnit;
  const numericValue = patch.numericValue !== undefined ? patch.numericValue : predecessor.numericValue;
  const qualitativeText = patch.qualitativeText !== undefined ? patch.qualitativeText : predecessor.qualitativeText;
  const merged: ParsedObservation = {
    metric,
    phase: predecessor.phase,
    numericValue: expectedUnit === null ? null : numericValue,
    unit,
    qualitativeText: expectedUnit === null ? qualitativeText : null,
    periodStart: patch.periodStart !== undefined ? patch.periodStart : predecessor.periodStart,
    periodEnd: patch.periodEnd !== undefined ? patch.periodEnd : predecessor.periodEnd,
    comparisonContext: patch.comparisonContext ?? predecessor.comparisonContext,
    limitations: patch.limitations !== undefined ? patch.limitations : predecessor.limitations,
    source: patch.source ?? predecessor.source,
    observedAt: patch.observedAt ?? predecessor.observedAt,
  };
  if (merged.periodStart !== null && merged.periodEnd !== null && merged.periodStart > merged.periodEnd) {
    invalid("periodEnd");
  }
  if (expectedUnit === null) {
    if (merged.numericValue !== null || merged.unit !== null) invalid("numericValue");
    if (!merged.qualitativeText) invalid("qualitativeText");
  } else {
    if (!merged.numericValue) invalid("numericValue");
    if (merged.unit !== expectedUnit) invalid("unit");
    merged.numericValue = discoveryMeasurement(merged.numericValue, expectedUnit);
    if (merged.qualitativeText !== null) invalid("qualitativeText");
  }
  assertNotFuture(merged.observedAt, now, "observedAt");
  return merged;
}

function insertObservation(
  fields: ParsedObservation, profileId: string, storeId: string | null, admin: Admin, now: Date,
): typeof valueObservations.$inferInsert {
  return {
    profileId,
    storeId,
    metric: fields.metric,
    phase: fields.phase,
    numericValue: fields.numericValue,
    unit: fields.unit,
    qualitativeText: fields.qualitativeText,
    periodStart: fields.periodStart,
    periodEnd: fields.periodEnd,
    comparisonContext: fields.comparisonContext,
    limitations: fields.limitations,
    source: fields.source,
    observedAt: fields.observedAt,
    createdAt: now.toISOString(),
    createdBy: admin.userId,
  };
}

async function loadObservationPredecessor(
  tx: Transaction, profileId: string, id: string,
): Promise<ValueObservation> {
  const [predecessor] = await tx.select({
    ...getTableColumns(valueObservations), observedAt: evidenceUtc(valueObservations.observedAt),
  }).from(valueObservations)
    .where(and(eq(valueObservations.id, id), eq(valueObservations.profileId, profileId)));
  if (!predecessor) throw new AppError("not_found", 404);
  return predecessor;
}

async function requireProfile(tx: Transaction, profileId: string) {
  const [profile] = await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, profileId));
  if (!profile) throw new AppError("not_found", 404);
}

function scaleDigits(scale: bigint): number {
  return scale === 1n ? 0 : scale.toString().length - 1;
}

function toScaled(value: string, scale: bigint): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * scale + BigInt(fraction.padEnd(scaleDigits(scale), "0"));
}

function formatScaled(value: bigint, scale: bigint): string {
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  const whole = absolute / scale;
  const fraction = absolute % scale;
  if (fraction === 0n) return `${sign}${whole}`;
  return `${sign}${whole}.${fraction.toString().padStart(scaleDigits(scale), "0").replace(/0+$/, "")}`;
}

function divideRound(numerator: bigint, denominator: bigint): bigint {
  const sign = numerator < 0n ? -1n : 1n;
  const absolute = numerator < 0n ? -numerator : numerator;
  const quotient = absolute / denominator;
  const remainder = absolute % denominator;
  return sign * (remainder * 2n >= denominator ? quotient + 1n : quotient);
}

function translateObservationError(error: unknown): never {
  evidenceWriteError(error);
}
