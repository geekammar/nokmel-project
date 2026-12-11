import "server-only";

import { and, asc, count, desc, eq, inArray, isNotNull, min, ne, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  administrativeAuditEvents as auditEvents, discoveryNotes, discoveryProfiles as profiles,
  invitations, memberships, orders, stores, storeShippingZones, users,
} from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { loadCheckoutPolicy, walletIsReady } from "@/modules/checkout";
import { founderRead, getSupportLite, type SupportLite } from "@/modules/founder-read-projections";
import { AppError, assertUuid } from "@/modules/identity";
import type { InvitationStatus } from "@/modules/stores";
import type {
  DiscoveryMilestone, DiscoveryOrderClassification, DiscoveryPage, ManualMerchantActivity,
} from "./contracts";
import { allowFields, discoveryInstant, discoveryInt, discoveryObject, invalid } from "./validation";

const ROLLING_WINDOW_MS = 28 * 24 * 60 * 60 * 1000;
const CAIRO_TIME_ZONE = "Africa/Cairo";
const PILOT_HISTORY_LIMIT = 50;
const PRIOR_HISTORY_LIMIT = 20;
const AUDIT_EVENT_LIMIT = 50;
const JOURNEY_EVIDENCE_FIELDS = ["storeId", "limit", "cursor"] as const;

type ManualSource = "founder_observed" | "merchant_reported" | "manual_record";
type PilotState = NonNullable<(typeof profiles.$inferSelect)["pilotState"]>;
type PilotType = (typeof profiles.$inferSelect)["pilotType"];
type StoreLifecycle = (typeof stores.$inferSelect)["status"];
type OrderRow = Pick<typeof orders.$inferSelect, "fulfillmentMethod" | "paymentMethod" | "fulfillmentStatus" | "paymentStatus">;

export type DiscoveryJourneyEvidenceQuery = {
  storeId?: string;
  limit?: number;
  cursor?: string;
};

export type DiscoveryJourneyEvidenceItem = {
  id: string;
  profileId: string;
  storeId: string;
  journeyKey: "first_real_order" | "first_completed_real_sale" | "independent_merchant_use";
  merchantActivity: ManualMerchantActivity | null;
  independentlyCompleted: boolean | null;
  realCommerce: true;
  source: ManualSource;
  occurredAt: string;
  createdAt: string;
  supersedesId: string | null;
};

export type DiscoveryStoreReadiness = {
  storeId: string;
  lifecycleStatus: StoreLifecycle;
  orderIntakeEnabled: boolean;
  acceptingNewOrders: boolean;
  storefrontIdentityConfigured: boolean;
  hasPublishedCatalogItem: boolean;
  hasVerifiedBuyerLink: boolean;
  storefrontReady: boolean;
  storeBot: SupportLite["storeBot"];
  notificationBot: SupportLite["notificationBot"];
  payment: {
    ready: boolean;
    cashOnDeliveryEnabled: boolean;
    walletEnabled: boolean;
    walletReady: boolean;
    availableMethods: readonly ("cod" | "manual_wallet")[];
    pickupPaymentReason: "wallet_disabled" | "wallet_incomplete" | null;
  };
  fulfillment: {
    method: "delivery" | "pickup";
    deliveryMode: "shipping" | "pickup";
    zoneSelection: "store_default" | "buyer_selection" | "none";
    hasEnabledShippingZone: boolean | null;
    shippingZonesStatus: "ready" | "missing" | "not_applicable";
    ready: boolean;
  };
  overallReady: boolean;
};

export type DiscoveryCairoWeekSummary = {
  weekStartCairo: string;
  earliestOccurredAt: string;
  latestOccurredAt: string;
  activityCount: number;
  activities: ManualMerchantActivity[];
  sources: ManualSource[];
};

export type DiscoveryJourney = {
  profileId: string;
  observedAt: string;
  research: {
    state: "prospect" | "interviewed";
    interviewDate: string | null;
    createdAt: string;
  };
  pilot: {
    current: {
      state: PilotState | null;
      type: PilotType;
      startDate: string | null;
      endDate: string | null;
      reviewDate: string | null;
    };
    history: Array<{
      id: string;
      storeId: string | null;
      pilotState: PilotState;
      pilotType: PilotType;
      pilotStartDate: string | null;
      pilotEndDate: string | null;
      pilotReviewDate: string | null;
      occurredAt: string;
    }>;
    historyTruncated: boolean;
  };
  store: {
    linked: boolean;
    storeId: string | null;
    storeName: string | null;
    linkedAt: string | null;
    lifecycleStatus: StoreLifecycle | null;
    orderIntakeEnabled: boolean | null;
    acceptingNewOrders: boolean | null;
    invitations: {
      earliestIssuedAt: string | null;
      earliestAcceptedAt: string | null;
      latestStatus: InvitationStatus | "none";
      latestIssuedAt: string | null;
    } | null;
    membership: {
      hasActiveMerchantMember: boolean;
      activeMemberCount: number;
      earliestActiveMemberAt: string | null;
    } | null;
    activation: {
      state: "observed" | "not_yet" | "unknown";
      activatedAt: string | null;
    } | null;
    systemOrderEvidence: {
      classification: DiscoveryOrderClassification;
      hasAnyOrder: boolean;
      hasCompletedSale: boolean;
    } | null;
  };
  readiness: DiscoveryStoreReadiness | null;
  independentUse: {
    state: "observed" | "unknown" | "not_applicable";
    coverage: { startsAt: string; endsAt: string } | null;
    distinctCairoWeeks: number;
    weeks: DiscoveryCairoWeekSummary[];
  };
  milestones: DiscoveryMilestone[];
  priorStoreHistory: {
    events: Array<{
      action: "discovery.link" | "discovery.unlink";
      storeId: string;
      occurredAt: string;
    }>;
    journeyEvidence: DiscoveryJourneyEvidenceItem[];
    journeyEvidenceTruncated: boolean;
  };
};

