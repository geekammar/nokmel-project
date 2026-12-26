import { randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { invitations, memberships, sessions, stores, users } from "../../src/db/schema";
import type { Database } from "../../src/db/types";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  disableUserAccount,
  hashPassword,
  hashToken,
  requireMerchantAccess,
  requireMerchantWorkspaceAccess,
  requirePlatformAdmin,
  revokeSession,
  signIn,
  type Principal,
} from "../../src/modules/identity";
import {
  acceptInvitation,
  createDraftStore,
  inspectInvitation,
  issueInvitation,
  listStoresForAdmin,
  listStoresForMerchant,
  prepareInvitationRecipient,
  reissueInvitation,
  revokeInvitation,
} from "../../src/modules/stores";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";
const WRONG_PASSWORD = "wrong horse battery staple";

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("identity");
  const connection = openDatabase(disposable.url);
  db = connection.db;
  close = connection.close;
});

afterAll(async () => {
  await close();
  await disposable.drop();
});

beforeEach(async () => {
  await truncateIdentityTables(db);
});

async function bootstrapAdmin(email = "admin@example.com") {
  const user = await bootstrapFirstAdmin(db, { email, password: PASSWORD });
  return (await seedVerifiedFounder(db, user)).principal;
}

async function createStore(admin: Principal, name = "Demo Store") {
  return createDraftStore(db, admin, { name, operationKey: randomUUID() });
}

async function invite(
  admin: Principal,
  storeId: string,
  email: string,
  role: "owner" | "member" = "owner",
) {
  const result = await issueInvitation(db, admin, {
    storeId,
    email,
    role,
    ttlHours: 72,
    operationKey: randomUUID(),
  });
  if (result.replayed) throw new Error("Expected a fresh invitation token.");
  return result;
}

test("bootstrap creates exactly one platform admin with Argon2id credentials", async () => {
  const admin = await bootstrapFirstAdmin(db, { email: "  Admin@Example.COM ", password: PASSWORD });
  expect(admin.email).toBe("admin@example.com");

  const [row] = await db.select().from(users).where(eq(users.id, admin.id));
  expect(row.isPlatformAdmin).toBe(true);
  expect(row.passwordHash.startsWith("$argon2id$")).toBe(true);
  expect(row.passwordHash).not.toContain(PASSWORD);

  await expect(
    bootstrapFirstAdmin(db, { email: "second@example.com", password: PASSWORD }),
  ).rejects.toMatchObject({ code: "admin_exists" });
});

test("sessions are opaque, hashed at rest, revocable and expire", async () => {
  const [merchant] = await db.insert(users).values({
    email: "merchant@example.com", passwordHash: await hashPassword(PASSWORD),
  }).returning();
  await expect(
    signIn(db, { email: merchant.email, password: WRONG_PASSWORD, ipHash: "ip-a" }),
  ).rejects.toMatchObject({ code: "invalid_credentials" });

  const signed = await signIn(db, { email: merchant.email, password: PASSWORD, ipHash: "ip-b" });
  if (signed.kind !== "session") throw new Error("Expected a merchant session.");
  const [row] = await db.select().from(sessions).where(eq(sessions.id, signed.session.sessionId));
  expect(row.tokenHash).toBe(hashToken(signed.session.sessionToken));
  expect(row.tokenHash).not.toBe(signed.session.sessionToken);
  expect(row.csrfTokenHash).not.toBe(signed.session.csrfToken);

  const principal = await authenticateSession(db, signed.session.sessionToken);
  expect(principal?.userId).toBe(merchant.id);
  expect(principal?.isPlatformAdmin).toBe(false);

  const future = new Date(Date.now() + 1000 * 60 * 60 * 24 * 365);
  expect(await authenticateSession(db, signed.session.sessionToken, future)).toBeNull();

  await revokeSession(db, principal!.sessionId);
  expect(await authenticateSession(db, signed.session.sessionToken)).toBeNull();
});

