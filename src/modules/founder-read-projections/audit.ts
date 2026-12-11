import "server-only";

import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { administrativeAuditAction, administrativeAuditEvents as events, administrativeAuditReason } from "@/db/schema";
import type { Database } from "@/db/types";
import { AppError, assertUuid } from "@/modules/identity";
import { founderRead } from "./founder-read";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const QUERY_FIELDS: ReadonlySet<string> = new Set(["storeId", "action", "reason", "targetId", "limit", "cursor"]);

type Action = (typeof administrativeAuditAction.enumValues)[number];
type Reason = (typeof administrativeAuditReason.enumValues)[number];

export type AdministrativeAuditQuery = {
  /** A store UUID, or null for platform-only events. No unscoped listing. */
  storeId: string | null;
  action?: Action;
  reason?: Reason;
  targetId?: string;
  limit?: number;
  cursor?: string;
};

type AdministrativeAuditItem = {
  id: string;
  occurredAt: string;
  actorUserId: string;
  action: Action;
  targetId: string;
  storeId: string | null;
  outcome: "succeeded";
  reason: Reason;
  correlationId: string | null;
  operationId: string | null;
  invitationRole: (typeof events.$inferSelect)["invitationRole"];
  previousInvitationId: string | null;
};

export type AdministrativeAuditPage = {
  items: AdministrativeAuditItem[];
  nextCursor: string | null;
};

export function listAdministrativeAudit(
  db: Database,
  sessionToken: string | undefined,
  query: AdministrativeAuditQuery,
): Promise<AdministrativeAuditPage> {
  return founderRead(db, sessionToken, async (tx) => {
    if (!query || typeof query !== "object" || Reflect.ownKeys(query).some(
      (key) => typeof key !== "string" || !QUERY_FIELDS.has(key),
    )) throw new AppError("invalid_input", 400);

    const storeId = query.storeId === null ? null : assertUuid(query.storeId, "storeId");
    const { action, reason } = query;
    if (action !== undefined && !administrativeAuditAction.enumValues.includes(action)) {
      throw new AppError("invalid_input", 400, { field: "action" });
    }
    if (reason !== undefined && !administrativeAuditReason.enumValues.includes(reason)) {
      throw new AppError("invalid_input", 400, { field: "reason" });
    }
    const targetId = query.targetId === undefined ? undefined : assertUuid(query.targetId, "targetId");
    const cursor = query.cursor === undefined ? undefined : assertUuid(query.cursor, "cursor");
    const limit = query.limit === undefined ? DEFAULT_LIMIT : query.limit;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
      throw new AppError("invalid_input", 400, { field: "limit" });
    }

    // Store and target references are historical. Match the audit row itself
    // rather than joining live resources that may since have been deleted.
    const scope = and(
      storeId === null ? and(isNull(events.storeId), isNull(events.discoveryStoreId))
        : or(eq(events.storeId, storeId), eq(events.discoveryStoreId, storeId)),
      action === undefined ? undefined : eq(events.action, action),
      reason === undefined ? undefined : eq(events.reason, reason),
      targetId === undefined ? undefined : eq(events.targetId, targetId),
    );
    // Keep PostgreSQL's microsecond precision at the page boundary.
    const occurredAt = sql<string>`to_char(${events.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
    const [boundary] = cursor
      ? await tx.select({ occurredAt }).from(events).where(and(scope, eq(events.id, cursor))).limit(1)
      : [];
    if (cursor && !boundary) throw new AppError("invalid_input", 400, { field: "cursor" });

    const rows = await tx.select({
      id: events.id,
      occurredAt,
      actorUserId: events.actorUserId,
      action: events.action,
      targetId: events.targetId,
      storeId: sql<string | null>`coalesce(${events.storeId}, ${events.discoveryStoreId})`,
      outcome: events.outcome,
      reason: events.reason,
      correlationId: events.correlationId,
      operationId: events.operationId,
      invitationRole: events.invitationRole,
      previousInvitationId: events.previousInvitationId,
    }).from(events).where(and(
      scope,
      boundary ? sql`(${events.occurredAt}, ${events.id}) < (${boundary.occurredAt}::timestamptz, ${cursor}::uuid)` : undefined,
    )).orderBy(desc(events.occurredAt), desc(events.id)).limit(limit + 1);

    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items[limit - 1].id : null };
  });
}
