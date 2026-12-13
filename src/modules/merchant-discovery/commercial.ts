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
import { assertEvidencePlainText } from "./evidence-support";
import { allowFields, discoveryEnum, discoveryInstant, discoveryInt, discoveryObject, invalid } from "./validation";

const COMMERCIAL_OPERATION = "discovery.commercial";
const recordTypes = ["offer", "response", "payment", "renewal"] as const;
const SUMMARY_PREVIEW_LIMIT = 20;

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

/** Exact decimal minor-unit totals, including sums beyond JavaScript's safe integer range. */
export type CurrencyTotals = Record<CommercialCurrency, string>;

export type CommercialEvidenceSummary = {
  profileId: string;
  currentStoreId: string | null;
  profileResponseStatus: CommercialResponseStatus;
  hasEffectiveOffer: boolean;
  /** Effective acceptance evidence can refer to historical offer terms. */
  hasAcceptedOffer: boolean;
  hasRecordedPayment: boolean;
  hasRecordedRenewal: boolean;
  offeredTotalsByCurrency: CurrencyTotals;
  paidTotalsByCurrency: CurrencyTotals;
  renewedTotalsByCurrency: CurrencyTotals;
  effectivePreviewTruncated: boolean;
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
  // Keep the outer reference qualified even in Drizzle's single-table SELECT
  // projection, where a column expression may otherwise become bare "id".
  return sql<boolean>`exists (select 1 from commercial_evidence s where s.supersedes_id = commercial_evidence.id)`;
}