test("invitations are bounded, single use and hashed at rest", async () => {
  const admin = await bootstrapAdmin();
  const store = await createStore(admin);
  const issued = await invite(admin, store.store.id, "merchant@example.com");

  expect(issued.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const [row] = await db.select().from(invitations).where(eq(invitations.id, issued.invitation.id));
  expect(row.tokenHash).toBe(hashToken(issued.token));
  expect(row.tokenHash).not.toBe(issued.token);
  expect(row.email).toBe("merchant@example.com");

  await expect(
    issueInvitation(db, admin, {
      storeId: store.store.id,
      email: "merchant@example.com",
      role: "owner",
      ttlHours: 999,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "invalid_input" });

  const inspection = await inspectInvitation(db, issued.token);
  expect(inspection.storeName).toBe("Demo Store");
  expect(inspection.accountExists).toBe(false);

  const accepted = await acceptInvitation(db, { ...issued, password: PASSWORD });
  expect(accepted.newAccount).toBe(true);
  expect(accepted.role).toBe("owner");
  expect(accepted.user.email).toBe("merchant@example.com");
  const [userRow] = await db.select().from(users).where(eq(users.id, accepted.user.id));
  expect(userRow.passwordHash.startsWith("$argon2id$")).toBe(true);

  const [membership] = await db
    .select()
    .from(memberships)
    .where(eq(memberships.userId, accepted.user.id));
  expect(membership.status).toBe("active");
  expect(membership.role).toBe("owner");

  await expect(
    acceptInvitation(db, { ...issued, password: PASSWORD }),
  ).rejects.toMatchObject({ code: "invitation_used" });
  await expect(inspectInvitation(db, issued.token)).rejects.toMatchObject({
    code: "invitation_used",
  });
});

test("expired and revoked invitations cannot be consumed", async () => {
  const admin = await bootstrapAdmin();
  const store = await createStore(admin);
  const expired = await invite(admin, store.store.id, "late@example.com");
  await db.update(invitations).set({ expiresAt: sql`clock_timestamp() - interval '1 second'` })
    .where(eq(invitations.id, expired.invitation.id));

  await expect(
    acceptInvitation(db, { ...expired, password: PASSWORD }),
  ).rejects.toMatchObject({ code: "invitation_expired" });
  await expect(inspectInvitation(db, expired.token)).rejects.toMatchObject({
    code: "invitation_expired",
  });

  const revoked = await invite(admin, store.store.id, "revoked@example.com");
  await revokeInvitation(db, admin, revoked.invitation.id);
  await expect(
    acceptInvitation(db, { ...revoked, password: PASSWORD }),
  ).rejects.toMatchObject({ code: "invitation_revoked" });
});

test("two concurrent accepts produce exactly one account and membership", async () => {
  const admin = await bootstrapAdmin();
  const store = await createStore(admin);
  const issued = await invite(admin, store.store.id, "race@example.com");

  const results = await Promise.allSettled([
    acceptInvitation(db, { ...issued, password: PASSWORD }),
    acceptInvitation(db, { ...issued, password: PASSWORD }),
  ]);
  const fulfilled = results.filter((result) => result.status === "fulfilled");
  const rejected = results.filter((result) => result.status === "rejected");
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: "invitation_used" });

  const userRows = await db.select().from(users).where(eq(users.email, "race@example.com"));
  const membershipRows = await db
    .select()
    .from(memberships)
    .where(eq(memberships.storeId, store.store.id));
  expect(userRows).toHaveLength(1);
  expect(membershipRows).toHaveLength(1);
});

