import "server-only";

import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { commercialEvidence, discoveryProfiles } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { founderRead } from "@/modules/founder-read-projections";
import { AppError, assertUuid, lockAdminSession, requirePlatformAdmin, type Principal } from "@/modules/identity";
import { findOperation, recordOperation } from "@/modules/operations";
import { isCheckViolation, isUniqueViolation } from "@/shared/postgres-errors";
import { lockDiscoveryProfile, lockDiscoveryWrite, requireDiscoveryRevision } from "./authorization";
import {
  canonicalCommercialDigest,
  type CommercialCurrency,
  type CommercialRecordType,
  parseCorrectionEnvelope,
  parseCorrectionForType,
  parseOfferPayload,
  parsePaymentPayload,
  parseRenewalPayload,
  parseResponsePayload,
  parseRetractionPayload,
} from "./commercial-validation";
import type { CommercialEvidence, CommercialResponseStatus, DiscoveryPage } from "./contracts";
import { allowFields, discoveryEnum, discoveryInstant, discoveryInt, discoveryObject, invalid } from "./validation";

const COMMERCIAL_OPERATION = "discovery.commercial";
const recordTypes = ["offer", "response", "payment", "renewal"] as const;
const MAX_SUMMARY_ROWS = 500;

type Admin = ReturnType<typeof requirePlatformAdmin>;

export type CommercialMutationResult = {
  profileId: string;
  evidenceId: string;
  recordType: CommercialRecordType;
  replayed: boolean;
};

export type CommercialOfferSummary = CommercialEvidence & {
  recordType: "offer";
  responseStatus: CommercialResponseStatus;
  latestResponse: CommercialEvidence | null;
};

export type CurrencyTotals = Record<CommercialCurrency, number>;

export type CommercialEvidenceSummary = {
  profileId: string;
  currentStoreId: string | null;
  profileResponseStatus: CommercialResponseStatus;
  hasEffectiveOffer: boolean;
  hasAcceptedOffer: boolean;
  hasRecordedPayment: boolean;
  hasRecordedRenewal: boolean;
  offeredTotalsByCurrency: CurrencyTotals;
  paidTotalsByCurrency: CurrencyTotals;
  renewedTotalsByCurrency: CurrencyTotals;
  offers: CommercialOfferSummary[];
  responses: CommercialEvidence[];
  payments: CommercialEvidence[];
  renewals: CommercialEvidence[];
};

export type CommercialHistoryItem = CommercialEvidence & {
  effective: boolean;
  isRetraction: boolean;
  isSuperseded: boolean;
};

export type CommercialListQuery = {
  limit?: number;
  cursor?: string;
  recordType?: CommercialRecordType;
  offerId?: string;
  effectiveOnly?: boolean;
};

const utc = (column: AnyPgColumn) =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const evidenceSelect = {
  id: commercialEvidence.id,
  profileId: commercialEvidence.profileId,
  storeId: commercialEvidence.storeId,
  recordType: commercialEvidence.recordType,
  offerId: commercialEvidence.offerId,
  amountMinor: commercialEvidence.amountMinor,
  currency: commercialEvidence.currency,
  billingInterval: commercialEvidence.billingInterval,
  offerTerms: commercialEvidence.offerTerms,
  responseState: commercialEvidence.responseState,
  source: commercialEvidence.source,
  reference: commercialEvidence.reference,
  notes: commercialEvidence.notes,
  observedAt: utc(commercialEvidence.observedAt),
  createdAt: utc(commercialEvidence.createdAt),
  createdBy: commercialEvidence.createdBy,
  supersedesId: commercialEvidence.supersedesId,
  retractionReason: commercialEvidence.retractionReason,
};

function hasSuccessorSql() {
  return sql<boolean>`exists (select 1 from commercial_evidence s where s.supersedes_id = ${commercialEvidence.id})`;
}

function isEffectivePredicate() {
  return and(
    isNull(commercialEvidence.retractionReason),
    sql`not exists (select 1 from commercial_evidence s where s.supersedes_id = ${commercialEvidence.id})`,
  );
}

