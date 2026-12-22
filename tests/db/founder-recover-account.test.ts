import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import {
  administrativeAuditEvents, founderMfaChallenges, founderMfaFactors, founderRecoveryCodes,
  sessions, stores, users,
} from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import {
  authenticateSession, bootstrapFirstAdmin, generateOpaqueToken, hashPassword, hashToken, verifyPassword,
} from "../../src/modules/identity";
import { recoveryDigest } from "../../src/modules/identity/mfa-secrets";
import { recoverFounderAccount } from "../../src/modules/identity/recover-account";
import { acceptInvitation, createDraftStore, issueInvitation } from "../../src/modules/stores";
import { configureTestMfa, seedVerifiedFounder } from "../fixtures/founder-mfa";
import { createDisposableDatabase, openDatabase, truncateIdentityTables, type DisposableDatabase } from "./support";

const PASSWORD = "correct horse battery staple";
const NEW_PASSWORD = "owner selected recovery phrase";
const SECOND_PASSWORD = "another owner selected phrase";
const EMAIL = "founder@example.test";
const NEW_EMAIL = "owner@example.test";
const MERCHANT_EMAIL = "merchant@example.test";

let disposable: DisposableDatabase;
let databaseName: string;
let operatorRole: string;
let db: Database;
let other: Database;
let closeAll: () => Promise<void>;

beforeAll(async () => {
  configureTestMfa();
  disposable = await createDisposableDatabase("founder_recovery");
  databaseName = disposable.name;
  const connections = [openDatabase(disposable.url), openDatabase(disposable.url)];
  [db, other] = connections.map((connection) => connection.db);
  closeAll = async () => {
    await Promise.all(connections.map((connection) => connection.close()));
    await disposable.drop();
  };
  const [role] = await db.execute<{ role: string }>(sql`select current_user as role`);
  operatorRole = role.role;
});

afterAll(async () => { await closeAll(); });
beforeEach(async () => {
  await truncateIdentityTables(db);
  await db.execute(sql`truncate administrative_audit_events`);
});

function recoveryInput(overrides: Partial<Parameters<typeof recoverFounderAccount>[1]> = {}) {
  return {
    rawUserId: overrides.rawUserId ?? "",
    expectedOldEmail: EMAIL,
    newEmail: NEW_EMAIL,
    password: NEW_PASSWORD,
    expectedDatabase: databaseName,
    operatorRole,
    ...overrides,
  };
}

