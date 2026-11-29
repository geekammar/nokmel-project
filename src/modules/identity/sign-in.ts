import { eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { users } from "@/db/schema";
import { AppError } from "./errors";
import { verifyAgainstDummyPassword, verifyPassword } from "./password";
import { issueSession, type IssuedSession } from "./sessions";
import { LOGIN_THROTTLE, resetThrottle, takeThrottleSlot, throttleKey } from "./throttle";
import { normalizeEmail, assertPassword } from "./validation";

export type SignInResult = {
  session: IssuedSession;
  user: { id: string; email: string; isPlatformAdmin: boolean };
};

export async function signIn(
  db: Database,
  input: { email: unknown; password: unknown; ipHash: string; now?: Date },
): Promise<SignInResult> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);
  const password = assertPassword(input.password);
  const key = throttleKey("login", email, input.ipHash);
  const slot = await takeThrottleSlot(db, key, LOGIN_THROTTLE, now);
  if (!slot.allowed) {
    throw new AppError("rate_limited", 429, { retryAfterSeconds: slot.retryAfterSeconds });
  }

  const accountKey = throttleKey("login-account", email);
  const accountSlot = await takeThrottleSlot(db, accountKey, { ...LOGIN_THROTTLE, maxAttempts: 16 }, now);
  if (!accountSlot.allowed) {
    throw new AppError("rate_limited", 429, { retryAfterSeconds: accountSlot.retryAfterSeconds });
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      passwordHash: users.passwordHash,
      status: users.status,
      isPlatformAdmin: users.isPlatformAdmin,
    })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (!user) {
    await verifyAgainstDummyPassword(password);
    throw new AppError("invalid_credentials", 401);
  }

  const valid = await verifyPassword(user.passwordHash, password);
  if (!valid) throw new AppError("invalid_credentials", 401);
  if (user.status !== "active") throw new AppError("account_disabled", 403);

  const session = await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, user.id))
      .for("update")
      .limit(1);
    if (!current || current.status !== "active") throw new AppError("account_disabled", 403);
    const issued = await issueSession(tx, user.id, now);
    await resetThrottle(tx, key, now);
    await resetThrottle(tx, accountKey, now);
    return issued;
  });

  return {
    session,
    user: { id: user.id, email: user.email, isPlatformAdmin: user.isPlatformAdmin },
  };
}