export async function recordCommercialOffer(
  db: Database,
  actor: Principal | null,
  profileIdValue: unknown,
  payload: unknown,
): Promise<CommercialMutationResult> {
  const admin = requirePlatformAdmin(actor);
  const profileId = assertUuid(profileIdValue, "profileId");
  const { operationKey, expectedRevision, fields } = parseOfferPayload(payload);
  const digest = canonicalCommercialDigest("offer", profileId, expectedRevision, fields);
  return executeCommercialWrite(db, admin, {
    profileId,
    operationKey,
    expectedRevision,
    digest,
    fresh: false,
    auditAction: "discovery.commercial.offer",
    execute: async (tx, locked, now) => {
      return insertCommercialRow(tx, {
        profileId,
        storeId: locked.storeId,
        recordType: "offer",
        offerId: null,
        amountMinor: fields.amountMinor,
        currency: fields.currency,
        billingInterval: fields.billingInterval,
        offerTerms: fields.offerTerms,
        responseState: null,
        source: fields.source,
        reference: fields.reference,
        notes: fields.notes,
        observedAt: fields.observedAt,
        createdAt: now.toISOString(),
        createdBy: admin.userId,
        supersedesId: null,
        retractionReason: null,
      });
    },
  });
}

export async function recordCommercialResponse(
  db: Database,
  actor: Principal | null,
  profileIdValue: unknown,
  payload: unknown,
): Promise<CommercialMutationResult> {
  const admin = requirePlatformAdmin(actor);
  const profileId = assertUuid(profileIdValue, "profileId");
  const { operationKey, expectedRevision, fields } = parseResponsePayload(payload);
  const digest = canonicalCommercialDigest("response", profileId, expectedRevision, fields);
  return executeCommercialWrite(db, admin, {
    profileId,
    operationKey,
    expectedRevision,
    digest,
    fresh: false,
    auditAction: "discovery.commercial.response",
    execute: async (tx, locked, now) => {
      await assertEligibleOffer(tx, profileId, locked.storeId, fields.offerId);
      return insertCommercialRow(tx, {
        profileId,
        storeId: locked.storeId,
        recordType: "response",
        offerId: fields.offerId,
        amountMinor: null,
        currency: null,
        billingInterval: null,
        offerTerms: null,
        responseState: fields.responseState,
        source: fields.source,
        reference: fields.reference,
        notes: fields.notes,
        observedAt: fields.observedAt,
        createdAt: now.toISOString(),
        createdBy: admin.userId,
        supersedesId: null,
        retractionReason: null,
      });
    },
  });
}

export async function recordCommercialPayment(
  db: Database,
  actor: Principal | null,
  profileIdValue: unknown,
  payload: unknown,
): Promise<CommercialMutationResult> {
  const admin = requirePlatformAdmin(actor);
  const profileId = assertUuid(profileIdValue, "profileId");
  const { operationKey, expectedRevision, fields } = parsePaymentPayload(payload);
  const digest = canonicalCommercialDigest("payment", profileId, expectedRevision, fields);
  return executeCommercialWrite(db, admin, {
    profileId,
    operationKey,
    expectedRevision,
    digest,
    fresh: true,
    auditAction: "discovery.commercial.payment",
    execute: async (tx, locked, now) => {
      await assertEligibleOffer(tx, profileId, locked.storeId, fields.offerId);
      return insertCommercialRow(tx, {
        profileId,
        storeId: locked.storeId,
        recordType: "payment",
        offerId: fields.offerId,
        amountMinor: fields.amountMinor,
        currency: fields.currency,
        billingInterval: null,
        offerTerms: null,
        responseState: null,
        source: fields.source,
        reference: fields.reference,
        notes: fields.notes,
        observedAt: fields.observedAt,
        createdAt: now.toISOString(),
        createdBy: admin.userId,
        supersedesId: null,
        retractionReason: null,
      });
    },
  });
}

export async function recordCommercialRenewal(
  db: Database,
  actor: Principal | null,
  profileIdValue: unknown,
  payload: unknown,
): Promise<CommercialMutationResult> {
  const admin = requirePlatformAdmin(actor);
  const profileId = assertUuid(profileIdValue, "profileId");
  const { operationKey, expectedRevision, fields } = parseRenewalPayload(payload);
  const digest = canonicalCommercialDigest("renewal", profileId, expectedRevision, fields);
  return executeCommercialWrite(db, admin, {
    profileId,
    operationKey,
    expectedRevision,
    digest,
    fresh: true,
    auditAction: "discovery.commercial.renewal",
    execute: async (tx, locked, now) => {
      await assertEligibleOffer(tx, profileId, locked.storeId, fields.offerId);
      return insertCommercialRow(tx, {
        profileId,
        storeId: locked.storeId,
        recordType: "renewal",
        offerId: fields.offerId,
        amountMinor: fields.amountMinor,
        currency: fields.currency,
        billingInterval: fields.billingInterval,
        offerTerms: null,
        responseState: null,
        source: fields.source,
        reference: fields.reference,
        notes: fields.notes,
        observedAt: fields.observedAt,
        createdAt: now.toISOString(),
        createdBy: admin.userId,
        supersedesId: null,
        retractionReason: null,
      });
    },
  });
}