async function seedMerchant(email = MERCHANT_EMAIL) {
  const [merchant] = await db.insert(users).values({
    email, passwordHash: await hashPassword(PASSWORD),
  }).returning();
  const token = generateOpaqueToken();
  await db.insert(sessions).values({
    userId: merchant.id, tokenHash: hashToken(token), csrfTokenHash: hashToken(generateOpaqueToken()),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  return { merchant, sessionToken: token };
}

async function addFounderArtifacts(userId: string, generation: string) {
  const code = generateOpaqueToken();
  await db.insert(founderRecoveryCodes).values({
    userId, generation, digest: recoveryDigest(code, userId, generation),
  });
  await db.insert(founderMfaChallenges).values({
    userId, purpose: "login", tokenHash: hashToken(generateOpaqueToken()),
    preauthHash: "synthetic", passwordBinding: "synthetic", returnPath: "/en/admin",
    expiresAt: new Date(Date.now() + 300_000),
  });
}

test("atomic successful recovery preserves identity and relationships while resetting access", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const [before] = await db.select().from(users).where(eq(users.id, user.id));
  const seeded = await seedVerifiedFounder(db, user);
  await addFounderArtifacts(user.id, seeded.generation);

  // Founder-owned relationships that must survive unchanged.
  const { store } = await createDraftStore(db, seeded.principal, { name: "Founder store", operationKey: randomUUID() });
  const issued = await issueInvitation(db, seeded.principal, {
    storeId: store.id, email: MERCHANT_EMAIL, role: "owner", operationKey: randomUUID(),
  });
  const accepted = await acceptInvitation(db, { token: issued.token, verificationCode: issued.verificationCode, password: PASSWORD });

  const result = await recoverFounderAccount(db, recoveryInput({ rawUserId: user.id }));
  expect(result).toEqual({ userId: user.id, email: NEW_EMAIL });

  // Same UUID, privilege and status; email and credential material changed atomically.
  const [stored] = await db.select().from(users).where(eq(users.id, user.id));
  expect(stored.id).toBe(user.id);
  expect(stored.email).toBe(NEW_EMAIL);
  expect(stored.isPlatformAdmin).toBe(true);
  expect(stored.status).toBe("active");
  expect(stored.createdAt).toEqual(before.createdAt);
  expect(stored.passwordHash).not.toBe(before.passwordHash);
  expect(await verifyPassword(stored.passwordHash, NEW_PASSWORD)).toBe(true);
  expect(await verifyPassword(stored.passwordHash, PASSWORD)).toBe(false);

  // Every founder session is revoked and all MFA material is cleared.
  expect((await db.select().from(sessions).where(eq(sessions.userId, user.id)))
    .every((session) => session.revokedAt !== null)).toBe(true);
  expect(await db.select().from(founderMfaChallenges).where(eq(founderMfaChallenges.userId, user.id))).toHaveLength(0);
  expect(await db.select().from(founderMfaFactors).where(eq(founderMfaFactors.userId, user.id))).toHaveLength(0);
  expect(await db.select().from(founderRecoveryCodes).where(eq(founderRecoveryCodes.userId, user.id))).toHaveLength(0);
  expect(await authenticateSession(db, seeded.sessionToken)).toBeNull();

  // Founder-owned relationships are unchanged and the merchant is unaffected.
  const [storedStore] = await db.select().from(stores).where(eq(stores.id, store.id));
  expect(storedStore.createdBy).toBe(user.id);
  const [merchantSession] = await db.select().from(sessions).where(eq(sessions.userId, accepted.user.id));
  expect(merchantSession.revokedAt).toBeNull();
  expect(await authenticateSession(other, accepted.session.sessionToken)).toMatchObject({ userId: accepted.user.id });
  expect(accepted.user.email).toBe(MERCHANT_EMAIL);

  // Restricted operator change record uses the existing audit mechanism.
  const recoveryEvents = await db.select().from(administrativeAuditEvents)
    .where(eq(administrativeAuditEvents.reason, "recovery"));
  expect(recoveryEvents.map((event) => event.action).sort())
    .toEqual(["founder.mfa.recover", "founder.sessions.revoke"]);
  expect(recoveryEvents.every((event) =>
    event.actorUserId === user.id && event.targetId === user.id && event.outcome === "succeeded"
  )).toBe(true);
});

test("exact and normalized email collisions reject the recovery without any change", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const seeded = await seedVerifiedFounder(db, user);

  // Exact collision.
  await seedMerchant(NEW_EMAIL);
  await expect(recoverFounderAccount(db, recoveryInput({ rawUserId: user.id }))).rejects.toMatchObject({ code: "email_taken" });
  const [unchanged] = await db.select().from(users).where(eq(users.id, user.id));
  expect(unchanged.email).toBe(EMAIL);
  expect(await verifyPassword(unchanged.passwordHash, PASSWORD)).toBe(true);
  expect(await authenticateSession(db, seeded.sessionToken)).not.toBeNull();

  // Case-variant normalized collision that the case-sensitive unique index alone would miss.
  await db.delete(users).where(eq(users.email, NEW_EMAIL));
  await seedMerchant("Owner@Example.Test");
  await expect(recoverFounderAccount(db, recoveryInput({ rawUserId: user.id }))).rejects.toMatchObject({ code: "email_taken" });

  // A collision with the founder's own current email is not a collision; only
  // other accounts block the new normalized email.
  await db.delete(users).where(eq(users.email, "Owner@Example.Test"));
  expect((await recoverFounderAccount(db, recoveryInput({
    rawUserId: user.id, newEmail: EMAIL, password: NEW_PASSWORD,
  }))).email).toBe(EMAIL);
});

