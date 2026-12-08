import "server-only";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { founderMfaChallenges, founderMfaFactors, founderRecoveryCodes, sessions, users } from "@/db/schema";
import type { Transaction } from "@/db/types";
import { AppError } from "./errors";
import { decryptMfaSeed } from "./mfa-secrets";

export const MFA_FRESH_MS = 300_000;

export function hasFreshMfa(verifiedAt: Date | null | undefined, now: Date): boolean {
  if (!verifiedAt) return false;
  const age = now.getTime() - verifiedAt.getTime();
  return age >= 0 && age < MFA_FRESH_MS;
}

export async function databaseTime(tx: Transaction): Promise<Date> {
  const [row] = await tx.execute<{ ms: number }>(sql`select floor(extract(epoch from clock_timestamp()) * 1000)::float8 as ms`);
  return new Date(row.ms);
}

// All founder writes lock users first (UUID order for multiple accounts), then
// factor -> session/challenge. Sample the clock after lock acquisition.
export async function lockIdentityUsers(tx: Transaction, ...ids: string[]): Promise<(typeof users.$inferSelect)[]> {
  return await tx.select().from(users).where(inArray(users.id, ids)).orderBy(users.id).for("update");
}

export async function lockFounder(tx: Transaction, userId: string) {
  const [user] = await lockIdentityUsers(tx, userId);
  if (!user?.isPlatformAdmin || user.status !== "active") throw new AppError("forbidden", 403);
  return user;
}

export async function lockMfaFactor(tx: Transaction, userId: string): Promise<typeof founderMfaFactors.$inferSelect | undefined> {
  const [factor] = await tx.select().from(founderMfaFactors).where(eq(founderMfaFactors.userId, userId)).for("update");
  return factor;
}

export function usableMfaFactor(factor: {
  userId: string;
  generation: string;
  encryptedSeed: string;
  lastAcceptedStep: number | null;
} | undefined | null): boolean {
  if (!factor || factor.lastAcceptedStep === null) return false;
  try {
    decryptMfaSeed(factor.encryptedSeed, factor.userId, factor.generation);
    return true;
  } catch {
    return false;
  }
}

export async function revokeFounderAccess(tx: Transaction, userId: string, now: Date, clearFactor: boolean) {
  const revoked = await tx.update(sessions).set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt))).returning({ id: sessions.id });
  const challenges = await tx.delete(founderMfaChallenges).where(eq(founderMfaChallenges.userId, userId))
    .returning({ id: founderMfaChallenges.userId });
  let cleared = false;
  if (clearFactor) {
    const codes = await tx.delete(founderRecoveryCodes).where(eq(founderRecoveryCodes.userId, userId))
      .returning({ id: founderRecoveryCodes.userId });
    const factors = await tx.delete(founderMfaFactors).where(eq(founderMfaFactors.userId, userId))
      .returning({ id: founderMfaFactors.userId });
    cleared = codes.length > 0 || factors.length > 0;
  }
  return revoked.length > 0 || challenges.length > 0 || cleared;
}
