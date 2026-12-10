import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { generateSync } from "otplib";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  administrativeAuditEvents, authThrottles, founderMfaChallenges, founderMfaFactors, founderRecoveryCodes,
  invitations, memberships, sessions, stores, users,
} from "../../src/db/schema";
import * as schema from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import {
  authenticateSession, bootstrapFirstAdmin, cancelMfaChallenge, disableUserAccount, finishFounderEnrollment,
  finishFounderRecovery, generateOpaqueToken, hashPassword, hashToken, issueSession, pendingFounderLoginMode,
  recoverFounder, revokeSession, signIn, startFounderEnrollment, stepUpFounder, throttleKey, verifyFounderLogin,
} from "../../src/modules/identity";
import {
  enrollFounderFromOperator, issueFounderActivationCode, rewrapFounderSeedFromOperator, revokeFounderFromOperator,
} from "../../src/modules/identity/mfa";
import { newMfaSeed, recoveryDigest } from "../../src/modules/identity/mfa-secrets";
import { acceptInvitation, createDraftStore, issueInvitation } from "../../src/modules/stores";
import { configureTestMfa, seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables } from "./support";

const PASSWORD = "correct horse battery staple";
const EMAIL = "founder@example.test";
const DESTINATION = "/en/admin";
const PREAUTH = "browser-a";

let db: Database;
let other: Database;
let observer: Database;
let databaseUrl: string;
let dispose: () => Promise<void>;

beforeAll(async () => {
  configureTestMfa();
  const isolated = await createDisposableDatabase("founder_mfa");
  databaseUrl = isolated.url;
  const connections = [openDatabase(isolated.url), openDatabase(isolated.url), openDatabase(isolated.url)];
  [db, other, observer] = connections.map((connection) => connection.db);
  dispose = async () => {
    await Promise.all(connections.map((connection) => connection.close()));
    await isolated.drop();
  };
});

afterAll(async () => { await dispose?.(); });
beforeEach(async () => {
  await truncateIdentityTables(db);
  await db.execute(sql`truncate administrative_audit_events`);
});

async function founder() {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  return { user, ...await seedVerifiedFounder(db, user) };
}

async function challenge(email = EMAIL, preauthToken = PREAUTH, ipHash = randomUUID()) {
  const result = await signIn(db, { email, password: PASSWORD, ipHash, mfa: { preauthToken, returnPath: DESTINATION } });
  if (result.kind !== "mfa") throw new Error("Expected only a pending challenge.");
  return { token: result.token, preauthToken };
}

async function currentCode(seed: string) {
  // Leave enough time for a round trip or concurrent transaction to complete.
  // A real database clock is used by the implementation.
  const offset = Date.now() % 30_000;
  if (offset > 25_000) await new Promise((resolve) => setTimeout(resolve, 30_010 - offset));
  return generateSync({ secret: seed, epoch: Math.floor(Date.now() / 1000) });
}

async function addRecoveryCode(userId: string, generation: string) {
  const code = generateOpaqueToken();
  await db.insert(founderRecoveryCodes).values({ userId, generation, digest: recoveryDigest(code, userId, generation) });
  return code;
}

