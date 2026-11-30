import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { Database } from "@/db/types";
import { schedulerLeases } from "@/db/schema";
import {
  NOTIFICATION_BATCH_LIMIT,
  NOTIFICATION_SCHEDULER_LEASE_MS,
  type NotificationTransport,
} from "./contracts";
import {
  dispatchAllNotifications,
  emptyDispatchSummary,
  type NotificationDispatchSummary,
} from "./dispatcher";

const SCHEDULER_KEY = "notifications";

export type ExpiryRunResult = {
  examined: number;
  expired: number;
};

export type NotificationExpiryRunner = (input: {
  now: Date;
  limit: number;
}) => Promise<ExpiryRunResult>;

export type NotificationSchedulerResult =
  | {
      status: "skipped";
      reason: "lease_busy";
    }
  | {
      status: "completed";
      generation: number;
      dispatch: NotificationDispatchSummary;
      expiry: ExpiryRunResult;
      errorCodes: string[];
    };

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^[a-z0-9_]{1,64}$/.test(code)) return code;
  }
  return "internal";
}

async function claimSchedulerLease(
  db: Database,
  input: { owner: string; now: Date; leaseMs: number },
): Promise<number | null> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`scheduler:${SCHEDULER_KEY}`}))`,
    );
    const [existing] = await tx
      .select()
      .from(schedulerLeases)
      .where(eq(schedulerLeases.key, SCHEDULER_KEY))
      .for("update")
      .limit(1);
    if (!existing) {
      const [created] = await tx
        .insert(schedulerLeases)
        .values({
          key: SCHEDULER_KEY,
          owner: input.owner,
          leaseUntil: new Date(input.now.getTime() + input.leaseMs),
          generation: 1,
          lastStartedAt: input.now,
          updatedAt: input.now,
        })
        .returning({ generation: schedulerLeases.generation });
      return created.generation;
    }
    if (existing.leaseUntil.getTime() > input.now.getTime()) return null;
    const [updated] = await tx
      .update(schedulerLeases)
      .set({
        owner: input.owner,
        leaseUntil: new Date(input.now.getTime() + input.leaseMs),
        generation: existing.generation + 1,
        lastStartedAt: input.now,
        updatedAt: input.now,
      })
      .where(
        eq(schedulerLeases.key, SCHEDULER_KEY),
      )
      .returning({ generation: schedulerLeases.generation });
    return updated.generation;
  });
}

async function releaseSchedulerLease(
  db: Database,
  input: {
    owner: string;
    generation: number;
    now: Date;
    result: Record<string, unknown>;
  },
): Promise<void> {
  await db
    .update(schedulerLeases)
    .set({
      leaseUntil: input.now,
      lastFinishedAt: input.now,
      lastResult: input.result,
      updatedAt: input.now,
    })
    .where(
      sql`${schedulerLeases.key} = ${SCHEDULER_KEY} and ${schedulerLeases.owner} = ${input.owner} and ${schedulerLeases.generation} = ${input.generation}`,
    );
}

function parseBound(value: number | undefined, fallback: number): number {
  const parsed = value ?? fallback;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 100) {
    throw new Error("Scheduler limits must be integers between 1 and 100.");
  }
  return parsed;
}

export async function runNotificationScheduler(
  db: Database,
  input: {
    transport: NotificationTransport;
    runExpiry: NotificationExpiryRunner;
    now?: Date;
    owner?: string;
    leaseMs?: number;
    eventLimit?: number;
    intentLimit?: number;
    expiryLimit?: number;
  },
): Promise<NotificationSchedulerResult> {
  const now = input.now ?? new Date();
  const owner = input.owner ?? `notification-scheduler-${randomUUID()}`;
  const leaseMs = input.leaseMs ?? NOTIFICATION_SCHEDULER_LEASE_MS;
  const eventLimit = parseBound(input.eventLimit, NOTIFICATION_BATCH_LIMIT);
  const intentLimit = parseBound(input.intentLimit, NOTIFICATION_BATCH_LIMIT);
  const expiryLimit = parseBound(input.expiryLimit, NOTIFICATION_BATCH_LIMIT);
  const generation = await claimSchedulerLease(db, { owner, now, leaseMs });
  if (generation === null) return { status: "skipped", reason: "lease_busy" };

  let dispatch = emptyDispatchSummary();
  let expiry: ExpiryRunResult = { examined: 0, expired: 0 };
  const errorCodes: string[] = [];
  try {
    try {
      dispatch = await dispatchAllNotifications(db, {
        transport: input.transport,
        now,
        eventLimit,
        intentLimit,
        owner,
      });
    } catch (error) {
      errorCodes.push(`dispatch_${errorCode(error)}`);
    }
    try {
      expiry = await input.runExpiry({ now, limit: expiryLimit });
    } catch (error) {
      errorCodes.push(`expiry_${errorCode(error)}`);
    }
    return { status: "completed", generation, dispatch, expiry, errorCodes };
  } finally {
    await releaseSchedulerLease(db, {
      owner,
      generation,
      now: new Date(),
      result: {
        dispatch,
        expiry,
        errorCodes,
      },
    });
  }
}