test("an open invitation reserving the new email rejects the recovery", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const seeded = await seedVerifiedFounder(db, user);
  const { store } = await createDraftStore(db, seeded.principal, { name: "Store", operationKey: randomUUID() });
  await issueInvitation(db, seeded.principal, {
    storeId: store.id, email: NEW_EMAIL, role: "owner", operationKey: randomUUID(),
  });
  await expect(recoverFounderAccount(db, recoveryInput({ rawUserId: user.id }))).rejects.toMatchObject({ code: "email_taken" });
  const [unchanged] = await db.select().from(users).where(eq(users.id, user.id));
  expect(unchanged.email).toBe(EMAIL);
});

test("concurrent recoveries of the same founder have exactly one winner", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const results = await Promise.allSettled([
    recoverFounderAccount(db, recoveryInput({ rawUserId: user.id, password: NEW_PASSWORD })),
    recoverFounderAccount(other, recoveryInput({ rawUserId: user.id, password: SECOND_PASSWORD })),
  ]);
  const winners = results.filter((result) => result.status === "fulfilled");
  expect(winners).toHaveLength(1);
  const losers = results.filter((result) => result.status === "rejected");
  expect(losers).toMatchObject([{ reason: { code: "identity_mismatch" } }]);
  const [stored] = await db.select().from(users).where(eq(users.id, user.id));
  expect(stored.email).toBe(NEW_EMAIL);
  const matches: string[] = [];
  for (const password of [NEW_PASSWORD, SECOND_PASSWORD]) {
    if (await verifyPassword(stored.passwordHash, password)) matches.push(password);
  }
  expect(matches).toHaveLength(1);
  expect(await db.select().from(founderMfaFactors)).toHaveLength(0);
});

test("concurrent invitation acceptance and recovery serialize on the shared email key", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const seeded = await seedVerifiedFounder(db, user);
  const { store } = await createDraftStore(db, seeded.principal, { name: "Store", operationKey: randomUUID() });
  const issued = await issueInvitation(db, seeded.principal, {
    storeId: store.id, email: NEW_EMAIL, role: "owner", operationKey: randomUUID(),
  });
  const results = await Promise.allSettled([
    recoverFounderAccount(db, recoveryInput({ rawUserId: user.id })),
    acceptInvitation(other, { token: issued.token, verificationCode: issued.verificationCode, password: PASSWORD }),
  ]);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const [storedFounder] = await db.select().from(users).where(eq(users.id, user.id));
  const [emailOwner] = await db.select().from(users)
    .where(sql`lower(${users.email}) = ${NEW_EMAIL} and ${users.id} <> ${user.id}`);
  if (storedFounder.email === NEW_EMAIL) {
    // Recovery won; the invitation acceptance had no independent account left to claim.
    expect(emailOwner).toBeUndefined();
    expect(results[1]).toMatchObject({ status: "rejected" });
  } else {
    // Acceptance won; the recovery then failed on the normalized collision.
    expect(emailOwner).toBeDefined();
    expect(results[0]).toMatchObject({ status: "rejected", reason: { code: "email_taken" } });
  }
  // Only the recovery clears the founder's MFA factor; acceptance never does.
  expect(await db.select().from(founderMfaFactors)).toHaveLength(storedFounder.email === NEW_EMAIL ? 0 : 1);
});