const utc = (column: AnyPgColumn) =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const toIso = (value: Date | null | undefined): string | null => (value ? value.toISOString() : null);

/** Compute the rolling four-week (28-day) evidence window ending at `now`. */
export function rollingFourWeekWindow(now: Date): { startsAt: string; endsAt: string; startsAtDate: Date } {
  const startsAtDate = new Date(now.getTime() - ROLLING_WINDOW_MS);
  return { startsAt: startsAtDate.toISOString(), endsAt: now.toISOString(), startsAtDate };
}

/** Match F01 `orders/state.ts` completed-sale semantics without inferring real/test status. */
export function isCompletedOrderSale(order: OrderRow): boolean {
  if (order.fulfillmentStatus === "cancelled" || order.fulfillmentStatus === "returned") return false;
  if (order.fulfillmentMethod === "delivery" && order.paymentMethod === "cod") {
    return order.fulfillmentStatus === "collected" && order.paymentStatus === "cod_collected";
  }
  if (order.paymentMethod !== "manual_wallet" || order.paymentStatus !== "wallet_verified") return false;
  if (order.fulfillmentMethod === "delivery") {
    return order.fulfillmentStatus === "delivered" || order.fulfillmentStatus === "collected";
  }
  return order.fulfillmentStatus === "collected";
}

function deriveInvitationStatus(
  row: Pick<typeof invitations.$inferSelect, "acceptedAt" | "revokedAt" | "expiresAt">,
  now: Date,
): InvitationStatus {
  if (row.revokedAt) return "revoked";
  if (row.acceptedAt) return "used";
  if (row.expiresAt <= now) return "expired";
  return "pending";
}

function parseEvidenceQuery(value: unknown) {
  let input: Record<string, unknown>;
  if (value instanceof URLSearchParams) {
    input = Object.create(null) as Record<string, unknown>;
    for (const [key, entry] of value) {
      if (Object.hasOwn(input, key) || !JOURNEY_EVIDENCE_FIELDS.includes(key as (typeof JOURNEY_EVIDENCE_FIELDS)[number])) {
        invalid();
      }
      input[key] = entry;
    }
  } else {
    input = discoveryObject(value);
    allowFields(input, JOURNEY_EVIDENCE_FIELDS);
  }
  const { storeId, limit, cursor } = input;
  let parsedCursor: { occurredAt: string; id: string } | undefined;
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || cursor.length !== 64 || cursor[27] !== ".") invalid("cursor");
    parsedCursor = {
      occurredAt: discoveryInstant(cursor.slice(0, 27), "cursor"),
      id: assertUuid(cursor.slice(28), "cursor"),
    };
  }
  return {
    storeId: storeId === undefined ? undefined : assertUuid(storeId, "storeId"),
    cursor: parsedCursor,
    limit: limit === undefined ? 20 : discoveryInt(
      typeof limit === "string" && /^\d{1,2}$/.test(limit) ? Number(limit) : limit,
      "limit", 1, 50,
    ),
  };
}

/**
 * Evaluate the complete supersedes chain per row before any date, source, or
 * store filter so withdrawn or corrected claims are never revived.
 */
function effectiveJourneyFilter(profileId: string) {
  return sql`
    e.profile_id = ${profileId}
    and e.kind = 'journey'
    and e.retraction_reason is null
    and not exists (
      select 1 from discovery_notes s where s.supersedes_id = e.id
    )
  `;
}

async function findEarliestJourneyNote(
  tx: Transaction,
  profileId: string,
  storeId: string,
  journeyKey: "first_real_order" | "first_completed_real_sale",
) {
  const rows = await tx.execute<{ occurredAt: string; source: ManualSource }>(sql`
    with effective_journey as (
      select e.id, e.store_id, e.journey_key, e.real_commerce, e.source, e.occurred_at
      from discovery_notes e
      where ${effectiveJourneyFilter(profileId)}
    )
    select
      to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "occurredAt",
      source
    from effective_journey
    where store_id = ${storeId}
      and journey_key = ${journeyKey}
      and real_commerce is true
    order by occurred_at asc, id asc
    limit 1
  `);
  return rows[0] ?? null;
}

