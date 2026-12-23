import "server-only";

import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, lte, ne, or, sql } from "drizzle-orm";
import { founderMfaChallenges, founderMfaFactors, founderRecoveryCodes, sessions, users } from "@/db/schema";
import type { Database, Transaction } from "@/db/types";
import { appendAdministrativeAudit } from "@/modules/administrative-audit";
import { lockAdminSession, requirePlatformAdmin } from "./authorization";
import { AppError } from "./errors";
import { activationDigest, decryptMfaSeed, encryptMfaSeed, matchedTotpStep, newMfaSeed, recoveryDigest } from "./mfa-secrets";
import { databaseTime, lockFounder, lockMfaFactor, revokeFounderAccess } from "./mfa-state";
import { hashPassword } from "./password";
import { insertSession, type Principal } from "./sessions";
import { LOGIN_THROTTLE, takeThrottleSlot, throttleKey } from "./throttle";
import { generateOpaqueToken, hashToken } from "./tokens";
import { assertPassword, assertUuid } from "./validation";

export const MFA_CHALLENGE_SECONDS = 300;
const ACTIVATION_SECONDS = 600;
type Purpose = (typeof founderMfaChallenges.$inferSelect)["purpose"];
type Factor = typeof founderMfaFactors.$inferSelect;
type Credentials = Pick<typeof users.$inferSelect, "id" | "passwordHash">;
type ChallengeInput = { token: string | undefined; preauthToken: string; code: unknown };
type FounderAction = "founder.mfa.verify" | "founder.mfa.recover" | "founder.mfa.enroll" | "founder.sessions.revoke";

function auditFounder(tx: Transaction, userId: string, action: FounderAction, reason: "routine" | "recovery" | "operator_request" = "routine") {
  // Offline operator actions use the affected founder as the A0 subject/actor
  // reference; custody and actual operator attribution live in the ops record.
  return appendAdministrativeAudit(tx, { action, actorUserId: userId, targetId: userId, outcome: "succeeded", reason });
}

async function takeMfaAttempt(db: Database, userId: string) {
  const slot = await takeThrottleSlot(db, throttleKey("founder-mfa", userId), { ...LOGIN_THROTTLE, maxAttempts: 5 });
  if (!slot.allowed) throw new AppError("rate_limited", 429, { retryAfterSeconds: slot.retryAfterSeconds });
}

function invalidMfa(): never {
  throw new AppError("mfa_invalid", 401);
}

async function issueChallenge(
  tx: Transaction,
  user: Credentials,
  purpose: Exclude<Purpose, "activation">,
  generation: string | null,
  preauthToken: string,
  returnPath: string,
  now: Date,
  encryptedSeed?: string,
) {
  const token = generateOpaqueToken();
  const preauthHash = hashToken(preauthToken);
  await tx.delete(founderMfaChallenges).where(and(
    eq(founderMfaChallenges.userId, user.id),
    ne(founderMfaChallenges.purpose, "activation"),
    or(lte(founderMfaChallenges.expiresAt, now), eq(founderMfaChallenges.preauthHash, preauthHash)),
  ));
  await tx.insert(founderMfaChallenges).values({
    userId: user.id, purpose, generation, returnPath, encryptedSeed,
    preauthHash, tokenHash: hashToken(token),
    passwordBinding: hashToken(user.passwordHash),
    expiresAt: new Date(now.getTime() + MFA_CHALLENGE_SECONDS * 1000),
  });
  return token;
}

/** Called with the user lock held and the current password already verified. */
export async function createPasswordChallenge(tx: Transaction, user: Credentials, preauthToken: string, returnPath: string) {
  const factor = await lockMfaFactor(tx, user.id);
  return issueChallenge(tx, user, "login", factor?.generation ?? null, preauthToken, returnPath, await databaseTime(tx));
}

function opaqueCode(code: unknown): code is string {
  return typeof code === "string" && /^[A-Za-z0-9_-]{43}$/.test(code);
}

function expired(): never {
  throw new AppError("mfa_expired", 403);
}

function challengePredicate(token: string | undefined, preauthToken: string) {
  if (!opaqueCode(token)) expired();
  return and(eq(founderMfaChallenges.tokenHash, hashToken(token)), eq(founderMfaChallenges.preauthHash, hashToken(preauthToken)));
}

