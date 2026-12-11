import "server-only";

import { and, desc, eq, gt, inArray, isNotNull, isNull, lte, notExists, or, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { discoveryChannel, discoveryPilotState, discoveryProfiles as profiles, discoverySegment, stores } from "@/db/schema";
import type { Database } from "@/db/types";
import { founderRead } from "@/modules/founder-read-projections";
import { AppError, assertUuid } from "@/modules/identity";
import type { DiscoveryPage } from "./contracts";
import { allowFields, discoveryDate, discoveryEnum, discoveryInstant, discoveryInt, discoveryObject, discoveryText, invalid } from "./validation";

const archiveFilters = ["active", "archived", "all"] as const;
const followUpFilters = ["due", "upcoming", "unset"] as const;
const commonFields = ["q", "limit", "cursor"];
const profileFilters = ["segment", "primaryChannel", "pilotState", "archive", "followUp", "followUpFrom", "followUpThrough"];
const cairoDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
});

export type DiscoveryDirectoryQuery = {
  q?: string;
  limit?: number;
  cursor?: string;
  segment?: (typeof discoverySegment.enumValues)[number] | "unknown";
  primaryChannel?: (typeof discoveryChannel.enumValues)[number] | "unknown";
  pilotState?: (typeof discoveryPilotState.enumValues)[number] | "unknown";
  archive?: (typeof archiveFilters)[number];
  followUp?: (typeof followUpFilters)[number];
  followUpFrom?: string;
  followUpThrough?: string;
};
export type DiscoveryStoreQuery = Pick<DiscoveryDirectoryQuery, "q" | "limit" | "cursor">;

const utc = (column: AnyPgColumn) =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const summaryFields = {
  id: profiles.id, displayName: profiles.displayName, businessName: profiles.businessName,
  country: profiles.country, market: profiles.market,
  category: profiles.category, segment: profiles.segment, primaryChannel: profiles.primaryChannel,
  researchState: profiles.researchState, pilotState: profiles.pilotState, pilotType: profiles.pilotType,
  pilotReviewDate: profiles.pilotReviewDate, followUpDate: profiles.followUpDate, nextAction: profiles.nextAction,
  storeId: profiles.storeId, storeName: stores.name, archived: sql<boolean>`${profiles.archivedAt} is not null`,
  revision: profiles.revision, createdAt: utc(profiles.createdAt),
};

const detailFields = {
  ...summaryFields,
  otherChannels: profiles.otherChannels, weeklyOrdersMin: profiles.weeklyOrdersMin, weeklyOrdersMax: profiles.weeklyOrdersMax,
  catalogSizeMin: profiles.catalogSizeMin, catalogSizeMax: profiles.catalogSizeMax, variantComplexity: profiles.variantComplexity,
  tools: profiles.tools, teamSize: profiles.teamSize, deviceContext: profiles.deviceContext,
  paymentWorkflow: profiles.paymentWorkflow, shippingWorkflow: profiles.shippingWorkflow,
  recruitmentSource: profiles.recruitmentSource, primaryProblem: profiles.primaryProblem,
  reasonForInterest: profiles.reasonForInterest, evidenceContext: profiles.evidenceContext,
  interviewDate: profiles.interviewDate, pilotStartDate: profiles.pilotStartDate, pilotEndDate: profiles.pilotEndDate,
  archivedAt: sql<string | null>`${utc(profiles.archivedAt)}`, archivedBy: profiles.archivedBy,
  updatedAt: utc(profiles.updatedAt), createdBy: profiles.createdBy, updatedBy: profiles.updatedBy,
};

type Cursor = { createdAt: string; id: string };

function page<T extends Cursor>(rows: T[], limit: number): DiscoveryPage<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: last && rows.length > limit ? `${last.createdAt}.${last.id}` : null };
}

function before(cursor: Cursor | undefined, createdAt: AnyPgColumn, id: AnyPgColumn) {
  return cursor ? sql`(${createdAt}, ${id}) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)` : undefined;
}

function readQuery(value: unknown, fields: readonly string[]) {
  let input: Record<string, unknown>;
  if (value instanceof URLSearchParams) {
    input = Object.create(null) as Record<string, unknown>;
    for (const [key, entry] of value) {
      if (Object.hasOwn(input, key) || !fields.includes(key)) invalid();
      input[key] = entry;
    }
  } else {
    input = discoveryObject(value);
    allowFields(input, fields);
  }
  const { q, limit, cursor } = input;
  let parsedCursor: Cursor | undefined;
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || cursor.length !== 64 || cursor[27] !== ".") invalid("cursor");
    parsedCursor = { createdAt: discoveryInstant(cursor.slice(0, 27), "cursor"), id: assertUuid(cursor.slice(28), "cursor") };
  }
  return {
    input, cursor: parsedCursor,
    prefix: q === undefined ? undefined : discoveryText(q, "q", 100).replace(/[\\%_]/g, "\\$&"),
    limit: limit === undefined ? 20 : discoveryInt(
      typeof limit === "string" && /^\d{1,2}$/.test(limit) ? Number(limit) : limit, "limit", 1, 50,
    ),
  };
}