async function loadCairoWeeksIndependentUse(
  tx: Transaction,
  profileId: string,
  storeId: string,
  windowStart: Date,
  now: Date,
): Promise<DiscoveryCairoWeekSummary[]> {
  // A 28-day rolling window spans at most 5 distinct Mon-Sun Cairo weeks.
  const cairoWeekExpr = sql.raw(`date_trunc('week', occurred_at at time zone '${CAIRO_TIME_ZONE}')`);
  const rows = await tx.execute<{
    weekStartCairo: string;
    earliestOccurredAt: string;
    latestOccurredAt: string;
    activityCount: number;
    activities: ManualMerchantActivity[];
    sources: ManualSource[];
  }>(sql`
    with effective_journey as (
      select
        e.id, e.store_id, e.journey_key, e.real_commerce,
        e.independently_completed, e.merchant_activity, e.source, e.occurred_at
      from discovery_notes e
      where ${effectiveJourneyFilter(profileId)}
    )
    select
      to_char(${cairoWeekExpr}, 'YYYY-MM-DD') as "weekStartCairo",
      to_char(min(occurred_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "earliestOccurredAt",
      to_char(max(occurred_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "latestOccurredAt",
      count(*)::int as "activityCount",
      array_to_json(array_agg(distinct merchant_activity::text order by merchant_activity::text)) as "activities",
      array_to_json(array_agg(distinct source::text order by source::text)) as "sources"
    from effective_journey
    where store_id = ${storeId}
      and journey_key = 'independent_merchant_use'
      and real_commerce is true
      and independently_completed is true
      and merchant_activity is not null
      and occurred_at >= ${windowStart.toISOString()}::timestamptz
      and occurred_at <= ${now.toISOString()}::timestamptz
    group by ${cairoWeekExpr}
    order by ${cairoWeekExpr} asc
    limit 10
  `);
  return [...rows];
}

async function loadStoreJourneyFacts(tx: Transaction, profileId: string, storeId: string, now: Date) {
  const [linkAudit] = await tx.select({ occurredAt: utc(auditEvents.occurredAt) }).from(auditEvents).where(and(
    sql`coalesce(${auditEvents.storeId}, ${auditEvents.discoveryStoreId}) = ${storeId}`,
    eq(auditEvents.targetId, profileId),
    eq(auditEvents.action, "discovery.link"),
    eq(auditEvents.outcome, "succeeded"),
  )).orderBy(desc(auditEvents.occurredAt), desc(auditEvents.id)).limit(1);

  const [inviteSummary] = await tx.select({
    earliestIssuedAt: min(invitations.createdAt),
    earliestAcceptedAt: min(invitations.acceptedAt),
  }).from(invitations).where(eq(invitations.storeId, storeId));

  const [latestInvite] = await tx.select({
    createdAt: invitations.createdAt,
    expiresAt: invitations.expiresAt,
    acceptedAt: invitations.acceptedAt,
    revokedAt: invitations.revokedAt,
  }).from(invitations).where(eq(invitations.storeId, storeId))
    .orderBy(desc(invitations.createdAt), desc(invitations.id)).limit(1);

  const [memberSummary] = await tx.select({
    activeMemberCount: count(),
    earliestActiveMemberAt: min(memberships.createdAt),
  }).from(memberships).innerJoin(users, eq(users.id, memberships.userId)).where(and(
    eq(memberships.storeId, storeId),
    eq(memberships.status, "active"),
    eq(users.status, "active"),
    eq(users.isPlatformAdmin, false),
  ));

  const hasAnyMembership = memberSummary.activeMemberCount > 0
    ? true
    : Boolean((await tx.select({ id: memberships.id }).from(memberships)
      .where(eq(memberships.storeId, storeId)).limit(1))[0]);

  const [activationAudit] = await tx.select({ occurredAt: utc(auditEvents.occurredAt) }).from(auditEvents).where(and(
    sql`coalesce(${auditEvents.storeId}, ${auditEvents.discoveryStoreId}) = ${storeId}`,
    eq(auditEvents.targetId, storeId),
    eq(auditEvents.action, "store.activate"),
    eq(auditEvents.outcome, "succeeded"),
  )).orderBy(asc(auditEvents.occurredAt), asc(auditEvents.id)).limit(1);

  const checkoutPolicy = await loadCheckoutPolicy(tx, storeId);
  const { policy, wallet } = checkoutPolicy;
  const walletReady = walletIsReady(wallet);
  // Delivery quotes still reject manual_wallet when recipient settings are incomplete.
  const usableMethods = policy.payments.availableMethods.filter((method) => method === "cod" || walletReady);

  let hasEnabledShippingZone: boolean | null = null;
  if (policy.delivery.mode === "shipping") {
    const zoneFilter = policy.delivery.zoneSelection === "store_default" && policy.delivery.defaultZoneId
      ? and(
        eq(storeShippingZones.storeId, storeId),
        eq(storeShippingZones.id, policy.delivery.defaultZoneId),
        eq(storeShippingZones.enabled, true),
      )
      : and(
        eq(storeShippingZones.storeId, storeId),
        eq(storeShippingZones.flatRate, false),
        eq(storeShippingZones.enabled, true),
      );
    const [zone] = await tx.select({ id: storeShippingZones.id }).from(storeShippingZones).where(zoneFilter).limit(1);
    hasEnabledShippingZone = Boolean(zone);
  }

  const [anyOrder] = await tx.select({ id: orders.id }).from(orders)
    .where(eq(orders.storeId, storeId)).limit(1);
  const [completedSale] = await tx.select({ id: orders.id }).from(orders).where(and(
    eq(orders.storeId, storeId),
    inArray(orders.fulfillmentStatus, ["delivered", "collected"]),
    or(
      and(
        eq(orders.fulfillmentMethod, "delivery"),
        eq(orders.paymentMethod, "cod"),
        eq(orders.fulfillmentStatus, "collected"),
        eq(orders.paymentStatus, "cod_collected"),
      ),
      and(
        eq(orders.fulfillmentMethod, "delivery"),
        eq(orders.paymentMethod, "manual_wallet"),
        eq(orders.paymentStatus, "wallet_verified"),
        inArray(orders.fulfillmentStatus, ["delivered", "collected"]),
      ),
      and(
        eq(orders.fulfillmentMethod, "pickup"),
        eq(orders.paymentMethod, "manual_wallet"),
        eq(orders.paymentStatus, "wallet_verified"),
        eq(orders.fulfillmentStatus, "collected"),
      ),
    ),
  )).limit(1);

  return {
    linkedAt: linkAudit?.occurredAt ?? null,
    invitations: {
      earliestIssuedAt: toIso(inviteSummary?.earliestIssuedAt),
      earliestAcceptedAt: toIso(inviteSummary?.earliestAcceptedAt),
      latestStatus: latestInvite ? deriveInvitationStatus(latestInvite, now) : ("none" as const),
      latestIssuedAt: toIso(latestInvite?.createdAt),
    },
    membership: {
      hasActiveMerchantMember: memberSummary.activeMemberCount > 0,
      activeMemberCount: Number(memberSummary.activeMemberCount),
      earliestActiveMemberAt: toIso(memberSummary.earliestActiveMemberAt),
      hasAnyMembership,
    },
    activatedAt: activationAudit?.occurredAt ?? null,
    payment: {
      ready: usableMethods.length > 0,
      cashOnDeliveryEnabled: policy.payments.availableMethods.includes("cod"),
      walletEnabled: wallet.enabled,
      walletReady,
      availableMethods: usableMethods,
      pickupPaymentReason: policy.payments.pickupPaymentReason,
    },
    fulfillment: {
      method: policy.fulfillment.method,
      deliveryMode: policy.delivery.mode,
      zoneSelection: policy.delivery.zoneSelection,
      hasEnabledShippingZone,
      shippingZonesStatus: policy.delivery.mode === "pickup"
        ? ("not_applicable" as const)
        : hasEnabledShippingZone ? ("ready" as const) : ("missing" as const),
      ready: policy.delivery.mode === "pickup" ? true : Boolean(hasEnabledShippingZone),
    },
    systemOrderEvidence: {
      classification: "unknown" as const,
      hasAnyOrder: Boolean(anyOrder),
      hasCompletedSale: Boolean(completedSale),
    },
  };
}