test("merchant authorization enforces role, membership, store state and tenant scope", async () => {
  const admin = await bootstrapAdmin();
  const storeA = await createStore(admin, "Store A");
  const storeB = await createStore(admin, "Store B");
  const inviteA = await invite(admin, storeA.store.id, "owner-a@example.com");
  const inviteB = await invite(admin, storeB.store.id, "owner-b@example.com", "member");
  const acceptedA = await acceptInvitation(db, { ...inviteA, password: PASSWORD });
  const acceptedB = await acceptInvitation(db, { ...inviteB, password: PASSWORD });
  const principalA = await authenticateSession(db, acceptedA.session.sessionToken);
  const principalB = await authenticateSession(db, acceptedB.session.sessionToken);

  await expect(requireMerchantWorkspaceAccess(db, principalA, storeA.store.id, "write"))
    .resolves.toMatchObject({ role: "owner", storeStatus: "draft" });
  await expect(requireMerchantWorkspaceAccess(db, principalB, storeB.store.id, "write"))
    .resolves.toMatchObject({ role: "member", storeStatus: "draft" });
  await expect(requireMerchantAccess(db, principalA, storeA.store.id, "write")).rejects.toMatchObject({
    code: "store_inactive",
  });
  await expect(requireMerchantAccess(db, principalA, storeB.store.id, "read")).rejects.toMatchObject({
    code: "forbidden",
  });
  await expect(requireMerchantAccess(db, principalB, storeB.store.id, "write")).rejects.toMatchObject({
    code: "store_inactive",
  });
  await expect(
    Promise.resolve().then(() => requirePlatformAdmin(principalB)),
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    createDraftStore(db, principalB, { name: "Nope", operationKey: randomUUID() }),
  ).rejects.toMatchObject({ code: "forbidden" });

  await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeA.store.id));
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeB.store.id));
  await expect(requireMerchantAccess(db, principalB, storeB.store.id, "write"))
    .resolves.toMatchObject({ role: "member", storeStatus: "active" });
  // The privileged lock intentionally resolves public.memberships, not a
  // search_path shadow. Rename the real label inside this disposable test
  // transaction so both the locked and regular readers observe an unknown role.
  await db.transaction(async (tx) => {
    await tx.execute(sql`alter type public.membership_role rename value 'member' to 'future_synthetic'`);
    try {
      for (const mode of ["read", "write"] as const) {
        await expect(requireMerchantAccess(tx, principalB, storeB.store.id, mode, { lock: true }))
          .rejects.toMatchObject({ code: "forbidden", status: 403 });
        await expect(requireMerchantWorkspaceAccess(tx, principalB, storeB.store.id, mode))
          .rejects.toMatchObject({ code: "forbidden", status: 403 });
      }
      await expect(listStoresForMerchant(tx, principalB)).resolves.toEqual([]);
      await expect(listStoresForMerchant(tx, principalA))
        .resolves.toMatchObject([{ id: storeA.store.id, role: "owner" }]);
    } finally {
      await tx.execute(sql`alter type public.membership_role rename value 'future_synthetic' to 'member'`);
    }
  });
  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeB.store.id));
  expect((await requireMerchantAccess(db, principalA, storeA.store.id, "write")).role).toBe("owner");
  expect((await requireMerchantAccess(db, principalB, storeB.store.id, "read")).storeStatus).toBe(
    "suspended",
  );
  await expect(requireMerchantAccess(db, principalB, storeB.store.id, "write")).rejects.toMatchObject({
    code: "store_suspended",
  });

  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeA.store.id));
  await expect(requireMerchantAccess(db, principalA, storeA.store.id, "read")).resolves.toMatchObject({
    storeStatus: "suspended",
  });
  await expect(requireMerchantAccess(db, principalA, storeA.store.id, "write")).rejects.toMatchObject({
    code: "store_suspended",
  });

  await db
    .update(memberships)
    .set({ status: "revoked", revokedAt: new Date() })
    .where(eq(memberships.userId, acceptedA.user.id));
  await expect(requireMerchantAccess(db, principalA, storeA.store.id, "read")).rejects.toMatchObject({
    code: "membership_revoked",
  });

  const merchantStores = await listStoresForMerchant(db, principalB);
  expect(merchantStores.map((store) => store.id)).toEqual([storeB.store.id]);
});

test("an unsupported stored invitation cannot be inspected, consumed, renewed or prepared", async () => {
  const admin = await bootstrapAdmin();
  const { store } = await createStore(admin);
  const pending = await invite(admin, store.id, "future-role@example.com", "member");

  await db.transaction(async (tx) => {
    // Simulate a newer database reader without adding an enum value or changing
    // persistent data. The real auth and membership writers run against PostgreSQL.
    await tx.execute(sql`create temporary view invitations as
      select id, store_id, email, 'future_synthetic'::text as role, token_hash, expires_at,
        created_by, created_at, accepted_at, accepted_by, revoked_at, revoked_by from public.invitations`);
    try {
      await expect(inspectInvitation(tx, pending.token)).rejects.toMatchObject({ code: "invitation_invalid" });
      await expect(acceptInvitation(tx, { ...pending, password: PASSWORD }))
        .rejects.toMatchObject({ code: "invitation_invalid" });
      const target = { storeId: store.id, invitationId: pending.invitation.id, operationKey: randomUUID() };
      await expect(reissueInvitation(tx, admin, target)).rejects.toMatchObject({ code: "not_found" });
      await expect(prepareInvitationRecipient(tx, admin, target)).rejects.toMatchObject({ code: "not_found" });
    } finally {
      await tx.execute(sql`drop view pg_temp.invitations`);
    }
  });
  expect((await db.select().from(users).where(eq(users.email, "future-role@example.com")))).toHaveLength(0);
  expect((await db.select().from(invitations).where(eq(invitations.id, pending.invitation.id)))[0])
    .toMatchObject({ acceptedAt: null, revokedAt: null });
});

