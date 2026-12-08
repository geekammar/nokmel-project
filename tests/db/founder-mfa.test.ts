import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { generateSync } from "otplib";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import {
  administrativeAuditEvents, authThrottles, founderMfaChallenges, founderMfaFactors, founderRecoveryCodes,
  invitations, memberships, sessions, stores, users,
} from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import {
  authenticateSession, bootstrapFirstAdmin, disableUserAccount, finishFounderRecovery, generateOpaqueToken,
  hashPassword, hashToken, issueSession, recoverFounder, revokeSession, signIn, stepUpFounder, throttleKey,
  verifyFounderLogin,
} from "../../src/modules/identity";
import { enrollFounderFromOperator, rewrapFounderSeedFromOperator, revokeFounderFromOperator } from "../../src/modules/identity/mfa";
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
let dispose: () => Promise<void>;

beforeAll(async () => {
  configureTestMfa();
  const isolated = await createDisposableDatabase("founder_mfa");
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
  const { token, invitation } = await issueInvitation(db, principal, {
    storeId: store.id, email: EMAIL, role: "owner", operationKey: randomUUID(),
  });
  await expect(acceptInvitation(db, { token, password: PASSWORD })).rejects.toMatchObject({ code: "forbidden" });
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