async function loadPriorStoreHistory(tx: Transaction, profileId: string, currentStoreId: string | null) {
  const auditFilter = currentStoreId
    ? and(
      eq(auditEvents.targetId, profileId),
      inArray(auditEvents.action, ["discovery.link", "discovery.unlink"]),
      or(
        eq(auditEvents.action, "discovery.unlink"),
        and(isNotNull(auditEvents.discoveryStoreId), ne(auditEvents.discoveryStoreId, currentStoreId)),
      ),
    )
    : and(
      eq(auditEvents.targetId, profileId),
      inArray(auditEvents.action, ["discovery.link", "discovery.unlink"]),
    );
  const eventRows = await tx.select({
    action: auditEvents.action,
    storeId: auditEvents.discoveryStoreId,
    occurredAt: utc(auditEvents.occurredAt),
  }).from(auditEvents).where(auditFilter).orderBy(desc(auditEvents.occurredAt), desc(auditEvents.id)).limit(AUDIT_EVENT_LIMIT);

  const events = eventRows.flatMap((row) =>
    (row.action === "discovery.link" || row.action === "discovery.unlink") && row.storeId
      ? [{ action: row.action, storeId: row.storeId, occurredAt: row.occurredAt }]
      : []);

  const priorStoreScope = currentStoreId
    ? sql`store_id is not null and store_id <> ${currentStoreId}`
    : sql`store_id is not null`;
  const noteRows = await tx.execute<DiscoveryJourneyEvidenceItem>(sql`
    with effective_journey as (
      select
        e.id, e.profile_id, e.store_id, e.journey_key, e.merchant_activity,
        e.independently_completed, e.real_commerce, e.source, e.occurred_at, e.created_at, e.supersedes_id
      from discovery_notes e
      where ${effectiveJourneyFilter(profileId)}
    )
    select
      id,
      profile_id as "profileId",
      store_id as "storeId",
      journey_key as "journeyKey",
      merchant_activity as "merchantActivity",
      independently_completed as "independentlyCompleted",
      real_commerce as "realCommerce",
      source,
      to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "occurredAt",
      to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
      supersedes_id as "supersedesId"
    from effective_journey
    where ${priorStoreScope}
    order by occurred_at desc, id desc
    limit ${PRIOR_HISTORY_LIMIT + 1}
  `);
  const list = [...noteRows];
  return {
    events,
    journeyEvidence: list.slice(0, PRIOR_HISTORY_LIMIT),
    journeyEvidenceTruncated: list.length > PRIOR_HISTORY_LIMIT,
  };
}