export async function correctCommercialEvidence(
  db: Database,
  actor: Principal | null,
  profileIdValue: unknown,
  payload: unknown,
): Promise<CommercialMutationResult> {
  const admin = requirePlatformAdmin(actor);
  const profileId = assertUuid(profileIdValue, "profileId");
  const { operationKey, supersedesId, expectedRevision, input, common } = parseCorrectionEnvelope(payload);
  const digestBody: Record<string, unknown> = { supersedesId, ...common };
  for (const key of ["amountMinor", "currency", "billingInterval", "offerTerms", "responseState"] as const) {
    if (input[key] !== undefined) digestBody[key] = input[key];
  }
  const digest = canonicalCommercialDigest("correct", profileId, expectedRevision, digestBody);
  return executeCommercialWrite(db, admin, {
    profileId,
    operationKey,
    expectedRevision,
    digest,
    fresh: true,
    auditAction: "discovery.commercial.correct",
    execute: async (tx, _locked, now) => {
      const predecessor = await lockAndValidatePredecessor(tx, profileId, supersedesId);
      const parsed = parseCorrectionForType(predecessor.recordType, input, common);
      return insertCommercialRow(tx, {
        profileId: predecessor.profileId,
        storeId: predecessor.storeId,
        recordType: predecessor.recordType,
        offerId: predecessor.offerId,
        amountMinor: "amountMinor" in parsed ? parsed.amountMinor : null,
        currency: "currency" in parsed ? parsed.currency : null,
        billingInterval: "billingInterval" in parsed ? parsed.billingInterval : null,
        offerTerms: "offerTerms" in parsed ? parsed.offerTerms : null,
        responseState: "responseState" in parsed ? parsed.responseState : null,
        source: parsed.source,
        reference: parsed.reference,
        notes: parsed.notes,
        observedAt: parsed.observedAt,
        createdAt: now.toISOString(),
        createdBy: admin.userId,
        supersedesId: predecessor.id,
        retractionReason: null,
      });
    },
  });
}

export async function retractCommercialEvidence(
  db: Database,
  actor: Principal | null,
  profileIdValue: unknown,
  payload: unknown,
): Promise<CommercialMutationResult> {
  const admin = requirePlatformAdmin(actor);
  const profileId = assertUuid(profileIdValue, "profileId");
  const { operationKey, supersedesId, expectedRevision, retractionReason } = parseRetractionPayload(payload);
  const digest = canonicalCommercialDigest("retract", profileId, expectedRevision, {
    supersedesId,
    retractionReason,
  });
  return executeCommercialWrite(db, admin, {
    profileId,
    operationKey,
    expectedRevision,
    digest,
    fresh: true,
    auditAction: "discovery.commercial.correct",
    execute: async (tx, _locked, now) => {
      const predecessor = await lockAndValidatePredecessor(tx, profileId, supersedesId);
      if (predecessor.recordType === "offer") {
        await assertNoEffectiveOfferDependents(tx, profileId, predecessor.id);
      }
      return insertCommercialRow(tx, {
        profileId: predecessor.profileId,
        storeId: predecessor.storeId,
        recordType: predecessor.recordType,
        offerId: predecessor.offerId,
        amountMinor: predecessor.amountMinor,
        currency: predecessor.currency,
        billingInterval: predecessor.billingInterval,
        offerTerms: predecessor.offerTerms,
        responseState: predecessor.responseState,
        source: predecessor.source,
        reference: predecessor.reference,
        notes: predecessor.notes,
        observedAt: predecessor.observedAt,
        createdAt: now.toISOString(),
        createdBy: admin.userId,
        supersedesId: predecessor.id,
        retractionReason,
      });
    },
  });
}