test("disabling an account revokes its sessions before the next request", async () => {
  const admin = await bootstrapAdmin();
  const store = await createStore(admin);
  const issued = await invite(admin, store.store.id, "disable@example.com");
  const accepted = await acceptInvitation(db, { ...issued, password: PASSWORD });
  expect(await authenticateSession(db, accepted.session.sessionToken)).not.toBeNull();

  await disableUserAccount(db, admin, accepted.user.id);

  expect(await authenticateSession(db, accepted.session.sessionToken)).toBeNull();
  await expect(
    signIn(db, { email: "disable@example.com", password: PASSWORD, ipHash: "disable-ip" }),
  ).rejects.toMatchObject({ code: "account_disabled" });
  await expect(disableUserAccount(db, admin, admin.userId)).rejects.toMatchObject({
    code: "cannot_disable_self",
  });
});

test("write operations replay safely with an operation key", async () => {
  const admin = await bootstrapAdmin();
  const operationKey = randomUUID();
  const first = await createDraftStore(db, admin, { name: "Replay Store", operationKey });
  const second = await createDraftStore(db, admin, { name: "Replay Store", operationKey });
  expect(second.replayed).toBe(true);
  expect(second.store.id).toBe(first.store.id);
  const storeCount = await db.select({ count: sql<number>`count(*)::int` }).from(stores);
  expect(storeCount[0].count).toBe(1);

  const inviteKey = randomUUID();
  const firstInvite = await issueInvitation(db, admin, {
    storeId: first.store.id,
    email: "replay@example.com",
    role: "owner",
    operationKey: inviteKey,
  });
  const secondInvite = await issueInvitation(db, admin, {
    storeId: first.store.id,
    email: "replay@example.com",
    role: "owner",
    operationKey: inviteKey,
  });
  expect(firstInvite.token).not.toBeNull();
  expect(secondInvite.token).toBeNull();
  expect(secondInvite.replayed).toBe(true);
  expect(secondInvite.invitation.id).toBe(firstInvite.invitation.id);
  const inviteCount = await db.select({ count: sql<number>`count(*)::int` }).from(invitations);
  expect(inviteCount[0].count).toBe(1);
});

test("admin store listing is paginated and clamped", async () => {
  const admin = await bootstrapAdmin();
  for (let index = 0; index < 55; index += 1) {
    await createDraftStore(db, admin, {
      name: `Store ${index.toString().padStart(2, "0")}`,
      operationKey: randomUUID(),
    });
  }

  const first = await listStoresForAdmin(db, admin, { limit: 500 });
  expect(first.items).toHaveLength(50);
  expect(first.nextCursor).not.toBeNull();

  const second = await listStoresForAdmin(db, admin, {
    limit: 50,
    cursor: first.nextCursor ?? undefined,
  });
  expect(second.items).toHaveLength(5);
  expect(second.nextCursor).toBeNull();
  const ids = new Set([...first.items, ...second.items].map((store) => store.id));
  expect(ids.size).toBe(55);

  const defaultPage = await listStoresForAdmin(db, admin, { limit: "invalid" });
  expect(defaultPage.items).toHaveLength(20);
  await expect(listStoresForAdmin(db, admin, { cursor: "not-a-cursor" })).rejects.toMatchObject({
    code: "invalid_input",
  });
});

test("Starter denies a second store after authenticating the existing account", async () => {
  const admin = await bootstrapAdmin();
  const storeA = await createStore(admin, "Store A");
  const storeB = await createStore(admin, "Store B");
  const firstInvite = await invite(admin, storeA.store.id, "multi@example.com");
  // An invitation issued before first redemption must not bypass the limit.
  const secondInvite = await invite(admin, storeB.store.id, "multi@example.com", "member");
  const first = await acceptInvitation(db, { ...firstInvite, password: PASSWORD });
  const [credentials] = await db.select().from(users).where(eq(users.id, first.user.id));
  const inspection = await inspectInvitation(db, secondInvite.token);
  expect(inspection.accountExists).toBe(true);
  await expect(invite(admin, storeB.store.id, "multi@example.com")).rejects.toMatchObject({code: "starter_store_limit"});
  await expect(acceptInvitation(db, { ...secondInvite, verificationCode: undefined, password: PASSWORD }))
    .rejects.toMatchObject({code: "invitation_proof_invalid"});
  await expect(acceptInvitation(db, { ...secondInvite, password: WRONG_PASSWORD }))
    .rejects.toMatchObject({code: "invalid_credentials"});
  await expect(acceptInvitation(db, { ...secondInvite, password: PASSWORD }))
    .rejects.toMatchObject({code: "starter_store_limit"});
  const [stillPending] = await db.select().from(invitations).where(eq(invitations.id, secondInvite.invitation.id));
  expect(stillPending.acceptedAt).toBeNull();
  expect(await db.select().from(users).where(eq(users.id, first.user.id))).toEqual([credentials]);
  const merchant = await authenticateSession(db, first.session.sessionToken);
  expect(await listStoresForMerchant(db, merchant)).toMatchObject([{id:storeA.store.id}]);
  expect(await db.select().from(memberships)).toHaveLength(1);
});