export async function pendingFounderLoginMode(db: Database, token: string | undefined, preauthToken: string | undefined) {
  if (!opaqueCode(token) || !preauthToken) return null;
  const [pending] = await db.select({
    generation: founderMfaChallenges.generation,
    passwordBinding: founderMfaChallenges.passwordBinding,
    passwordHash: users.passwordHash,
    factorGeneration: founderMfaFactors.generation,
    lastAcceptedStep: founderMfaFactors.lastAcceptedStep,
  }).from(founderMfaChallenges)
    .innerJoin(users, eq(users.id, founderMfaChallenges.userId))
    .leftJoin(founderMfaFactors, eq(founderMfaFactors.userId, users.id))
    .where(and(challengePredicate(token, preauthToken), eq(founderMfaChallenges.purpose, "login"),
      eq(users.isPlatformAdmin, true), eq(users.status, "active"),
      gt(founderMfaChallenges.expiresAt, sql`clock_timestamp()`)));
  if (!pending || pending.passwordBinding !== hashToken(pending.passwordHash)
    || pending.generation !== pending.factorGeneration) return null;
  if (!pending.factorGeneration) return "activation";
  return pending.lastAcceptedStep === null ? null : "verify";
}

export async function cancelMfaChallenge(db: Database, token: string | undefined, preauthToken: string) {
  if (!opaqueCode(token)) return;
  // Cancellation is terminal and acquires no subsequent locks.
  await db.delete(founderMfaChallenges).where(challengePredicate(token, preauthToken));
}

async function withPendingChallenge<T>(
  db: Database,
  input: ChallengeInput,
  purpose: Exclude<Purpose, "activation">,
  complete: (state: {
    tx: Transaction; user: Credentials; factor: Factor | undefined; challenge: typeof founderMfaChallenges.$inferSelect; now: Date;
  }) => Promise<T>,
): Promise<T> {
  const predicate = and(challengePredicate(input.token, input.preauthToken), eq(founderMfaChallenges.purpose, purpose));
  const [identity] = await db.select({ userId: founderMfaChallenges.userId }).from(founderMfaChallenges).where(predicate);
  if (!identity) expired();
  // Deliberately outside the proof transaction: even an audit failure spends a slot.
  await takeMfaAttempt(db, identity.userId);

  return db.transaction(async (tx) => {
    const user = await lockFounder(tx, identity.userId);
    const factor = await lockMfaFactor(tx, user.id);
    // Consume the challenge under its row lock using the runtime's DELETE grant.
    // A failed proof rolls the deletion back with the rest of this transaction.
    const [challenge] = await tx.delete(founderMfaChallenges).where(predicate).returning();
    const now = await databaseTime(tx);
    if (!challenge || challenge.userId !== user.id || challenge.expiresAt <= now
      || challenge.passwordBinding !== hashToken(user.passwordHash)) expired();
    return complete({ tx, user, factor, challenge, now });
  });
}

function withFactorChallenge<T>(
  db: Database,
  input: ChallengeInput,
  purpose: "login" | "enrollment",
  complete: (state: {
    tx: Transaction; user: Credentials; factor: Factor; challenge: typeof founderMfaChallenges.$inferSelect; now: Date;
  }) => Promise<T>,
) {
  return withPendingChallenge(db, input, purpose, (state) => {
    const { challenge, factor } = state;
    if (challenge.generation !== (factor?.generation ?? null)) expired();
    if (!factor || (purpose === "login" && factor.lastAcceptedStep === null)) {
      throw new AppError("mfa_enrollment_required", 403);
    }
    if (purpose === "enrollment" && factor.lastAcceptedStep !== null) expired();
    return complete({ ...state, factor });
  });
}

async function consumeTotp(tx: Transaction, factor: Factor, code: unknown, now: Date) {
  const seed = decryptMfaSeed(factor.encryptedSeed, factor.userId, factor.generation);
  const step = matchedTotpStep(seed, code, now);
  if (step === null || (factor.lastAcceptedStep !== null && step <= factor.lastAcceptedStep)) invalidMfa();
  // The user and factor rows are held until proof, authority and audit commit.
  await tx.update(founderMfaFactors).set({ lastAcceptedStep: step })
    .where(eq(founderMfaFactors.userId, factor.userId));
}

export function verifyFounderLogin(db: Database, input: ChallengeInput) {
  return withFactorChallenge(db, input, "login", async ({ tx, user, factor, challenge, now }) => {
    await consumeTotp(tx, factor, input.code, now);
    const session = await insertSession(tx, user.id, now, { mfaGeneration: factor.generation, mfaVerifiedAt: now });
    await auditFounder(tx, user.id, "founder.mfa.verify");
    return { session, returnPath: challenge.returnPath };
  });
}