type LockedProfile = NonNullable<Awaited<ReturnType<typeof lockDiscoveryProfile>>>;

async function executeCommercialWrite(
  db: Database,
  admin: Admin,
  params: {
    profileId: string;
    operationKey: string;
    expectedRevision: number | undefined;
    digest: string;
    fresh: boolean;
    auditAction:
      | "discovery.commercial.offer"
      | "discovery.commercial.response"
      | "discovery.commercial.payment"
      | "discovery.commercial.renewal"
      | "discovery.commercial.correct";
    execute: (tx: Transaction, locked: LockedProfile, now: Date) => Promise<{ id: string; recordType: CommercialRecordType }>;
  },
): Promise<CommercialMutationResult> {
  const { profileId, operationKey, expectedRevision, digest, fresh, auditAction, execute } = params;
  return db.transaction(async (tx) => {
    await lockDiscoveryWrite(tx, admin, COMMERCIAL_OPERATION, operationKey, fresh);
    const replay = await findOperation(tx, admin.userId, COMMERCIAL_OPERATION, operationKey);
    if (replay) {
      if (
        replay.digest !== digest
        || typeof replay.profileId !== "string"
        || typeof replay.evidenceId !== "string"
        || !isRecordType(replay.recordType)
      ) {
        throw new AppError("conflict", 409);
      }
      return {
        profileId: replay.profileId,
        evidenceId: replay.evidenceId,
        recordType: replay.recordType,
        replayed: true,
      };
    }

    const locked = await lockDiscoveryProfile(tx, profileId);
    const { now } = await lockAdminSession(tx, admin, fresh);
    if (!locked) throw new AppError("not_found", 404);
    if (expectedRevision !== undefined) {
      requireDiscoveryRevision(locked, expectedRevision);
    }
    if (locked.archivedAt) throw new AppError("conflict", 409);

    const inserted = await execute(tx, locked, now);
    await appendAdministrativeAudit(tx, {
      actorUserId: admin.userId,
      action: auditAction,
      targetId: profileId,
      discoveryEvidenceId: inserted.id,
      operationId: operationKey,
      outcome: "succeeded",
      reason: "operator_request",
    });
    await recordOperation(
      tx,
      admin.userId,
      COMMERCIAL_OPERATION,
      operationKey,
      { digest, profileId, evidenceId: inserted.id, recordType: inserted.recordType },
      now,
    );
    await lockAdminSession(tx, admin, fresh);

    return {
      profileId,
      evidenceId: inserted.id,
      recordType: inserted.recordType,
      replayed: false,
    };
  });
}

function isRecordType(value: unknown): value is CommercialRecordType {
  return typeof value === "string" && (recordTypes as readonly string[]).includes(value);
}

async function assertEligibleOffer(
  tx: Transaction,
  profileId: string,
  currentStoreId: string | null,
  offerId: string,
) {
  const [offer] = await tx
    .select({
      id: commercialEvidence.id,
      storeId: commercialEvidence.storeId,
      recordType: commercialEvidence.recordType,
      retractionReason: commercialEvidence.retractionReason,
      hasSuccessor: hasSuccessorSql(),
    })
    .from(commercialEvidence)
    .where(and(eq(commercialEvidence.id, offerId), eq(commercialEvidence.profileId, profileId)))
    .for("share");

  if (!offer) throw new AppError("not_found", 404);
  if (offer.recordType !== "offer") invalid("offerId");
  if (offer.retractionReason !== null || offer.hasSuccessor) throw new AppError("conflict", 409);
  if (offer.storeId !== currentStoreId) throw new AppError("conflict", 409);
  return offer;
}

async function lockAndValidatePredecessor(tx: Transaction, profileId: string, supersedesId: string) {
  const [predecessor] = await tx
    .select()
    .from(commercialEvidence)
    .where(and(eq(commercialEvidence.id, supersedesId), eq(commercialEvidence.profileId, profileId)))
    .for("share");

  if (!predecessor) throw new AppError("not_found", 404);
  if (predecessor.retractionReason !== null) throw new AppError("conflict", 409);

  const [successor] = await tx
    .select({ id: commercialEvidence.id })
    .from(commercialEvidence)
    .where(eq(commercialEvidence.supersedesId, predecessor.id))
    .limit(1);
  if (successor) throw new AppError("conflict", 409);

  return predecessor;
}