test("unenrolled and legacy founder sessions have no authority; pending and invitation acceptance cannot grant it", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  await expect(issueSession(db, user.id)).rejects.toMatchObject({ code: "forbidden" });
  const legacyToken = generateOpaqueToken();
  await db.insert(sessions).values({
    userId: user.id, tokenHash: hashToken(legacyToken), csrfTokenHash: hashToken(generateOpaqueToken()),
    expiresAt: new Date(Date.now() + 60_000),
  });
  expect(await authenticateSession(db, legacyToken)).toBeNull();
  const pending = await challenge();
  expect(await authenticateSession(db, pending.token)).toBeNull();
  await expect(verifyFounderLogin(db, { ...pending, code: "000000" })).rejects.toMatchObject({ code: "mfa_enrollment_required" });
  await expect(stepUpFounder(db, null, "000000")).rejects.toMatchObject({ code: "forbidden" });

  const { principal } = await seedVerifiedFounder(db, user);
  expect(await authenticateSession(db, legacyToken)).toBeNull();
  const { store } = await createDraftStore(db, principal, { name: "Founder restriction", operationKey: randomUUID() });
  const { token, verificationCode, invitation } = await issueInvitation(db, principal, {
    storeId: store.id, email: EMAIL, role: "owner", operationKey: randomUUID(),
  });
  await expect(acceptInvitation(db, { token, verificationCode, password: PASSWORD })).rejects.toMatchObject({ code: "forbidden" });
  const [stored] = await db.select().from(invitations).where(eq(invitations.id, invitation.id));
  expect(stored.acceptedAt).toBeNull();
  expect(await db.select().from(memberships)).toHaveLength(0);
});