export async function stepUpFounder(db: Database, principal: Principal | null, code: unknown) {
  const admin = requirePlatformAdmin(principal);
  await takeMfaAttempt(db, admin.userId);
  await db.transaction(async (tx) => {
    await lockFounder(tx, admin.userId);
    const { factor, session, now } = await lockAdminSession(tx, admin, false);
    await consumeTotp(tx, factor, code, now);
    await tx.update(sessions).set({ mfaVerifiedAt: now }).where(eq(sessions.id, session.id));
    await auditFounder(tx, admin.userId, "founder.mfa.verify");
  });
}

export function recoverFounder(db: Database, input: ChallengeInput) {
  return withFactorChallenge(db, input, "login", async ({ tx, user, factor, challenge, now }) => {
    // Require intact environment-specific key state for the self-service path.
    decryptMfaSeed(factor.encryptedSeed, user.id, factor.generation);
    if (!opaqueCode(input.code)) invalidMfa();
    const digest = recoveryDigest(input.code, user.id, factor.generation);
    const [spent] = await tx.delete(founderRecoveryCodes).where(and(
      eq(founderRecoveryCodes.userId, user.id), eq(founderRecoveryCodes.generation, factor.generation),
      eq(founderRecoveryCodes.digest, digest),
    )).returning({ userId: founderRecoveryCodes.userId });
    if (!spent) invalidMfa();

    await revokeFounderAccess(tx, user.id, now, true);
    const generation = randomUUID();
    const seed = newMfaSeed();
    await tx.insert(founderMfaFactors).values({
      userId: user.id, generation, encryptedSeed: encryptMfaSeed(seed, user.id, generation),
    });
    const token = await issueChallenge(tx, user, "enrollment", generation, input.preauthToken, challenge.returnPath, now);
    await auditFounder(tx, user.id, "founder.mfa.recover", "recovery");
    await auditFounder(tx, user.id, "founder.sessions.revoke", "recovery");
    return { token, seed };
  });
}

async function issueRecoveryCodes(tx: Transaction, userId: string, generation: string) {
  const codes = Array.from({ length: 8 }, generateOpaqueToken);
  await tx.insert(founderRecoveryCodes).values(codes.map((code) => ({
    userId, generation, digest: recoveryDigest(code, userId, generation),
  })));
  return codes;
}

export function finishFounderRecovery(db: Database, input: ChallengeInput) {
  return withFactorChallenge(db, input, "enrollment", async ({ tx, user, factor, now }) => {
    await consumeTotp(tx, factor, input.code, now);
    await tx.delete(founderMfaChallenges).where(eq(founderMfaChallenges.userId, user.id));
    const recoveryCodes = await issueRecoveryCodes(tx, user.id, factor.generation);
    await auditFounder(tx, user.id, "founder.mfa.enroll", "recovery");
    return { recoveryCodes };
  });
}

export function issueFounderActivationCode(db: Database, rawUserId: string) {
  const userId = assertUuid(rawUserId, "userId");
  return db.transaction(async (tx) => {
    const user = await lockFounder(tx, userId);
    if (await lockMfaFactor(tx, userId)) throw new AppError("conflict", 409);
    const now = await databaseTime(tx);
    const code = generateOpaqueToken();
    await tx.delete(founderMfaChallenges).where(and(
      eq(founderMfaChallenges.userId, userId),
      inArray(founderMfaChallenges.purpose, ["activation", "initial_enrollment"]),
    ));
    await tx.insert(founderMfaChallenges).values({
      userId, purpose: "activation", tokenHash: activationDigest(code, userId),
      preauthHash: "", returnPath: "", passwordBinding: hashToken(user.passwordHash),
      expiresAt: new Date(now.getTime() + ACTIVATION_SECONDS * 1000),
    });
    return code;
  });
}

