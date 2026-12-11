import { and, eq, gt, isNull } from "drizzle-orm";
import type { Database, Executor, Transaction } from "@/db/types";
import { founderMfaFactors, sessions, users } from "@/db/schema";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { AppError } from "./errors";
import { databaseTime, lockIdentityUsers, usableMfaFactor } from "./mfa-state";
import { equalToken, generateOpaqueToken, hashToken, isOpaqueToken } from "./tokens";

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
  if (!isOpaqueToken(rawToken)) return null;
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

export function assertSessionCsrfProof(
  csrfTokenHash: string,
  cookie: string | undefined,
  header: string | null | undefined,
): void {
  if (!cookie || !header || !equalToken(cookie, header) || !equalToken(hashToken(header), csrfTokenHash)) {
    throw new AppError("csrf_rejected", 403);
  }
}

async function revokeLockedUserSession(
  tx: Transaction,
  user: Pick<typeof users.$inferSelect, "id" | "isPlatformAdmin">,
  sessionId: string,
  now: Date,
): Promise<boolean> {
  const [revoked] = await tx.update(sessions).set({ revokedAt: now })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, user.id), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  if (!revoked) return false;
  if (user.isPlatformAdmin) {
    await appendAdministrativeAudit(tx, {
      action: "founder.sessions.revoke", actorUserId: user.id, targetId: user.id, outcome: "succeeded", reason: "routine",
    });
  }
  return true;
}

// A presented session can be revoked without being usable for authorization.
// Return only whether this request committed a revocation, never a Principal.
export async function revokePresentedSession(
  db: Database,
  rawToken: string | undefined,
  csrfCookie: string | undefined,
  csrfHeader: string | null,
): Promise<boolean> {
  if (!isOpaqueToken(rawToken)) return false;
  const tokenHash = hashToken(rawToken);
  return db.transaction(async (tx) => {
    const [candidate] = await tx.select({ userId: sessions.userId }).from(sessions)
      .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)));
    if (!candidate) return false;

    // Match the identity write order and recheck session state after acquiring the user lock.
    const [user] = await lockIdentityUsers(tx, candidate.userId);
    if (!user) return false;
    const now = await databaseTime(tx);
    const [session] = await tx.select({ id: sessions.id, csrfTokenHash: sessions.csrfTokenHash })
      .from(sessions).where(and(
        eq(sessions.tokenHash, tokenHash), eq(sessions.userId, user.id),
        isNull(sessions.revokedAt), gt(sessions.expiresAt, now),
      ));
    if (!session) return false;
    assertSessionCsrfProof(session.csrfTokenHash, csrfCookie, csrfHeader);
    if (!await revokeLockedUserSession(tx, user, session.id, now)) {
      throw new Error("Presented session revocation did not complete.");
    }
    return true;
  });
}

export async function revokeSession(db: Database, sessionId: string, now = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    const [session] = await tx.select({ userId: sessions.userId }).from(sessions).where(eq(sessions.id, sessionId));
    if (!session) return;
    const [user] = await lockIdentityUsers(tx, session.userId);
    if (user) await revokeLockedUserSession(tx, user, sessionId, now);
  });
}
