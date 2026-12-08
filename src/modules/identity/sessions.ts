import { and, eq, gt, isNull } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { founderMfaFactors, sessions, users } from "@/db/schema";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { AppError } from "./errors";
import { lockIdentityUsers, usableMfaFactor } from "./mfa-state";
import { generateOpaqueToken, hashToken } from "./tokens";

export type Principal = {
  userId: string;
  email: string;
  isPlatformAdmin: boolean;
  sessionId: string;
  csrfTokenHash: string;
  sessionExpiresAt: Date;
  mfaVerifiedAt?: Date;
};

export type IssuedSession = {
  sessionId: string;
  sessionToken: string;
  csrfToken: string;
  expiresAt: Date;
};

export function sessionTtlSeconds(): number {
  const configured = Number.parseInt(process.env.SESSION_TTL_HOURS ?? "", 10);
  const hours = Number.isFinite(configured) && configured >= 1 && configured <= 720 ? configured : 168;
  return hours * 60 * 60;
}

export async function issueSession(
  executor: Executor,
  userId: string,
  now = new Date(),
): Promise<IssuedSession> {
  return executor.transaction(async (tx) => {
    const [user] = await lockIdentityUsers(tx, userId);
    if (!user || user.status !== "active" || user.isPlatformAdmin) throw new AppError("forbidden", 403);
    return insertSession(tx, userId, now);
  });
}

// Internal to identity. Only the MFA verification transaction supplies evidence.
export async function insertSession(
  executor: Executor,
  userId: string,
  now: Date,
  evidence?: { mfaGeneration: string; mfaVerifiedAt: Date },
): Promise<IssuedSession> {
  const sessionToken = generateOpaqueToken();
  const csrfToken = generateOpaqueToken();
  const expiresAt = new Date(now.getTime() + sessionTtlSeconds() * 1000);
  const [created] = await executor
    .insert(sessions)
    .values({
      userId,
      tokenHash: hashToken(sessionToken),
      csrfTokenHash: hashToken(csrfToken),
      createdAt: now,
      expiresAt,
      ...evidence,
    })
    .returning({ id: sessions.id });

  return { sessionId: created.id, sessionToken, csrfToken, expiresAt };
}

export async function authenticateSession(
  db: Database,
  rawToken: string | undefined,
  now = new Date(),
): Promise<Principal | null> {
  if (!rawToken || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) return null;
  const [row] = await db
    .select({
      sessionId: sessions.id,
      csrfTokenHash: sessions.csrfTokenHash,
      sessionExpiresAt: sessions.expiresAt,
      userId: users.id,
      email: users.email,
      isPlatformAdmin: users.isPlatformAdmin,
      mfaGeneration: sessions.mfaGeneration,
      mfaVerifiedAt: sessions.mfaVerifiedAt,
      factor: founderMfaFactors,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(founderMfaFactors, and(eq(founderMfaFactors.userId, users.id), eq(founderMfaFactors.generation, sessions.mfaGeneration)))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(rawToken)),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
        eq(users.status, "active"),
      ),
    )
    .limit(1);

  if (!row) return null;
  const { factor, mfaGeneration, mfaVerifiedAt, ...principal } = row;
  if (!principal.isPlatformAdmin) return principal;
  if (!mfaGeneration || !mfaVerifiedAt || !usableMfaFactor(factor)) return null;
  return { ...principal, mfaVerifiedAt };
}

export async function revokeSession(db: Database, sessionId: string, now = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const [session] = await tx.select({ userId: sessions.userId }).from(sessions).where(eq(sessions.id, sessionId));
    if (!session) return;
    const [user] = await lockIdentityUsers(tx, session.userId);
    if (!user) return;
    const [revoked] = await tx.update(sessions).set({ revokedAt: now })
      .where(and(eq(sessions.id, sessionId), eq(sessions.userId, user.id), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    if (revoked && user.isPlatformAdmin) {
      await appendAdministrativeAudit(tx, {
        action: "founder.sessions.revoke", actorUserId: user.id, targetId: user.id, outcome: "succeeded", reason: "routine",
      });
    }
  });
}