test("one matched step wins between concurrent login and step-up, and evidence stays on the winning session", async () => {
  const { principal, seed, user } = await founder();
  const pending = await challenge();
  const code = await currentCode(seed);
  const initialVerification = new Date(Date.now() - 310_000);
  await db.update(sessions).set({ mfaVerifiedAt: initialVerification }).where(eq(sessions.id, principal.sessionId));
  const [login, stepUp] = await Promise.allSettled([
    verifyFounderLogin(db, { ...pending, code }),
    stepUpFounder(other, principal, code),
  ]);
  expect([login, stepUp].filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
  const rejected = [login, stepUp].find((outcome) => outcome.status === "rejected");
  expect(rejected).toMatchObject({ reason: { code: "mfa_invalid" } });
  const [old] = await db.select().from(sessions).where(eq(sessions.id, principal.sessionId));
  if (login.status === "fulfilled") {
    expect(login.value.returnPath).toBe(DESTINATION);
    expect(await authenticateSession(other, login.value.session.sessionToken)).toMatchObject({ userId: user.id });
    expect(old.mfaVerifiedAt).toEqual(initialVerification);
  } else {
    expect(old.mfaVerifiedAt!.getTime()).toBeGreaterThan(initialVerification.getTime());
    expect(await db.select().from(sessions)).toHaveLength(1);
  }
  expect(await db.select().from(administrativeAuditEvents)).toHaveLength(1);
});

test("same recovery code wins once, revoking old access and allowing only replacement enrollment", async () => {
  const { user, generation, sessionToken } = await founder();
  const code = await addRecoveryCode(user.id, generation);
  await addRecoveryCode(user.id, generation);
  const first = await challenge();
  const second = await challenge(EMAIL, "browser-b");
  const results = await Promise.allSettled([
    recoverFounder(db, { ...first, code }), recoverFounder(other, { ...second, code }),
  ]);
  const winners = results.filter((result) => result.status === "fulfilled");
  expect(winners).toHaveLength(1);
  const replacement = winners[0].value;
  const replacementInput = { token: replacement.token, preauthToken: results[0].status === "fulfilled" ? PREAUTH : "browser-b" };
  expect(await authenticateSession(db, sessionToken)).toBeNull();
  expect(await authenticateSession(db, replacement.token)).toBeNull();
  expect(await db.select().from(founderRecoveryCodes)).toHaveLength(0);
  await expect(recoverFounder(db, { ...first, code })).rejects.toMatchObject({ code: "mfa_expired" });
  const totp = await currentCode(replacement.seed);
  await expect(verifyFounderLogin(db, { ...replacementInput, code: totp })).rejects.toMatchObject({ code: "mfa_expired" });
  const { recoveryCodes } = await finishFounderRecovery(db, { ...replacementInput, code: totp });
  expect(recoveryCodes).toHaveLength(8);
  const storedCodes = await db.select().from(founderRecoveryCodes);
  expect(storedCodes.every((stored) => !recoveryCodes.includes(stored.digest))).toBe(true);
  expect(storedCodes.every((stored) => stored.generation !== generation)).toBe(true);
  expect(await authenticateSession(db, replacement.token)).toBeNull();
  expect((await db.select().from(sessions)).every((session) => session.revokedAt !== null)).toBe(true);
  await expect(finishFounderRecovery(db, { ...replacementInput, code: totp })).rejects.toMatchObject({ code: "mfa_expired" });
  const freshPassword = await challenge();
  await expect(verifyFounderLogin(db, { ...freshPassword, code: totp })).rejects.toMatchObject({ code: "mfa_invalid" });
});

test("tokens are bound to browser, account, purpose and credential state", async () => {
  const a = await founder();
  const [userB] = await db.insert(users).values({
    email: "second@example.test", passwordHash: await hashPassword(PASSWORD), isPlatformAdmin: true,
  }).returning();
  await seedVerifiedFounder(db, userB);
  const codeA = await currentCode(a.seed);
  const recoveryA = await addRecoveryCode(a.user.id, a.generation);
  const pendingA = await challenge();
  const pendingB = await challenge(userB.email, "browser-b");
  await expect(verifyFounderLogin(db, { ...pendingA, preauthToken: pendingB.preauthToken, code: codeA }))
    .rejects.toMatchObject({ code: "mfa_expired" });
  await expect(recoverFounder(db, { ...pendingB, code: recoveryA })).rejects.toMatchObject({ code: "mfa_invalid" });
  await expect(finishFounderRecovery(db, { ...pendingA, code: codeA })).rejects.toMatchObject({ code: "mfa_expired" });
  await db.update(users).set({ passwordHash: await hashPassword("different synthetic password") }).where(eq(users.id, a.user.id));
  await expect(verifyFounderLogin(db, { ...pendingA, code: codeA })).rejects.toMatchObject({ code: "mfa_expired" });
  const [stored] = await db.select().from(founderMfaChallenges).where(eq(founderMfaChallenges.tokenHash, hashToken(pendingB.token)));
  expect(stored.userId).toBe(userB.id);
});

test("mandatory audit failure rolls back proof, recovery and business writes, but retains attempt charges", async () => {
  const { principal, user, generation, seed, sessionToken } = await founder();
  const pending = await challenge();
  const code = await currentCode(seed);
  const recovery = await addRecoveryCode(user.id, generation);
  const [before] = await db.select().from(founderMfaFactors);
  const command = { name: "Must roll back", operationKey: randomUUID() };
  await db.execute(sql`alter table administrative_audit_events add constraint test_audit_failure check (false) not valid`);
  try {
    await expect(verifyFounderLogin(db, { ...pending, code })).rejects.toThrow();
    await expect(stepUpFounder(db, principal, code)).rejects.toThrow();
    await expect(recoverFounder(db, { ...pending, code: recovery })).rejects.toThrow();
    await expect(createDraftStore(db, principal, command)).rejects.toThrow();
    expect(await db.select().from(founderMfaFactors)).toEqual([before]);
    expect(await db.select().from(founderRecoveryCodes)).toHaveLength(1);
    expect(await db.select().from(founderMfaChallenges)).toHaveLength(1);
    expect(await db.select().from(sessions)).toHaveLength(1);
    expect(await authenticateSession(db, sessionToken)).not.toBeNull();
    expect(await db.select().from(stores)).toHaveLength(0);
    const [counter] = await db.select().from(authThrottles).where(eq(authThrottles.keyHash, throttleKey("founder-mfa", user.id)));
    expect(counter.attempts).toBe(3);
  } finally {
    await db.execute(sql`alter table administrative_audit_events drop constraint test_audit_failure`);
  }
  expect((await createDraftStore(db, principal, command)).replayed).toBe(false);
  expect((await createDraftStore(db, principal, command)).replayed).toBe(true);
  await expect(createDraftStore(db, principal, { ...command, name: "Other intent" })).rejects.toMatchObject({ code: "conflict" });
  expect(await db.select().from(administrativeAuditEvents)).toHaveLength(1);
});

test("password, reissued challenges and IP changes do not reset the shared factor attempt budget", async () => {
  const { principal, user } = await founder();
  const first = await challenge();
  await expect(verifyFounderLogin(db, { ...first, code: "bad" })).rejects.toMatchObject({ code: "mfa_invalid" });
  await expect(stepUpFounder(db, principal, "bad")).rejects.toMatchObject({ code: "mfa_invalid" });
  await expect(recoverFounder(db, { ...first, code: "bad" })).rejects.toMatchObject({ code: "mfa_invalid" });
  const second = await challenge();
  await expect(verifyFounderLogin(db, { ...first, code: "bad" })).rejects.toMatchObject({ code: "mfa_expired" });
  await expect(verifyFounderLogin(db, { ...second, code: "bad" })).rejects.toMatchObject({ code: "mfa_invalid" });
  await expect(recoverFounder(db, { ...second, code: "bad" })).rejects.toMatchObject({ code: "mfa_invalid" });
  const third = await challenge();
  for (const attempt of [
    () => stepUpFounder(db, principal, "bad"),
    () => verifyFounderLogin(db, { ...third, code: "bad" }),
    () => recoverFounder(db, { ...third, code: "bad" }),
  ]) await expect(attempt()).rejects.toMatchObject({ code: "rate_limited", status: 429 });
  const [counter] = await db.select().from(authThrottles).where(eq(authThrottles.keyHash, throttleKey("founder-mfa", user.id)));
  expect(counter.attempts).toBe(6);
  expect(counter.blockedUntil).not.toBeNull();
});

test("stale and revoked proofs cannot mutate or replay an existing operation", async () => {
  const { principal, seed } = await founder();
  const command = { name: "Replay with fresh proof", operationKey: randomUUID() };
  await createDraftStore(db, principal, command);
  await db.execute(sql`update sessions set mfa_verified_at = clock_timestamp() - interval '300 seconds' where id = ${principal.sessionId}`);
  await expect(createDraftStore(db, principal, command)).rejects.toMatchObject({ code: "mfa_step_up_required" });
  await stepUpFounder(db, principal, await currentCode(seed));
  expect((await createDraftStore(db, principal, command)).replayed).toBe(true);
  await revokeSession(other, principal.sessionId);
  await expect(stepUpFounder(db, principal, "000000")).rejects.toMatchObject({ code: "forbidden" });
  await expect(createDraftStore(db, principal, command)).rejects.toMatchObject({ code: "forbidden" });
});

for (const transition of ["reset", "disable"] as const) {
  test(`${transition} wins against a sensitive mutation queued on the founder account lock`, async () => {
    const { user, principal } = await founder();
    const [operator] = await db.insert(users).values({
      email: "other-founder@example.test", passwordHash: await hashPassword(PASSWORD), isPlatformAdmin: true,
    }).returning();
    const { principal: second } = await seedVerifiedFounder(db, operator);
    const sessionLocked = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const blocker = observer.transaction(async (tx) => {
      await tx.select().from(sessions).where(eq(sessions.id, principal.sessionId)).for("update");
      sessionLocked.resolve();
      await release.promise;
    });
    await sessionLocked.promise;
    const revocation = transition === "reset"
      ? revokeFounderFromOperator(other, user.id, true)
      : disableUserAccount(other, second, user.id);
    let mutation: Promise<unknown> | undefined;
    try {
      await vi.waitFor(async () => {
        const rows = await db.execute(sql`select pid from pg_stat_activity where datname = current_database()
          and wait_event_type = 'Lock' and query like 'update "sessions"%'`);
        expect(rows).toHaveLength(1);
      }, { timeout: 5000 });
      mutation = createDraftStore(db, principal, { name: "Losing command", operationKey: randomUUID() });
      // Attach the rejection check before releasing the contender.
      mutation = expect(mutation).rejects.toMatchObject({ code: "forbidden" });
      await vi.waitFor(async () => {
        const rows = await db.execute(sql`select pid from pg_stat_activity where datname = current_database()
          and wait_event_type = 'Lock' and query like 'select %from "users"%for update'`);
        expect(rows).toHaveLength(1);
      }, { timeout: 5000 });
    } finally {
      release.resolve();
      await Promise.all([blocker, revocation, mutation]);
    }
    expect(await db.select().from(stores)).toHaveLength(0);
  });
}

test("operator enrollment consumes its confirmation step and rewrap preserves the generation and watermark", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const seed = newMfaSeed();
  const code = await currentCode(seed);
  const recoveryCodes = await enrollFounderFromOperator(db, user.id, seed, code);
  expect(recoveryCodes).toHaveLength(8);
  const [before] = await db.select().from(founderMfaFactors);
  expect(before.encryptedSeed).not.toContain(seed);
  expect(before.lastAcceptedStep).not.toBeNull();
  const pending = await challenge();
  await expect(verifyFounderLogin(db, { ...pending, code })).rejects.toMatchObject({ code: "mfa_invalid" });
  await rewrapFounderSeedFromOperator(db, user.id);
  const [after] = await db.select().from(founderMfaFactors)
    .where(and(eq(founderMfaFactors.userId, user.id), eq(founderMfaFactors.generation, before.generation)));
  expect(after.lastAcceptedStep).toEqual(before.lastAcceptedStep);
  expect(after.encryptedSeed).not.toEqual(before.encryptedSeed);
});