function buildPilotMilestone(
  pilotState: PilotState | null,
  pilotStartDate: string | null,
  hadHistoricalParticipation: boolean,
  observedAt: string,
): DiscoveryMilestone {
  const base = { key: "pilot_participating", occurredAt: null, observedAt, coverage: null } as const;
  if (!pilotState) return { ...base, state: "not_yet", source: "authoritative" };
  if (pilotState === "participating" || pilotState === "completed") {
    return {
      ...base, state: "observed", source: "manual_record",
      reason: pilotStartDate ? "date_only_recorded" : "current_pilot_state",
    };
  }
  if (pilotState === "proposed") {
    return hadHistoricalParticipation
      ? { ...base, state: "observed", source: "manual_record", reason: "historical_pilot_participation" }
      : { ...base, state: "not_yet", source: "manual_record", reason: "pilot_proposed" };
  }
  return hadHistoricalParticipation || pilotStartDate !== null
    ? { ...base, state: "observed", source: "manual_record", reason: "pilot_stopped_after_start" }
    : { ...base, state: "not_applicable", source: "manual_record", reason: "pilot_stopped_before_start" };
}

function notApplicable(key: string, observedAt: string, reason = "no_linked_store"): DiscoveryMilestone {
  return { key, state: "not_applicable", occurredAt: null, observedAt, source: "authoritative", coverage: null, reason };
}