test("unexpected old email, wrong UUID, merchant account and disabled founder reject", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const seeded = await seedVerifiedFounder(db, user);

  // Stale expected identity.
  await expect(recoverFounderAccount(db, recoveryInput({
    rawUserId: user.id, expectedOldEmail: "someone-else@example.test",
  }))).rejects.toMatchObject({ code: "identity_mismatch" });

  // Unknown UUID.
  await expect(recoverFounderAccount(db, recoveryInput({ rawUserId: randomUUID() })))
    .rejects.toMatchObject({ code: "forbidden" });

  // Merchant account.
  const { merchant } = await seedMerchant();
  await expect(recoverFounderAccount(db, recoveryInput({ rawUserId: merchant.id })))
    .rejects.toMatchObject({ code: "forbidden" });

  // Disabled founder account.
  const [disabled] = await db.insert(users).values({
    email: "disabled@example.test", passwordHash: await hashPassword(PASSWORD),
    isPlatformAdmin: true, status: "disabled",
  }).returning();
  await expect(recoverFounderAccount(db, recoveryInput({ rawUserId: disabled.id })))
    .rejects.toMatchObject({ code: "forbidden" });

  // Singleton constraint: a second platform admin blocks the recovery.
  await expect(recoverFounderAccount(db, recoveryInput({ rawUserId: user.id })))
    .rejects.toMatchObject({ code: "founder_singleton" });

  // Nothing changed anywhere.
  const [stored] = await db.select().from(users).where(eq(users.id, user.id));
  expect(stored.email).toBe(EMAIL);
  expect(await authenticateSession(db, seeded.sessionToken)).not.toBeNull();
});

test("wrong database target and operator role reject before any write", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const seeded = await seedVerifiedFounder(db, user);

  await expect(recoverFounderAccount(db, recoveryInput({ rawUserId: user.id, expectedDatabase: "production" })))
    .rejects.toMatchObject({ code: "wrong_database_target" });
  await expect(recoverFounderAccount(db, recoveryInput({ rawUserId: user.id, operatorRole: "unapproved_role" })))
    .rejects.toMatchObject({ code: "operator_role_mismatch" });

  const [stored] = await db.select().from(users).where(eq(users.id, user.id));
  expect(stored.email).toBe(EMAIL);
  expect(await verifyPassword(stored.passwordHash, PASSWORD)).toBe(true);
  expect(await authenticateSession(db, seeded.sessionToken)).not.toBeNull();
  expect(await db.select().from(founderMfaFactors)).toHaveLength(1);
  expect(await db.select().from(administrativeAuditEvents)).toHaveLength(0);
});

test("mandatory audit failure rolls back the entire recovery", async () => {
  const user = await bootstrapFirstAdmin(db, { email: EMAIL, password: PASSWORD });
  const seeded = await seedVerifiedFounder(db, user);
  await addFounderArtifacts(user.id, seeded.generation);
  await db.execute(sql`alter table administrative_audit_events add constraint test_recovery_audit_failure check (false) not valid`);
  try {
    await expect(recoverFounderAccount(db, recoveryInput({ rawUserId: user.id }))).rejects.toThrow();
    const [stored] = await db.select().from(users).where(eq(users.id, user.id));
    expect(stored.email).toBe(EMAIL);
    expect(await verifyPassword(stored.passwordHash, PASSWORD)).toBe(true);
    expect(await authenticateSession(db, seeded.sessionToken)).not.toBeNull();
    expect(await db.select().from(founderMfaFactors)).toHaveLength(1);
    expect(await db.select().from(founderRecoveryCodes)).toHaveLength(1);
    expect(await db.select().from(founderMfaChallenges)).toHaveLength(1);
    expect(await db.select().from(administrativeAuditEvents)).toHaveLength(0);
  } finally {
    await db.execute(sql`alter table administrative_audit_events drop constraint test_recovery_audit_failure`);
  }
  // The same reviewed inputs recover cleanly once the audit path is healthy.
  expect((await recoverFounderAccount(db, recoveryInput({ rawUserId: user.id }))).email).toBe(NEW_EMAIL);
});