test("activation expires after ten minutes, is digest-only and is replaced on reissue", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const pending = await challenge();
  expect(await pendingFounderLoginMode(db, pending.token, PREAUTH)).toBe("activation");
  const before = Date.now();
  const code = await issueFounderActivationCode(db, user.id);
  const [row] = await db.select().from(founderMfaChallenges).where(eq(founderMfaChallenges.purpose, "activation"));
  expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 600_000);
  expect(row.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 600_000);
  expect(row.tokenHash).not.toBe(code);
  expect(row.encryptedSeed).toBeNull();
  await db.execute(sql`update founder_mfa_challenges set expires_at = clock_timestamp() where purpose = 'activation'`);
  await expect(startFounderEnrollment(db, { ...pending, code })).rejects.toMatchObject({ code: "mfa_activation_expired" });
  const replacement = await issueFounderActivationCode(db, user.id);
  await expect(startFounderEnrollment(db, { ...pending, code })).rejects.toMatchObject({ code: "mfa_invalid" });
  await expect(startFounderEnrollment(db, { ...pending, code: replacement })).resolves.toHaveProperty("seed");
});

test("mobile enrollment works with Staging runtime privileges on challenge rows", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const pending = await challenge();
  const code = await issueFounderActivationCode(db, user.id);
  const roleName = `founder_runtime_${randomUUID().replaceAll("-", "")}`;
  const role = sql.identifier(roleName);
  const client = postgres(databaseUrl, { max: 1, prepare: false });
  const runtime = drizzle(client, { schema });

  await db.execute(sql`create role ${role}`);
  try {
    await db.execute(sql`grant usage on schema public to ${role}`);
    await db.execute(sql`grant select, insert, delete on founder_mfa_challenges, founder_recovery_codes to ${role}`);
    await db.execute(sql`grant select, insert, update, delete on founder_mfa_factors to ${role}`);
    await db.execute(sql`grant select, insert, update on users, sessions, auth_throttles to ${role}`);
    await db.execute(sql`grant insert on administrative_audit_events to ${role}`);
    await runtime.execute(sql`set role ${role}`);
    const [permissions] = await runtime.execute<{ can_update: boolean }>(sql`
      select has_any_column_privilege(current_user, 'founder_mfa_challenges', 'UPDATE') as can_update
    `);
    expect(permissions.can_update).toBe(false);
    const setup = await startFounderEnrollment(runtime, { ...pending, code });
    const input = { token: setup.token, preauthToken: PREAUTH, code: await currentCode(setup.seed) };
    const result = await finishFounderEnrollment(runtime, input);
    expect(result.recoveryCodes).toHaveLength(8);
    await expect(finishFounderEnrollment(runtime, input)).rejects.toMatchObject({ code: "mfa_expired" });
  } finally {
    await client.end({ timeout: 5 });
    await db.execute(sql`drop owned by ${role}`);
    await db.execute(sql`drop role ${role}`);
  }
});