async function assertNoEffectiveOfferDependents(tx: Transaction, profileId: string, offerId: string) {
  // Collect this offer and any prior offer versions in its supersession chain
  // so correcting an offer cannot bypass the dependent check before retracting.
  const offerIds: string[] = [offerId];
  let cursorId: string | null = offerId;
  for (let depth = 0; depth < 100 && cursorId !== null; depth++) {
    const [row] = await tx
      .select({ supersedesId: commercialEvidence.supersedesId })
      .from(commercialEvidence)
      .where(and(eq(commercialEvidence.id, cursorId), eq(commercialEvidence.profileId, profileId)));
    if (!row?.supersedesId) break;
    offerIds.push(row.supersedesId);
    cursorId = row.supersedesId;
  }

  const [dependent] = await tx
    .select({ id: commercialEvidence.id })
    .from(commercialEvidence)
    .where(
      and(
        eq(commercialEvidence.profileId, profileId),
        inArray(commercialEvidence.offerId, offerIds),
        inArray(commercialEvidence.recordType, ["response", "payment", "renewal"]),
        isEffectivePredicate(),
      ),
    )
    .limit(1);

  if (dependent) throw new AppError("conflict", 409);
}

async function insertCommercialRow(
  tx: Transaction,
  values: typeof commercialEvidence.$inferInsert,
): Promise<{ id: string; recordType: CommercialRecordType }> {
  try {
    const [inserted] = await tx
      .insert(commercialEvidence)
      .values(values)
      .returning({ id: commercialEvidence.id, recordType: commercialEvidence.recordType });
    return inserted;
  } catch (error) {
    if (isUniqueViolation(error)) throw new AppError("conflict", 409);
    if (isCheckViolation(error)) invalid();
    throw error;
  }
}

export function getCommercialEvidenceSummary(
  db: Database,
  sessionToken: string | undefined,
  profileIdValue: unknown,
): Promise<CommercialEvidenceSummary> {
  return founderRead(db, sessionToken, async (tx) => {
    const profileId = assertUuid(profileIdValue, "profileId");
    const [profile] = await tx
      .select({ id: discoveryProfiles.id, storeId: discoveryProfiles.storeId })
      .from(discoveryProfiles)
      .where(eq(discoveryProfiles.id, profileId))
      .limit(1);
    if (!profile) throw new AppError("not_found", 404);

    const effectiveRows = await tx
      .select(evidenceSelect)
      .from(commercialEvidence)
      .where(and(eq(commercialEvidence.profileId, profileId), isEffectivePredicate()))
      .orderBy(desc(commercialEvidence.observedAt), desc(commercialEvidence.createdAt), desc(commercialEvidence.id))
      .limit(MAX_SUMMARY_ROWS);

    const offersRaw: CommercialEvidence[] = [];
    const responses: CommercialEvidence[] = [];
    const payments: CommercialEvidence[] = [];
    const renewals: CommercialEvidence[] = [];

    for (const row of effectiveRows) {
      switch (row.recordType) {
        case "offer":
          offersRaw.push(row);
          break;
        case "response":
          responses.push(row);
          break;
        case "payment":
          payments.push(row);
          break;
        case "renewal":
          renewals.push(row);
          break;
      }
    }

    const latestResponseByOffer = new Map<string, CommercialEvidence>();
    for (const resp of responses) {
      if (resp.offerId && !latestResponseByOffer.has(resp.offerId)) {
        latestResponseByOffer.set(resp.offerId, resp);
      }
    }

    const offers: CommercialOfferSummary[] = offersRaw.map((offer) => {
      const latestResponse = latestResponseByOffer.get(offer.id) ?? null;
      const responseStatus: CommercialResponseStatus = latestResponse?.responseState ?? "unknown";
      return {
        ...offer,
        recordType: "offer",
        responseStatus,
        latestResponse,
      };
    });

    const latestResponse = responses[0] ?? null;
    const profileResponseStatus: CommercialResponseStatus = offers.length === 0
      ? "not_asked"
      : latestResponse?.responseState ?? "unknown";

    return {
      profileId,
      currentStoreId: profile.storeId,
      profileResponseStatus,
      hasEffectiveOffer: offers.length > 0,
      hasAcceptedOffer: responses.some((r) => r.responseState === "accepted"),
      hasRecordedPayment: payments.length > 0,
      hasRecordedRenewal: renewals.length > 0,
      offeredTotalsByCurrency: sumByCurrency(offersRaw),
      paidTotalsByCurrency: sumByCurrency(payments),
      renewedTotalsByCurrency: sumByCurrency(renewals),
      offers,
      responses,
      payments,
      renewals,
    };
  });
}

