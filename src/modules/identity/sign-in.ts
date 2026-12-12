import { eq } from "drizzle-orm";
import type { Database } from "@/db/types";
import { users } from "@/db/schema";
import { AppError } from "./errors";
import { createPasswordChallenge } from "./mfa";
import { verifyAgainstDummyPassword, verifyPassword } from "./password";
import { issueSession, type IssuedSession } from "./sessions";
import { LOGIN_THROTTLE, resetThrottle, takeThrottleSlot, throttleKey } from "./throttle";
import { normalizeEmail, assertPassword } from "./validation";

export type SignInResult =
  | { kind: "session"; session: IssuedSession; user: { id: string; email: string; isPlatformAdmin: false } }
  | { kind: "mfa"; token: string };

/** Validated authentication-entry discriminator. Only the API may pass it. */
export type LoginEntry = "founder";

export async function signIn(
  db: Database,
  input: {
    email: unknown; password: unknown; ipHash: string; now?: Date;
    entry?: LoginEntry;
    mfa?: { preauthToken: string; returnPath: string };
  },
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
  if (user.status !== "active") {
    throw input.entry === "founder" && !user.isPlatformAdmin
      ? new AppError("invalid_credentials", 401)
      : new AppError("account_disabled", 403);
  }

  return db.transaction(async (tx): Promise<SignInResult> => {
    const [current] = await tx
      .select()
      .from(users)
      .where(eq(users.id, user.id))
      .for("update")
      .limit(1);
    if (!current) {
      throw input.entry === "founder"
        ? new AppError("invalid_credentials", 401)
        : new AppError("account_disabled", 403);
    }
    if (current.passwordHash !== user.passwordHash || current.email !== email) throw new AppError("invalid_credentials", 401);
    // The dedicated Founder entry accepts only platform-admin accounts. The role
    // is re-checked here under the account lock, before any session or MFA
    // challenge exists, so a merchant attempt can never issue a session. The
    // generic error keeps account roles and merchant disabled state unenumerable,
    // and the throw leaves the login throttles unreset so denied entry attempts
    // still count.
    if (input.entry === "founder" && !current.isPlatformAdmin) {
      throw new AppError("invalid_credentials", 401);
    }
    if (current.status !== "active") throw new AppError("account_disabled", 403);
    let result: SignInResult;
    if (current.isPlatformAdmin) {
      if (!input.mfa) throw new AppError("forbidden", 403);
      const token = await createPasswordChallenge(tx, current, input.mfa.preauthToken, input.mfa.returnPath);
      result = { kind: "mfa", token };
    } else {
      const session = await issueSession(tx, user.id, now);
      result = { kind: "session", session, user: { id: current.id, email: current.email, isPlatformAdmin: false } };
    }
    await resetThrottle(tx, key, now);
    await resetThrottle(tx, accountKey, now);
    return result;
  });
}