test("activation requires the matching founder, environment, browser and purpose", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const passwordHash = await hashPassword(PASSWORD);
  const [second, merchant, disabled] = await db.insert(users).values([
    { email: "second@example.test", passwordHash, isPlatformAdmin: true },
    { email: "merchant@example.test", passwordHash },
    { email: "disabled@example.test", passwordHash, isPlatformAdmin: true, status: "disabled" },
  ]).returning();
  await expect(issueFounderActivationCode(db, merchant.id)).rejects.toMatchObject({ code: "forbidden" });
  await expect(issueFounderActivationCode(db, disabled.id)).rejects.toMatchObject({ code: "forbidden" });
  const code = await issueFounderActivationCode(db, user.id);
  const pending = await challenge();
  const otherPending = await challenge(second.email, "browser-b");
  await expect(startFounderEnrollment(db, { ...otherPending, code })).rejects.toMatchObject({ code: "mfa_invalid" });
  await expect(startFounderEnrollment(db, { ...pending, preauthToken: "browser-b", code }))
    .rejects.toMatchObject({ code: "mfa_expired" });
  await expect(finishFounderEnrollment(db, { ...pending, code })).rejects.toMatchObject({ code: "mfa_expired" });
  const environment = process.env.FOUNDER_MFA_ENVIRONMENT;
  try {
    process.env.FOUNDER_MFA_ENVIRONMENT = "wrong-environment";
    await expect(startFounderEnrollment(db, { ...pending, code })).rejects.toMatchObject({ code: "mfa_invalid" });
  } finally {
    process.env.FOUNDER_MFA_ENVIRONMENT = environment;
  }
  const setup = await startFounderEnrollment(db, { ...pending, code });
  const input = { token: setup.token, preauthToken: PREAUTH, code: await currentCode(setup.seed) };
  await expect(finishFounderRecovery(db, input)).rejects.toMatchObject({ code: "mfa_expired" });
  await expect(verifyFounderLogin(db, input)).rejects.toMatchObject({ code: "mfa_expired" });
  await expect(startFounderEnrollment(db, { ...input, code })).rejects.toMatchObject({ code: "mfa_expired" });
  await db.update(users).set({ isPlatformAdmin: false }).where(eq(users.id, user.id));
  await expect(finishFounderEnrollment(db, input)).rejects.toMatchObject({ code: "forbidden" });
  expect(await db.select().from(founderMfaFactors)).toHaveLength(0);
});