test("concurrent redemption of two Starter invitations allows exactly one membership and session", async () => {
  const admin = await bootstrapAdmin();
  const storeA = await createStore(admin, "Race A");
  const storeB = await createStore(admin, "Race B");
  const a = await invite(admin, storeA.store.id, "race-starter@example.com");
  const b = await invite(admin, storeB.store.id, "RACE-STARTER@example.com");
  const results = await Promise.allSettled([a,b].map(issued => acceptInvitation(db, {...issued,password:PASSWORD})));
  expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
  expect(results.find(r => r.status === "rejected")).toMatchObject({reason:{code:"starter_store_limit"}});
  expect(await db.select().from(memberships)).toHaveLength(1);
  const invites = await db.select().from(invitations);
  expect(invites.filter(row => row.acceptedAt !== null)).toHaveLength(1);
});

test("a suspended store still occupies the Starter slot; a revoked membership grants no store access", async () => {
  const admin = await bootstrapAdmin();
  const a = await createStore(admin, "Suspended A");
  const b = await createStore(admin, "Next B");
  const first = await acceptInvitation(db, {...await invite(admin, a.store.id, "revoked@example.com"),password:PASSWORD});
  await db.update(stores).set({status:"suspended"}).where(eq(stores.id,a.store.id));
  await expect(invite(admin,b.store.id,"revoked@example.com")).rejects.toMatchObject({code:"starter_store_limit"});
  await db.update(memberships).set({status:"revoked",revokedAt:new Date()}).where(eq(memberships.userId,first.user.id));
  const next = await acceptInvitation(db,{...await invite(admin,b.store.id,"revoked@example.com"),password:PASSWORD});
  const merchant = await authenticateSession(db,next.session.sessionToken);
  expect(await listStoresForMerchant(db,merchant)).toMatchObject([{id:b.store.id}]);
});

test("a duplicate membership rolls back without consuming the invitation", async () => {
  const admin = await bootstrapAdmin();
  const store = await createStore(admin);
  const first = await invite(admin, store.store.id, "duplicate@example.com");
  const accepted = await acceptInvitation(db, { ...first, password: PASSWORD });

  const duplicate = await invite(admin, store.store.id, "duplicate@example.com", "member");
  await expect(
    acceptInvitation(db, { ...duplicate, password: PASSWORD }),
  ).rejects.toMatchObject({ code: "membership_exists" });

  const [invitation] = await db
    .select()
    .from(invitations)
    .where(eq(invitations.id, duplicate.invitation.id));
  expect(invitation.acceptedAt).toBeNull();
  const membershipsForUser = await db
    .select()
    .from(memberships)
    .where(eq(memberships.userId, accepted.user.id));
  expect(membershipsForUser).toHaveLength(1);
});

test("login throttling blocks repeated failures and resets after success", async () => {
  await db.insert(users).values({ email: "throttle@example.com", passwordHash: await hashPassword(PASSWORD) });
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await expect(
      signIn(db, { email: "throttle@example.com", password: WRONG_PASSWORD, ipHash: "throttle-ip" }),
    ).rejects.toMatchObject({ code: "invalid_credentials" });
  }
  await expect(
    signIn(db, { email: "throttle@example.com", password: PASSWORD, ipHash: "throttle-ip" }),
  ).rejects.toMatchObject({ code: "rate_limited" });

  await signIn(db, { email: "throttle@example.com", password: PASSWORD, ipHash: "other-ip" });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await expect(
      signIn(db, { email: "throttle@example.com", password: WRONG_PASSWORD, ipHash: "other-ip" }),
    ).rejects.toMatchObject({ code: "invalid_credentials" });
  }
});

test("login account throttling holds across different client addresses", async () => {
  const email = "account-throttle@example.com";
  await bootstrapAdmin(email);
  for (let attempt = 0; attempt < 16; attempt += 1) {
    await expect(
      signIn(db, { email, password: WRONG_PASSWORD, ipHash: `client-${attempt}` }),
    ).rejects.toMatchObject({ code: "invalid_credentials" });
  }
  await expect(
    signIn(db, { email, password: PASSWORD, ipHash: "new-client" }),
  ).rejects.toMatchObject({ code: "rate_limited" });
});
