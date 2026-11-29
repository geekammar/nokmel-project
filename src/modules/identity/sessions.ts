import { and, eq, gt, isNull } from "drizzle-orm";
import type { Database, Executor } from "@/db/types";
import { sessions, users } from "@/db/schema";
import { generateOpaqueToken, hashToken } from "./tokens";

export type Principal = {
  userId: string;
  email: string;
  isPlatformAdmin: boolean;
  sessionId: string;
  csrfTokenHash: string;
  sessionExpiresAt: Date;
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
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(rawToken)),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, now),
        eq(users.status, "active"),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function revokeSession(executor: Executor, sessionId: string, now = new Date()): Promise<void> {
  await executor
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)));
}
