import { eq } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { authThrottles } from "@/db/schema";
import { hashToken } from "./tokens";

export type ThrottlePolicy = {
  maxAttempts: number;
  windowSeconds: number;
  blockSeconds: number;
};

export const LOGIN_THROTTLE: ThrottlePolicy = {
  maxAttempts: 8,
  windowSeconds: 10 * 60,
  blockSeconds: 10 * 60,
};

export const INVITATION_THROTTLE: ThrottlePolicy = {
  maxAttempts: 40,
  windowSeconds: 10 * 60,
  blockSeconds: 10 * 60,
};

export function throttleKey(scope: string, ...values: string[]): string {
  return hashToken([scope, ...values].join("\u0000"));
}

export async function takeThrottleSlot(
  db: Database,
  keyHash: string,
  policy: ThrottlePolicy,
  now = new Date(),
): Promise<{ allowed: boolean; retryAfterSeconds?: number }> {
  return db.transaction(async (tx) => {
    await tx
      .insert(authThrottles)
      .values({ keyHash, attempts: 0, windowStartedAt: now, updatedAt: now })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(authThrottles)
      .where(eq(authThrottles.keyHash, keyHash))
      .for("update");

    if (row.blockedUntil && row.blockedUntil.getTime() > now.getTime()) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((row.blockedUntil.getTime() - now.getTime()) / 1000)),
      };
    }

    const windowExpired =
      now.getTime() - row.windowStartedAt.getTime() >= policy.windowSeconds * 1000;
    const blockedExpired = row.blockedUntil !== null;
    const reset = windowExpired || blockedExpired;
    const attempts = reset ? 1 : row.attempts + 1;
    const blockedUntil =
      attempts > policy.maxAttempts ? new Date(now.getTime() + policy.blockSeconds * 1000) : null;

    await tx
      .update(authThrottles)
      .set({
        attempts,
        windowStartedAt: reset ? now : row.windowStartedAt,
        blockedUntil,
        updatedAt: now,
      })
      .where(eq(authThrottles.keyHash, keyHash));

    if (blockedUntil) {
      return { allowed: false, retryAfterSeconds: policy.blockSeconds };
    }
    return { allowed: true };
  });
}

export async function resetThrottle(db: Executor, keyHash: string, now = new Date()): Promise<void> {
  await db
    .update(authThrottles)
    .set({ attempts: 0, blockedUntil: null, windowStartedAt: now, updatedAt: now })
    .where(eq(authThrottles.keyHash, keyHash));
}
