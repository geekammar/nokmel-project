import "server-only";

import { sql } from "drizzle-orm";
import type { Database } from "@/db/types";
import { founderRead } from "@/modules/founder-read-projections";
import type { DiscoveryAttention } from "./contracts";
import { allowFields, discoveryInt, discoveryObject } from "./validation";

export const DISCOVERY_ATTENTION_LIMIT = 20;
const REVIEW_WINDOW_DAYS = 3;
const cairoDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
});

/** Reporting dates use the Cairo calendar; timestamps in storage remain UTC. */
export function cairoDateOf(now: Date): string {
  const parts = Object.fromEntries(cairoDate.formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function addCalendarDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function listDiscoveryAttention(
  db: Database,
  sessionToken: string | undefined,
  query: { limit?: unknown } = {},
): Promise<DiscoveryAttention[]> {
  return founderRead(db, sessionToken, async (tx, now) => {
    const input = discoveryObject(query);
    allowFields(input, ["limit"]);
    const limit = input.limit === undefined ? DISCOVERY_ATTENTION_LIMIT
      : discoveryInt(
        typeof input.limit === "string" && /^\d{1,2}$/.test(input.limit) ? Number(input.limit) : input.limit,
        "limit", 1, DISCOVERY_ATTENTION_LIMIT,
      );
    const today = cairoDateOf(now);
    const reviewThrough = addCalendarDays(today, REVIEW_WINDOW_DAYS);
    // X01 is manual and bounded: evidenceAt stays null because no note content,
    // inferred activity or automatic churn signal participates in this view.
    const rows = await tx.execute<{
      profile_id: string;
      display_name: string;
      reason: DiscoveryAttention["reason"];
      evidence_at: string | null;
      next_action: string | null;
      due_date: string | null;
    }>(sql`
      with candidates as (
        select p.id as profile_id, p.display_name, 'follow_up_due'::text as reason,
               null::text as evidence_at, p.next_action,
               to_char(p.follow_up_date, 'YYYY-MM-DD') as due_date,
               case when p.follow_up_date < ${today}::date then 0 else 2 end as priority
        from discovery_profiles p
        where p.archived_at is null
          and (p.pilot_state is null or p.pilot_state <> 'stopped')
          and p.follow_up_date is not null
          and p.follow_up_date <= ${today}::date
        union all
        select p.id, p.display_name, 'review_due'::text, null::text, p.next_action,
               to_char(p.pilot_review_date, 'YYYY-MM-DD'),
               case when p.pilot_review_date < ${today}::date then 1 else 3 end
        from discovery_profiles p
        where p.archived_at is null
          and (p.pilot_state is null or p.pilot_state <> 'stopped')
          and p.pilot_review_date is not null
          and p.pilot_review_date <= ${reviewThrough}::date
        union all
        -- A baseline is any effective before observation; a retracted or
        -- superseded baseline never counts as present.
        select p.id, p.display_name, 'missing_baseline'::text, null::text, p.next_action, null::text, 4
        from discovery_profiles p
        where p.archived_at is null
          and p.pilot_state = 'participating'
          and not exists (
            select 1 from value_observations baseline
            where baseline.profile_id = p.id
              and baseline.store_id is not distinct from p.store_id
              and baseline.phase = 'before'
              and baseline.retraction_reason is null
              and not exists (
                select 1 from value_observations successor where successor.supersedes_id = baseline.id
              )
          )
      )
      select profile_id, display_name, reason, evidence_at, next_action, due_date
      from candidates
      order by priority, due_date asc nulls last, profile_id
      limit ${limit}
    `);
    return rows.map((row) => ({
      profileId: row.profile_id,
      displayName: row.display_name,
      reason: row.reason,
      evidenceAt: row.evidence_at,
      nextAction: row.next_action,
      dueDate: row.due_date,
    }));
  });
}