test("concurrent redemption has one winner; reissue, cancellation and expiry leave no factor", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const code = await issueFounderActivationCode(db, user.id);
  const attempts = [await challenge(), await challenge(EMAIL, "browser-b")] as const;
  const results = await Promise.allSettled([
    startFounderEnrollment(db, { ...attempts[0], code }), startFounderEnrollment(other, { ...attempts[1], code }),
  ]);
  const winner = results.findIndex((result) => result.status === "fulfilled");
  expect(winner).not.toBe(-1);
  const result = results[winner];
  if (result.status !== "fulfilled") throw new Error("Expected one successful redemption.");
  expect(results[1 - winner]).toMatchObject({ status: "rejected", reason: { code: "mfa_invalid" } });
  await expect(startFounderEnrollment(db, { ...attempts[1 - winner], code })).rejects.toMatchObject({ code: "mfa_invalid" });
  const nextCode = await issueFounderActivationCode(db, user.id);
  await expect(finishFounderEnrollment(db, {
    token: result.value.token, preauthToken: attempts[winner].preauthToken, code: "000000",
  })).rejects.toMatchObject({ code: "mfa_expired" });
  const next = await startFounderEnrollment(db, { ...await challenge(), code: nextCode });
  await db.execute(sql`update founder_mfa_challenges set expires_at = clock_timestamp() where purpose = 'initial_enrollment'`);
  await expect(finishFounderEnrollment(db, { token: next.token, preauthToken: PREAUTH, code: "000000" }))
    .rejects.toMatchObject({ code: "mfa_expired" });
  const finalCode = await issueFounderActivationCode(db, user.id);
  // An independent attempt window: the five preceding operations shared one budget.
  await db.delete(authThrottles).where(eq(authThrottles.keyHash, throttleKey("founder-mfa", user.id)));
  const cancelled = await startFounderEnrollment(db, { ...await challenge(), code: finalCode });
  await cancelMfaChallenge(db, cancelled.token, PREAUTH);
  await expect(finishFounderEnrollment(db, { token: cancelled.token, preauthToken: PREAUTH, code: "000000" }))
    .rejects.toMatchObject({ code: "mfa_expired" });
  expect(await db.select().from(founderMfaFactors)).toHaveLength(0);
  expect(await db.select().from(founderRecoveryCodes)).toHaveLength(0);
});