function buildMilestones(input: {
  observedAt: string;
  profileCreatedAt: string;
  researchState: "prospect" | "interviewed";
  pilotState: PilotState | null;
  pilotStartDate: string | null;
  hadHistoricalParticipation: boolean;
  storeId: string | null;
  priorLinkCount: number;
  storeFacts: Awaited<ReturnType<typeof loadStoreJourneyFacts>> | null;
  supportLite: SupportLite | null;
  readiness: DiscoveryStoreReadiness | null;
  firstRealOrder: { occurredAt: string; source: ManualSource } | null;
  firstCompletedRealSale: { occurredAt: string; source: ManualSource } | null;
  cairoWeeks: DiscoveryCairoWeekSummary[];
  coverage: { startsAt: string; endsAt: string };
}): DiscoveryMilestone[] {
  const {
    observedAt, profileCreatedAt, researchState, pilotState, pilotStartDate,
    hadHistoricalParticipation, storeId, priorLinkCount, storeFacts, supportLite,
    readiness, firstRealOrder, firstCompletedRealSale, cairoWeeks, coverage,
  } = input;

  const milestones: DiscoveryMilestone[] = [
    { key: "prospect_created", state: "observed", occurredAt: profileCreatedAt, observedAt, source: "authoritative", coverage: null },
    researchState === "interviewed"
      ? { key: "interviewed", state: "observed", occurredAt: null, observedAt, source: "manual_record", coverage: null, reason: "date_only_recorded" }
      : { key: "interviewed", state: "not_yet", occurredAt: null, observedAt, source: "authoritative", coverage: null },
    buildPilotMilestone(pilotState, pilotStartDate, hadHistoricalParticipation, observedAt),
  ];

  if (!storeId || !storeFacts || !supportLite || !readiness) {
    milestones.push({
      key: "store_linked", state: "not_yet", occurredAt: null, observedAt, source: "authoritative", coverage: null,
      ...(priorLinkCount > 0 ? { reason: "store_unlinked" } : {}),
    });
    for (const key of [
      "invitation_issued", "invitation_accepted", "active_membership",
      "store_activated", "store_ready", "order_intake_open",
      "first_real_order", "first_completed_real_sale", "independent_merchant_use",
    ]) {
      milestones.push(notApplicable(key, observedAt));
    }
    return milestones;
  }

  const latestStatus = storeFacts.invitations.latestStatus;
  const activation: DiscoveryMilestone = storeFacts.activatedAt
    ? { key: "store_activated", state: "observed", occurredAt: storeFacts.activatedAt, observedAt, source: "authoritative", coverage: null }
    : supportLite.lifecycleStatus === "draft"
      ? { key: "store_activated", state: "not_yet", occurredAt: null, observedAt, source: "authoritative", coverage: null }
      : supportLite.lifecycleStatus === "active"
        ? {
          key: "store_activated", state: "observed", occurredAt: null, observedAt,
          source: "authoritative", coverage: null, reason: "activation_audit_missing",
        }
        : {
          key: "store_activated", state: "unknown", occurredAt: null, observedAt,
          source: "unknown", coverage: null, reason: "store_suspended_without_activation_audit",
        };

  const uniqueSources = [...new Set(cairoWeeks.flatMap((week) => week.sources))];
  const independentSource: ManualSource = uniqueSources.length === 1 ? uniqueSources[0] : "manual_record";

  milestones.push(
    {
      key: "store_linked", state: "observed", occurredAt: storeFacts.linkedAt, observedAt,
      source: "authoritative", coverage: null, ...(storeFacts.linkedAt ? {} : { reason: "link_audit_missing" }),
    },
    storeFacts.invitations.earliestIssuedAt
      ? { key: "invitation_issued", state: "observed", occurredAt: storeFacts.invitations.earliestIssuedAt, observedAt, source: "authoritative", coverage: null }
      : { key: "invitation_issued", state: "not_yet", occurredAt: null, observedAt, source: "authoritative", coverage: null },
    storeFacts.invitations.earliestAcceptedAt
      ? { key: "invitation_accepted", state: "observed", occurredAt: storeFacts.invitations.earliestAcceptedAt, observedAt, source: "authoritative", coverage: null }
      : {
        key: "invitation_accepted", state: "not_yet", occurredAt: null, observedAt, source: "authoritative", coverage: null,
        ...(latestStatus === "revoked" || latestStatus === "expired" ? { reason: `latest_invitation_${latestStatus}` } : {}),
      },
    storeFacts.membership.hasActiveMerchantMember
      ? { key: "active_membership", state: "observed", occurredAt: storeFacts.membership.earliestActiveMemberAt, observedAt, source: "authoritative", coverage: null }
      : {
        key: "active_membership", state: "not_yet", occurredAt: null, observedAt, source: "authoritative", coverage: null,
        ...(storeFacts.membership.hasAnyMembership ? { reason: "membership_inactive" } : {}),
      },
    activation,
    // Current readiness never establishes a historical first-ready timestamp.
    readiness.overallReady
      ? { key: "store_ready", state: "observed", occurredAt: null, observedAt, source: "authoritative", coverage: null, reason: "current_readiness_only" }
      : { key: "store_ready", state: "not_yet", occurredAt: null, observedAt, source: "authoritative", coverage: null, reason: "current_readiness_incomplete" },
    supportLite.acceptingNewOrders
      ? { key: "order_intake_open", state: "observed", occurredAt: null, observedAt, source: "authoritative", coverage: null, reason: "current_intake_only" }
      : {
        key: "order_intake_open", state: "not_yet", occurredAt: null, observedAt, source: "authoritative", coverage: null,
        reason: supportLite.lifecycleStatus === "suspended"
          ? "store_suspended"
          : supportLite.lifecycleStatus === "draft" ? "store_draft" : "order_intake_paused",
      },
    firstRealOrder
      ? { key: "first_real_order", state: "observed", occurredAt: firstRealOrder.occurredAt, observedAt, source: firstRealOrder.source, coverage: null }
      : { key: "first_real_order", state: "unknown", occurredAt: null, observedAt, source: "unknown", coverage: null, reason: "manual_or_f03_required" },
    firstCompletedRealSale
      ? { key: "first_completed_real_sale", state: "observed", occurredAt: firstCompletedRealSale.occurredAt, observedAt, source: firstCompletedRealSale.source, coverage: null }
      : { key: "first_completed_real_sale", state: "unknown", occurredAt: null, observedAt, source: "unknown", coverage: null, reason: "manual_or_f03_required" },
    cairoWeeks.length >= 2
      ? { key: "independent_merchant_use", state: "observed", occurredAt: cairoWeeks[1].earliestOccurredAt, observedAt, source: independentSource, coverage }
      : {
        key: "independent_merchant_use", state: "unknown", occurredAt: null, observedAt, source: "unknown", coverage,
        reason: cairoWeeks.length === 1 ? "single_week_observed" : "insufficient_evidence",
      },
  );
  return milestones;
}

/**
 * Founder-only journey and readiness projection for a discovery profile.
 * Separates authoritative F01 facts from manual real-commerce attestations and
 * never invents timestamps from mutable fields or relinked store history.
 */