function isEffectivePredicate() {
  return and(isNull(commercialEvidence.retractionReason), sql`not ${hasSuccessorSql()}`);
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
    enforceNewWritePolicy: () => {
      assertEvidencePlainText(fields.offerTerms, "offerTerms");
      if (fields.notes !== null) assertEvidencePlainText(fields.notes, "notes");
    },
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
    enforceNewWritePolicy: () => {
      if (fields.notes !== null) assertEvidencePlainText(fields.notes, "notes");
    },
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
    enforceNewWritePolicy: () => {
      if (fields.notes !== null) assertEvidencePlainText(fields.notes, "notes");
    },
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
    enforceNewWritePolicy: () => {
      if (fields.notes !== null) assertEvidencePlainText(fields.notes, "notes");
    },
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
    enforceNewWritePolicy: () => {
      if (common.notes !== null) assertEvidencePlainText(common.notes, "notes");
      if (Object.hasOwn(input, "offerTerms")) assertEvidencePlainText(input.offerTerms as string, "offerTerms");
    },
    execute: async (tx, _locked, now) => {
      const predecessor = await validatePredecessor(tx, profileId, supersedesId);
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
    enforceNewWritePolicy: () => {
      assertEvidencePlainText(retractionReason, "retractionReason");
    },
    execute: async (tx, _locked, now) => {
      const predecessor = await validatePredecessor(tx, profileId, supersedesId);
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
    /**
     * Current plain-text content policy, applied only after a stored operation
     * is confirmed not to be an exact historical replay. Historical requests
     * recorded under the previous text policy must still be replayed from
     * their original operation key and digest.
     */
    enforceNewWritePolicy?: () => void;
    execute: (tx: Transaction, locked: LockedProfile, now: Date) => Promise<{ id: string; recordType: CommercialRecordType }>;
  },
): Promise<CommercialMutationResult> {
  const { profileId, operationKey, expectedRevision, digest, fresh, auditAction, enforceNewWritePolicy, execute } = params;
  return db.transaction(async (tx) => {
    await lockDiscoveryWrite(tx, admin, COMMERCIAL_OPERATION, operationKey, fresh);
    const replay = await findOperation(tx, admin.userId, COMMERCIAL_OPERATION, operationKey);
    if (replay) {
      if (
        replay.digest !== digest
        || replay.profileId !== profileId
        || typeof replay.evidenceId !== "string"
        || !isRecordType(replay.recordType)
      ) {
        throw new AppError("conflict", 409);
      }
      await lockAdminSession(tx, admin, fresh);
      return {
        profileId: replay.profileId,
        evidenceId: replay.evidenceId,
        recordType: replay.recordType,
        replayed: true,
      };
    }

    // New write: enforce the stricter current plain-text policy before any
    // evidence, audit or operation record is created.
    enforceNewWritePolicy?.();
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
  // The caller holds the profile lock. Evidence rows are immutable, and a row
  // lock here would require UPDATE privileges on the append-only table.
  const [offer] = await tx
    .select({
      id: commercialEvidence.id,
      storeId: commercialEvidence.storeId,
      recordType: commercialEvidence.recordType,
      retractionReason: commercialEvidence.retractionReason,
      hasSuccessor: hasSuccessorSql(),
    })
    .from(commercialEvidence)
    .where(and(eq(commercialEvidence.id, offerId), eq(commercialEvidence.profileId, profileId)));

  if (!offer) throw new AppError("not_found", 404);
  if (offer.recordType !== "offer") invalid("offerId");
  if (offer.retractionReason !== null || offer.hasSuccessor) throw new AppError("conflict", 409);
  if (offer.storeId !== currentStoreId) throw new AppError("conflict", 409);
  return offer;
}

async function validatePredecessor(tx: Transaction, profileId: string, supersedesId: string) {
  const [predecessor] = await tx
    .select(evidenceSelect)
    .from(commercialEvidence)
    .where(and(eq(commercialEvidence.id, supersedesId), eq(commercialEvidence.profileId, profileId)));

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
  // Each step joins the predecessor by primary key. The final lookup uses the
  // offer_id and unique supersedes_id indexes; there is no depth/row cap.
  const [dependent] = await tx.execute(sql`
    with recursive offer_chain(id, supersedes_id) as (
      select id, supersedes_id from commercial_evidence
      where id = ${offerId} and profile_id = ${profileId} and record_type = 'offer'
      union
      select parent.id, parent.supersedes_id
      from offer_chain chain
      join commercial_evidence parent on parent.id = chain.supersedes_id
      where parent.profile_id = ${profileId} and parent.record_type = 'offer'
    )
    select d.id from offer_chain chain
    join commercial_evidence d on d.offer_id = chain.id
    where d.profile_id = ${profileId} and d.retraction_reason is null
      and not exists (select 1 from commercial_evidence s where s.supersedes_id = d.id)
    limit 1
  `);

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

    const effective = and(eq(commercialEvidence.profileId, profileId), isEffectivePredicate());
    const latestFirst = [desc(commercialEvidence.observedAt), desc(commercialEvidence.createdAt), desc(commercialEvidence.id)];
    const [flags] = await tx.select({
      hasEffectiveOffer: sql<boolean>`coalesce(bool_or(${commercialEvidence.recordType} = 'offer'), false)`,
      hasAcceptedOffer: sql<boolean>`coalesce(bool_or(${commercialEvidence.responseState} = 'accepted'), false)`,
      hasRecordedPayment: sql<boolean>`coalesce(bool_or(${commercialEvidence.recordType} = 'payment'), false)`,
      hasRecordedRenewal: sql<boolean>`coalesce(bool_or(${commercialEvidence.recordType} = 'renewal'), false)`,
    }).from(commercialEvidence).where(effective);
    const totals = await tx.select({
      recordType: commercialEvidence.recordType,
      currency: commercialEvidence.currency,
      total: sql<string>`sum(${commercialEvidence.amountMinor}::numeric)::text`,
    }).from(commercialEvidence).where(effective)
      .groupBy(commercialEvidence.recordType, commercialEvidence.currency);
    const byType = {
      offer: { EGP: "0", SAR: "0" },
      payment: { EGP: "0", SAR: "0" },
      renewal: { EGP: "0", SAR: "0" },
    };
    for (const { recordType, currency, total } of totals) {
      if (recordType !== "response" && currency !== null) byType[recordType][currency] = total;
    }

    // A response describes the exact offer version it references. A historic
    // response remains readable and can establish historical acceptance, but
    // cannot establish a response to any amended terms.
    const eligibleOffers = tx.select({ id: commercialEvidence.id }).from(commercialEvidence)
      .where(and(effective, eq(commercialEvidence.recordType, "offer")));
    const [latestResponse] = await tx.select({ responseState: commercialEvidence.responseState })
      .from(commercialEvidence)
      .where(and(effective, eq(commercialEvidence.recordType, "response"), inArray(commercialEvidence.offerId, eligibleOffers)))
      .orderBy(...latestFirst).limit(1);
    const [offerInHistory] = flags.hasEffectiveOffer ? [undefined] : await tx.select({ id: commercialEvidence.id })
      .from(commercialEvidence)
      .where(and(eq(commercialEvidence.profileId, profileId), eq(commercialEvidence.recordType, "offer")))
      .limit(1);
    const profileResponseStatus: CommercialResponseStatus = latestResponse?.responseState
      ?? (flags.hasEffectiveOffer || offerInHistory ? "unknown" : "not_asked");

    const preview = await tx
      .select(evidenceSelect)
      .from(commercialEvidence)
      .where(effective)
      .orderBy(...latestFirst)
      .limit(SUMMARY_PREVIEW_LIMIT + 1);

    const offersRaw: CommercialEvidence[] = [];
    const responses: CommercialEvidence[] = [];
    const payments: CommercialEvidence[] = [];
    const renewals: CommercialEvidence[] = [];

    for (const row of preview.slice(0, SUMMARY_PREVIEW_LIMIT)) {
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

    const previewResponses = offersRaw.length === 0 ? [] : await tx
      .selectDistinctOn([commercialEvidence.offerId], evidenceSelect)
      .from(commercialEvidence)
      .where(and(effective, eq(commercialEvidence.recordType, "response"),
        inArray(commercialEvidence.offerId, offersRaw.map(({ id }) => id))))
      .orderBy(commercialEvidence.offerId, ...latestFirst);
    const latestResponseByOffer = new Map(previewResponses.map((response) => [response.offerId, response]));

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

    return {
      profileId,
      currentStoreId: profile.storeId,
      profileResponseStatus,
      ...flags,
      offeredTotalsByCurrency: byType.offer,
      paidTotalsByCurrency: byType.payment,
      renewedTotalsByCurrency: byType.renewal,
      effectivePreviewTruncated: preview.length > SUMMARY_PREVIEW_LIMIT,
      offers,
      responses,
      payments,
      renewals,
    };
  });
}

export function listCommercialEvidence(
  db: Database,
  sessionToken: string | undefined,
  profileIdValue: unknown,
  query: CommercialListQuery | URLSearchParams = {},
  scope?: { storeId: string | null },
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
          scope ? (scope.storeId ? eq(commercialEvidence.storeId, scope.storeId) : isNull(commercialEvidence.storeId)) : undefined,
          effectiveOnly ? isEffectivePredicate() : undefined,
          recordType ? eq(commercialEvidence.recordType, recordType) : undefined,
          offerId ? sql`(${commercialEvidence.offerId} = ${offerId}
            or (${commercialEvidence.recordType} = 'offer' and ${commercialEvidence.id} = ${offerId}))` : undefined,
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