test("initial confirmation and mandatory audit commit atomically, reveal codes once, and grant no session", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const setup = await startFounderEnrollment(db, { ...await challenge(), code: await issueFounderActivationCode(db, user.id) });
  const input = { token: setup.token, preauthToken: PREAUTH, code: await currentCode(setup.seed) };
  await db.execute(sql`alter table administrative_audit_events add constraint test_audit_failure check (false) not valid`);
  try {
    await expect(finishFounderEnrollment(db, input)).rejects.toThrow();
    expect(await db.select().from(founderMfaFactors)).toHaveLength(0);
    expect(await db.select().from(founderRecoveryCodes)).toHaveLength(0);
    const [stored] = await db.select().from(founderMfaChallenges);
    expect(stored.purpose).toBe("initial_enrollment");
    expect(stored.encryptedSeed).not.toContain(setup.seed);
    expect(await authenticateSession(db, setup.token)).toBeNull();
  } finally {
    await db.execute(sql`alter table administrative_audit_events drop constraint test_audit_failure`);
  }
  const code = await currentCode(setup.seed);
  const results = await Promise.allSettled([
    finishFounderEnrollment(db, { ...input, code }), finishFounderEnrollment(other, { ...input, code }),
  ]);
  const winners = results.filter((result) => result.status === "fulfilled");
  expect(winners).toHaveLength(1);
  expect(winners[0].value.recoveryCodes).toHaveLength(8);
  expect(await db.select().from(sessions)).toHaveLength(0);
  expect(await db.select().from(administrativeAuditEvents)).toMatchObject([
    { action: "founder.mfa.enroll", actorUserId: user.id, outcome: "succeeded" },
  ]);
  await expect(finishFounderEnrollment(db, input)).rejects.toMatchObject({ code: "mfa_expired" });
  await expect(issueFounderActivationCode(db, user.id)).rejects.toMatchObject({ code: "conflict" });
  const pending = await challenge();
  expect(await pendingFounderLoginMode(db, pending.token, PREAUTH)).toBe("verify");
  await expect(verifyFounderLogin(db, { ...pending, code })).rejects.toMatchObject({ code: "mfa_invalid" });
});