export async function getDiscoveryJourney(
  db: Database,
  sessionToken: string | undefined,
  profileIdValue: unknown,
): Promise<DiscoveryJourney> {
  const core = await founderRead(db, sessionToken, async (tx, now) => {
    const profileId = assertUuid(profileIdValue, "profileId");
    const [profile] = await tx.select({
      id: profiles.id,
      storeId: profiles.storeId,
      storeName: stores.name,
      researchState: profiles.researchState,
      interviewDate: profiles.interviewDate,
      pilotState: profiles.pilotState,
      pilotType: profiles.pilotType,
      pilotStartDate: profiles.pilotStartDate,
      pilotEndDate: profiles.pilotEndDate,
      pilotReviewDate: profiles.pilotReviewDate,
      createdAt: utc(profiles.createdAt),
    }).from(profiles).leftJoin(stores, eq(stores.id, profiles.storeId))
      .where(eq(profiles.id, profileId)).limit(1);
    if (!profile) throw new AppError("not_found", 404);

    const pilotRows = await tx.select({
      id: discoveryNotes.id,
      storeId: discoveryNotes.storeId,
      pilotState: discoveryNotes.pilotState,
      pilotType: discoveryNotes.pilotType,
      pilotStartDate: discoveryNotes.pilotStartDate,
      pilotEndDate: discoveryNotes.pilotEndDate,
      pilotReviewDate: discoveryNotes.pilotReviewDate,
      occurredAt: utc(discoveryNotes.occurredAt),
    }).from(discoveryNotes).where(and(
      eq(discoveryNotes.profileId, profileId),
      eq(discoveryNotes.kind, "pilot_history"),
    )).orderBy(desc(discoveryNotes.occurredAt), desc(discoveryNotes.id)).limit(PILOT_HISTORY_LIMIT + 1);

    const pilotHistory = pilotRows.slice(0, PILOT_HISTORY_LIMIT).flatMap((row) =>
      row.pilotState ? [{ ...row, pilotState: row.pilotState }] : []);
    const historyTruncated = pilotRows.length > PILOT_HISTORY_LIMIT;
    let hadHistoricalParticipation = pilotHistory.some(
      (row) => row.pilotState === "participating" || row.pilotState === "completed",
    );
    if (!hadHistoricalParticipation && historyTruncated) {
      const [older] = await tx.select({ id: discoveryNotes.id }).from(discoveryNotes).where(and(
        eq(discoveryNotes.profileId, profileId),
        eq(discoveryNotes.kind, "pilot_history"),
        inArray(discoveryNotes.pilotState, ["participating", "completed"]),
      )).limit(1);
      hadHistoricalParticipation = Boolean(older);
    }

    const priorStoreHistory = await loadPriorStoreHistory(tx, profileId, profile.storeId);
    const window = rollingFourWeekWindow(now);
    const observedAt = now.toISOString();

    if (!profile.storeId) {
      return {
        profile,
        observedAt,
        pilotHistory,
        historyTruncated,
        hadHistoricalParticipation,
        priorStoreHistory,
        coverage: null,
        storeFacts: null,
        firstRealOrder: null,
        firstCompletedRealSale: null,
        cairoWeeks: [] as DiscoveryCairoWeekSummary[],
      };
    }

    const [storeFacts, firstRealOrder, firstCompletedRealSale, cairoWeeks] = await Promise.all([
      loadStoreJourneyFacts(tx, profileId, profile.storeId, now),
      findEarliestJourneyNote(tx, profileId, profile.storeId, "first_real_order"),
      findEarliestJourneyNote(tx, profileId, profile.storeId, "first_completed_real_sale"),
      loadCairoWeeksIndependentUse(tx, profileId, profile.storeId, window.startsAtDate, now),
    ]);

    return {
      profile,
      observedAt,
      pilotHistory,
      historyTruncated,
      hadHistoricalParticipation,
      priorStoreHistory,
      coverage: { startsAt: window.startsAt, endsAt: window.endsAt },
      storeFacts,
      firstRealOrder,
      firstCompletedRealSale,
      cairoWeeks,
    };
  });

  // Run Support Lite sequentially outside founderRead so single-connection pools never deadlock.
  const supportLite = core.profile.storeId
    ? await getSupportLite(db, sessionToken, core.profile.storeId)
    : null;

  const { profile, observedAt, storeFacts, coverage } = core;
  const readiness: DiscoveryStoreReadiness | null = profile.storeId && storeFacts && supportLite
    ? {
      storeId: profile.storeId,
      lifecycleStatus: supportLite.lifecycleStatus,
      orderIntakeEnabled: supportLite.orderIntakeEnabled,
      acceptingNewOrders: supportLite.acceptingNewOrders,
      storefrontIdentityConfigured: supportLite.readiness.storefrontIdentityConfigured,
      hasPublishedCatalogItem: supportLite.readiness.hasPublishedCatalogItem,
      hasVerifiedBuyerLink: supportLite.readiness.hasVerifiedBuyerLink,
      storefrontReady: supportLite.readiness.storefrontIdentityConfigured
        && supportLite.readiness.hasPublishedCatalogItem
        && supportLite.readiness.hasVerifiedBuyerLink,
      storeBot: supportLite.storeBot,
      notificationBot: supportLite.notificationBot,
      payment: storeFacts.payment,
      fulfillment: storeFacts.fulfillment,
      overallReady: supportLite.readiness.storefrontIdentityConfigured
        && supportLite.readiness.hasPublishedCatalogItem
        && supportLite.readiness.hasVerifiedBuyerLink
        && storeFacts.payment.ready
        && storeFacts.fulfillment.ready,
    }
    : null;

  const activationState = !profile.storeId || !storeFacts || !supportLite
    ? null
    : storeFacts.activatedAt || supportLite.lifecycleStatus === "active"
      ? ("observed" as const)
      : supportLite.lifecycleStatus === "draft" ? ("not_yet" as const) : ("unknown" as const);

  return {
    profileId: profile.id,
    observedAt,
    research: {
      state: profile.researchState,
      interviewDate: profile.interviewDate,
      createdAt: profile.createdAt,
    },
    pilot: {
      current: {
        state: profile.pilotState,
        type: profile.pilotType,
        startDate: profile.pilotStartDate,
        endDate: profile.pilotEndDate,
        reviewDate: profile.pilotReviewDate,
      },
      history: core.pilotHistory,
      historyTruncated: core.historyTruncated,
    },
    store: profile.storeId && storeFacts && supportLite
      ? {
        linked: true,
        storeId: profile.storeId,
        storeName: profile.storeName,
        linkedAt: storeFacts.linkedAt,
        lifecycleStatus: supportLite.lifecycleStatus,
        orderIntakeEnabled: supportLite.orderIntakeEnabled,
        acceptingNewOrders: supportLite.acceptingNewOrders,
        invitations: {
          earliestIssuedAt: storeFacts.invitations.earliestIssuedAt,
          earliestAcceptedAt: storeFacts.invitations.earliestAcceptedAt,
          latestStatus: storeFacts.invitations.latestStatus,
          latestIssuedAt: storeFacts.invitations.latestIssuedAt,
        },
        membership: {
          hasActiveMerchantMember: storeFacts.membership.hasActiveMerchantMember,
          activeMemberCount: storeFacts.membership.activeMemberCount,
          earliestActiveMemberAt: storeFacts.membership.earliestActiveMemberAt,
        },
        activation: {
          state: activationState ?? "unknown",
          activatedAt: storeFacts.activatedAt,
        },
        systemOrderEvidence: storeFacts.systemOrderEvidence,
      }
      : {
        linked: false,
        storeId: null,
        storeName: null,
        linkedAt: null,
        lifecycleStatus: null,
        orderIntakeEnabled: null,
        acceptingNewOrders: null,
        invitations: null,
        membership: null,
        activation: null,
        systemOrderEvidence: null,
      },
    readiness,
    independentUse: profile.storeId && coverage
      ? {
        state: core.cairoWeeks.length >= 2 ? "observed" : "unknown",
        coverage,
        distinctCairoWeeks: core.cairoWeeks.length,
        weeks: core.cairoWeeks,
      }
      : {
        state: "not_applicable",
        coverage: null,
        distinctCairoWeeks: 0,
        weeks: [],
      },
    milestones: buildMilestones({
      observedAt,
      profileCreatedAt: profile.createdAt,
      researchState: profile.researchState,
      pilotState: profile.pilotState,
      pilotStartDate: profile.pilotStartDate,
      hadHistoricalParticipation: core.hadHistoricalParticipation,
      storeId: profile.storeId,
      priorLinkCount: core.priorStoreHistory.events.length,
      storeFacts,
      supportLite,
      readiness,
      firstRealOrder: core.firstRealOrder,
      firstCompletedRealSale: core.firstCompletedRealSale,
      cairoWeeks: core.cairoWeeks,
      coverage: coverage ?? { startsAt: observedAt, endsAt: observedAt },
    }),
    priorStoreHistory: core.priorStoreHistory,
  };
}