export function startFounderEnrollment(db: Database, input: ChallengeInput) {
  return withPendingChallenge(db, input, "login", async ({ tx, user, factor, challenge, now }) => {
    if (factor || challenge.generation !== null) expired();
    if (!opaqueCode(input.code)) invalidMfa();
    const predicate = and(eq(founderMfaChallenges.userId, user.id), eq(founderMfaChallenges.purpose, "activation"),
      eq(founderMfaChallenges.tokenHash, activationDigest(input.code, user.id)));
    const [activation] = await tx.select().from(founderMfaChallenges).where(predicate);
    if (!activation || activation.passwordBinding !== hashToken(user.passwordHash)) invalidMfa();
    if (activation.expiresAt <= now) throw new AppError("mfa_activation_expired", 403);
    await tx.delete(founderMfaChallenges).where(predicate);
    const generation = randomUUID();
    const seed = newMfaSeed();
    const token = await issueChallenge(tx, user, "initial_enrollment", generation, input.preauthToken,
      challenge.returnPath, now, encryptMfaSeed(seed, user.id, generation));
    return { token, seed };
  });
}

export function finishFounderEnrollment(db: Database, input: ChallengeInput) {
  return withPendingChallenge(db, input, "initial_enrollment", async ({ tx, user, factor, challenge, now }) => {
    const { generation, encryptedSeed } = challenge;
    if (factor || !generation || !encryptedSeed) expired();
    const step = matchedTotpStep(decryptMfaSeed(encryptedSeed, user.id, generation), input.code, now);
    if (step === null) invalidMfa();
    await revokeFounderAccess(tx, user.id, now, false);
    await tx.insert(founderMfaFactors).values({ userId: user.id, generation, encryptedSeed, lastAcceptedStep: step });
    const recoveryCodes = await issueRecoveryCodes(tx, user.id, generation);
    await auditFounder(tx, user.id, "founder.mfa.enroll");
    return { recoveryCodes };
  });
}

export async function enrollFounderFromOperator(db: Database, userId: string, seed: string, code: unknown) {
  await takeMfaAttempt(db, assertUuid(userId, "userId"));
  return db.transaction(async (tx) => {
    const user = await lockFounder(tx, userId);
    if (await lockMfaFactor(tx, userId)) throw new AppError("conflict", 409);
    const now = await databaseTime(tx);
    const step = matchedTotpStep(seed, code, now);
    if (step === null) invalidMfa();
    const generation = randomUUID();
    await revokeFounderAccess(tx, userId, now, true);
    await tx.insert(founderMfaFactors).values({
      userId, generation, encryptedSeed: encryptMfaSeed(seed, userId, generation), lastAcceptedStep: step,
    });
    const recoveryCodes = await issueRecoveryCodes(tx, user.id, generation);
    await auditFounder(tx, user.id, "founder.mfa.enroll", "operator_request");
    return recoveryCodes;
  });
}

export async function revokeFounderFromOperator(db: Database, userId: string, reset: boolean, password?: unknown) {
  const passwordHash = reset && password !== undefined ? await hashPassword(assertPassword(password)) : undefined;
  await db.transaction(async (tx) => {
    await resetFounderInside(tx, userId, passwordHash, { clearFactor: reset, reason: "operator_request" });
  });
}

/**
 * The official operator reset path, callable inside an existing transaction.
 * It locks the founder account and MFA factor, revokes every founder session,
 * deletes pending and activation challenges, clears the factor and recovery
 * codes when `clearFactor` is set, replaces the credential material when a
 * hash is supplied, and appends the restricted operator change record.
 * Any failure rolls the caller's transaction back with it.
 */
export async function resetFounderInside(
  tx: Transaction,
  userId: string,
  passwordHash: string | undefined,
  options: { clearFactor: boolean; reason: "operator_request" | "recovery" },
): Promise<Date> {
  await lockFounder(tx, userId);
  await lockMfaFactor(tx, userId);
  const now = await databaseTime(tx);
  const changed = await revokeFounderAccess(tx, userId, now, options.clearFactor);
  if (passwordHash) await tx.update(users).set({ passwordHash, updatedAt: now }).where(eq(users.id, userId));
  if (changed || passwordHash) await auditFounder(tx, userId, "founder.sessions.revoke", options.reason);
  return now;
}

export async function rewrapFounderSeedFromOperator(db: Database, userId: string) {
  await db.transaction(async (tx) => {
    await lockFounder(tx, userId);
    const factor = await lockMfaFactor(tx, userId);
    if (!factor) throw new AppError("not_found", 404);
    const seed = decryptMfaSeed(factor.encryptedSeed, userId, factor.generation);
    const encryptedSeed = encryptMfaSeed(seed, userId, factor.generation);
    await tx.update(founderMfaFactors).set({ encryptedSeed }).where(eq(founderMfaFactors.userId, userId));
  });
}