function prefixMatch(column: AnyPgColumn, prefix: string | undefined) {
  return prefix === undefined ? undefined : sql`lower(${column}) like lower(${`${prefix}%`})`;
}

export function getDiscoveryProfile(db: Database, sessionToken: string | undefined, profileIdValue: unknown) {
  return founderRead(db, sessionToken, async (tx) => {
    const id = assertUuid(profileIdValue, "profileId");
    const [profile] = await tx.select(detailFields).from(profiles)
      .leftJoin(stores, eq(stores.id, profiles.storeId)).where(eq(profiles.id, id)).limit(1);
    if (!profile) throw new AppError("not_found", 404);
    return profile;
  });
}

export function listDiscoveryProfiles(db: Database, sessionToken: string | undefined, query: DiscoveryDirectoryQuery | URLSearchParams = {}) {
  return founderRead(db, sessionToken, async (tx, now) => {
    const { input, cursor, prefix, limit } = readQuery(query, [...commonFields, ...profileFilters]);
    const archive = input.archive === undefined ? "active" : discoveryEnum(input.archive, "archive", archiveFilters);
    const followUp = input.followUp === undefined ? undefined : discoveryEnum(input.followUp, "followUp", followUpFilters);
    const from = input.followUpFrom === undefined ? undefined : discoveryDate(input.followUpFrom, "followUpFrom");
    const through = input.followUpThrough === undefined ? undefined : discoveryDate(input.followUpThrough, "followUpThrough");
    if ((from && through && from > through) || (followUp === "unset" && (from || through))) invalid("followUp");
    const calendar = Object.fromEntries(cairoDate.formatToParts(now).map(({ type, value }) => [type, value]));
    const today = `${calendar.year}-${calendar.month}-${calendar.day}`;
    const rows = await tx.select(summaryFields).from(profiles)
      .leftJoin(stores, eq(stores.id, profiles.storeId))
      .where(and(
        before(cursor, profiles.createdAt, profiles.id),
        or(prefixMatch(profiles.displayName, prefix), prefixMatch(profiles.businessName, prefix)),
        archive === "all" ? undefined : archive === "active" ? isNull(profiles.archivedAt) : isNotNull(profiles.archivedAt),
        knownFilter(profiles.segment, input.segment, "segment", discoverySegment.enumValues),
        knownFilter(profiles.primaryChannel, input.primaryChannel, "primaryChannel", discoveryChannel.enumValues),
        knownFilter(profiles.pilotState, input.pilotState, "pilotState", discoveryPilotState.enumValues),
        followUp === "unset" ? isNull(profiles.followUpDate) : followUp === "due" ? lte(profiles.followUpDate, today)
          : followUp === "upcoming" ? gt(profiles.followUpDate, today) : undefined,
        from ? sql`${profiles.followUpDate} >= ${from}::date` : undefined,
        through ? lte(profiles.followUpDate, through) : undefined,
      )).orderBy(desc(profiles.createdAt), desc(profiles.id)).limit(limit + 1);
    return page(rows, limit);
  });
}

function knownFilter<T extends string>(column: AnyPgColumn, value: unknown, field: string, choices: readonly T[]) {
  if (value === undefined) return undefined;
  if (value === "unknown") return isNull(column);
  return eq(column, discoveryEnum(value, field, choices));
}

export function listUnlinkedDiscoveryStores(db: Database, sessionToken: string | undefined, query: DiscoveryStoreQuery | URLSearchParams = {}) {
  return founderRead(db, sessionToken, async (tx) => {
    const { cursor, prefix, limit } = readQuery(query, commonFields);
    const rows = await tx.select({
      id: stores.id, name: stores.name, lifecycleStatus: stores.status, createdAt: utc(stores.createdAt),
    }).from(stores).where(and(
      before(cursor, stores.createdAt, stores.id), prefixMatch(stores.name, prefix),
      notExists(tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.storeId, stores.id))),
    )).orderBy(desc(stores.createdAt), desc(stores.id)).limit(limit + 1);
    return page(rows, limit);
  });
}

/** Bounded lookup used only to label historical store evidence; never for authorization. */
export function getDiscoveryStoreLabels(
  db: Database, sessionToken: string | undefined, idsValue: unknown,
) {
  return founderRead(db, sessionToken, async (tx) => {
    if (!Array.isArray(idsValue) || idsValue.length === 0 || idsValue.length > 20) invalid("storeIds");
    const ids = idsValue.map((id) => assertUuid(id, "storeIds"));
    if (new Set(ids).size !== ids.length) invalid("storeIds");
    return tx.select({ id: stores.id, name: stores.name, lifecycleStatus: stores.status }).from(stores)
      .where(inArray(stores.id, ids));
  });
}

export type DiscoveryProfile = Awaited<ReturnType<typeof getDiscoveryProfile>>;
export type DiscoverySummary = Awaited<ReturnType<typeof listDiscoveryProfiles>>["items"][number];
export type DiscoveryUnlinkedStore = Awaited<ReturnType<typeof listUnlinkedDiscoveryStores>>["items"][number];