function sumByCurrency(rows: readonly CommercialEvidence[]): CurrencyTotals {
  const totals: CurrencyTotals = { EGP: 0, SAR: 0 };
  for (const row of rows) {
    if (row.amountMinor !== null && row.currency !== null) {
      totals[row.currency] += row.amountMinor;
    }
  }
  return totals;
}

export function listCommercialEvidence(
  db: Database,
  sessionToken: string | undefined,
  profileIdValue: unknown,
  query: CommercialListQuery | URLSearchParams = {},
): Promise<DiscoveryPage<CommercialHistoryItem>> {
  return founderRead(db, sessionToken, async (tx) => {
    const profileId = assertUuid(profileIdValue, "profileId");
    const [profile] = await tx
      .select({ id: discoveryProfiles.id })
      .from(discoveryProfiles)
      .where(eq(discoveryProfiles.id, profileId))
      .limit(1);
    if (!profile) throw new AppError("not_found", 404);

    let input: Record<string, unknown>;
    if (query instanceof URLSearchParams) {
      input = Object.create(null) as Record<string, unknown>;
      for (const [key, entry] of query) {
        if (Object.hasOwn(input, key) || !["limit", "cursor", "recordType", "offerId", "effectiveOnly"].includes(key)) {
          invalid();
        }
        input[key] = entry;
      }
    } else {
      input = discoveryObject(query);
      allowFields(input, ["limit", "cursor", "recordType", "offerId", "effectiveOnly"]);
    }

    const limit = input.limit === undefined
      ? 20
      : discoveryInt(
          typeof input.limit === "string" && /^\d{1,2}$/.test(input.limit) ? Number(input.limit) : input.limit,
          "limit",
          1,
          50,
        );

    let cursor: { observedAt: string; id: string } | undefined;
    if (input.cursor !== undefined) {
      if (typeof input.cursor !== "string" || input.cursor.length !== 64 || input.cursor[27] !== ".") {
        invalid("cursor");
      }
      cursor = {
        observedAt: discoveryInstant(input.cursor.slice(0, 27), "cursor"),
        id: assertUuid(input.cursor.slice(28), "cursor"),
      };
    }

    const recordType = input.recordType === undefined
      ? undefined
      : discoveryEnum(input.recordType, "recordType", recordTypes);
    const offerId = input.offerId === undefined ? undefined : assertUuid(input.offerId, "offerId");
    let effectiveOnly = false;
    if (input.effectiveOnly !== undefined) {
      if (typeof input.effectiveOnly === "boolean") {
        effectiveOnly = input.effectiveOnly;
      } else if (input.effectiveOnly === "true" || input.effectiveOnly === "false") {
        effectiveOnly = input.effectiveOnly === "true";
      } else {
        invalid("effectiveOnly");
      }
    }

    const rows = await tx
      .select({
        ...evidenceSelect,
        isSuperseded: hasSuccessorSql(),
      })
      .from(commercialEvidence)
      .where(
        and(
          eq(commercialEvidence.profileId, profileId),
          effectiveOnly ? isEffectivePredicate() : undefined,
          recordType ? eq(commercialEvidence.recordType, recordType) : undefined,
          offerId ? eq(commercialEvidence.offerId, offerId) : undefined,
          cursor
            ? sql`(${commercialEvidence.observedAt}, ${commercialEvidence.id}) < (${cursor.observedAt}::timestamptz, ${cursor.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(commercialEvidence.observedAt), desc(commercialEvidence.id))
      .limit(limit + 1);

    const items: CommercialHistoryItem[] = rows.slice(0, limit).map((row) => {
      const isRetraction = row.retractionReason !== null;
      const effective = !isRetraction && !row.isSuperseded;
      return {
        ...row,
        effective,
        isRetraction,
      };
    });

    const last = items.at(-1);
    return {
      items,
      nextCursor: last && rows.length > limit ? `${last.observedAt}.${last.id}` : null,
    };
  });
}