/**
 * Bounded, keyset-paginated read of effective manual journey evidence for a profile,
 * preserving each entry's historical `storeId` across relinks.
 */
export function listDiscoveryJourneyEvidence(
  db: Database,
  sessionToken: string | undefined,
  profileIdValue: unknown,
  query: DiscoveryJourneyEvidenceQuery | URLSearchParams = {},
): Promise<DiscoveryPage<DiscoveryJourneyEvidenceItem>> {
  return founderRead(db, sessionToken, async (tx) => {
    const profileId = assertUuid(profileIdValue, "profileId");
    const { storeId, cursor, limit } = parseEvidenceQuery(query);
    const [profile] = await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.id, profileId)).limit(1);
    if (!profile) throw new AppError("not_found", 404);

    const storeFilter = storeId ? sql`and store_id = ${storeId}` : sql``;
    const cursorFilter = cursor
      ? sql`and (occurred_at, id) < (${cursor.occurredAt}::timestamptz, ${cursor.id}::uuid)`
      : sql``;

    const rows = await tx.execute<DiscoveryJourneyEvidenceItem>(sql`
      with effective_journey as (
        select
          e.id, e.profile_id, e.store_id, e.journey_key, e.merchant_activity,
          e.independently_completed, e.real_commerce, e.source, e.occurred_at, e.created_at, e.supersedes_id
        from discovery_notes e
        where ${effectiveJourneyFilter(profileId)}
      )
      select
        id,
        profile_id as "profileId",
        store_id as "storeId",
        journey_key as "journeyKey",
        merchant_activity as "merchantActivity",
        independently_completed as "independentlyCompleted",
        real_commerce as "realCommerce",
        source,
        to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "occurredAt",
        to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "createdAt",
        supersedes_id as "supersedesId"
      from effective_journey
      where true ${storeFilter} ${cursorFilter}
      order by occurred_at desc, id desc
      limit ${limit + 1}
    `);

    const all = [...rows];
    const items = all.slice(0, limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor: last && all.length > limit ? `${last.occurredAt}.${last.id}` : null,
    };
  });
}
