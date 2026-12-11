import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { generateSync } from "otplib";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import { administrativeAuditEvents, founderMfaChallenges, sessions, users } from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  hashToken,
} from "../../src/modules/identity";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  MFA_PENDING_COOKIE,
  PREAUTH_COOKIE,
  SESSION_COOKIE,
} from "../../src/shared/cookies";
import { POST as loginRoute } from "../../src/app/api/auth/login/route";
import { POST as logoutRoute } from "../../src/app/api/auth/logout/route";
import { POST as mfaRoute } from "../../src/app/api/auth/mfa/route";
import { POST as stepUpRoute } from "../../src/app/api/admin/mfa/step-up/route";
import { POST as createStoreRoute } from "../../src/app/api/admin/stores/route";
import { POST as inviteRoute } from "../../src/app/api/admin/stores/[storeId]/invitations/route";
import { POST as revokeRoute } from "../../src/app/api/admin/invitations/[invitationId]/revoke/route";
import { POST as disableRoute } from "../../src/app/api/admin/users/[userId]/disable/route";
import { POST as lookupRoute } from "../../src/app/api/invitations/lookup/route";
import { POST as acceptRoute } from "../../src/app/api/invitations/accept/route";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const state = vi.hoisted(() => ({ db: undefined as unknown as Database }));
vi.mock("@/db/client", () => ({ database: () => state.db }));

const PASSWORD = "correct horse battery staple";
const PREAUTH = "p".repeat(43);
const ORIGIN = "http://localhost";

let disposable: DisposableDatabase;
let close: () => Promise<void>;

type AuthCookies = { session: string; csrf: string };

beforeAll(async () => {
  disposable = await createDisposableDatabase("routes");
  const connection = openDatabase(disposable.url);
  state.db = connection.db;
  close = connection.close;
  delete process.env.APP_ORIGIN;
});

afterAll(async () => {
  await close();
  await disposable.drop();
});

beforeEach(async () => {
  await truncateIdentityTables(state.db);
  await state.db.execute(sql`truncate administrative_audit_events`);
});

function request(
  path: string,
  body: unknown,
  options: {
    csrf?: string;
    auth?: AuthCookies;
    preauth?: boolean;
    origin?: string;
    pending?: string;
  } = {},
): NextRequest {
  const headers = new Headers({
    origin: options.origin ?? ORIGIN,
    "content-type": "application/json",
    "x-forwarded-for": "127.0.0.1",
  });
  if (options.csrf) headers.set(CSRF_HEADER, options.csrf);
  const req = new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (options.preauth !== false) req.cookies.set(PREAUTH_COOKIE, PREAUTH);
  if (options.pending) req.cookies.set(MFA_PENDING_COOKIE, options.pending);
  if (options.auth) {
    req.cookies.set(SESSION_COOKIE, options.auth.session);
    req.cookies.set(CSRF_COOKIE, options.auth.csrf);
  }
  return req;
}

function preauthOption() {
  return { preauth: true, csrf: PREAUTH };
}

async function login(email: string, password: string): Promise<AuthCookies> {
  const response = await loginRoute(
    request("/api/auth/login", { email, password, locale: "ar" }, preauthOption()),
  );
  expect(response.status).toBe(200);
  const session = response.cookies.get(SESSION_COOKIE)?.value;
  const csrf = response.cookies.get(CSRF_COOKIE)?.value;
  expect(session).toBeTruthy();
  expect(csrf).toBeTruthy();
  return { session: session!, csrf: csrf! };
}

async function createAdmin(): Promise<{ email: string; auth: AuthCookies }> {
  const email = `admin-${randomUUID()}@example.com`;
  const user = await bootstrapFirstAdmin(state.db, { email, password: PASSWORD });
  const { sessionToken, csrfToken } = await seedVerifiedFounder(state.db, user);
  return { email, auth: { session: sessionToken, csrf: csrfToken } };
}

async function createStore(auth: AuthCookies): Promise<string> {
  const response = await createStoreRoute(
    request(
      "/api/admin/stores",
      { name: "Route Store", operationKey: randomUUID() },
      { auth, csrf: auth.csrf },
    ),
  );
  expect(response.status).toBe(201);
  const payload = (await response.json()) as { store: { id: string } };
  return payload.store.id;
}

async function issueInvite(
  auth: AuthCookies,
  storeId: string,
  email: string,
): Promise<{ invitationId: string; token: string; inviteUrl: string; verificationCode: string }> {
  const response = await inviteRoute(
    request(
      `/api/admin/stores/${storeId}/invitations`,
      {
        email,
        role: "owner",
        ttlHours: 72,
        operationKey: randomUUID(),
        locale: "ar",
      },
      { auth, csrf: auth.csrf },
    ),
    { params: Promise.resolve({ storeId }) },
  );
  expect(response.status).toBe(201);
  const payload = (await response.json()) as {
    invitation: { id: string };
    inviteUrl: string;
    verificationCode: string;
  };
  const token = new URL(payload.inviteUrl).hash.slice(1);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return { invitationId: payload.invitation.id, token, inviteUrl: payload.inviteUrl, verificationCode: payload.verificationCode };
}

async function acceptInvite({ token, verificationCode }: { token: string; verificationCode: string }): Promise<AuthCookies> {
  const response = await acceptRoute(
    request("/api/invitations/accept", { token, verificationCode, password: PASSWORD, locale: "ar" }, preauthOption()),
  );
  expect(response.status).toBe(200);
  const session = response.cookies.get(SESSION_COOKIE)?.value;
  const csrf = response.cookies.get(CSRF_COOKIE)?.value;
  expect(session).toBeTruthy();
  expect(csrf).toBeTruthy();
  return { session: session!, csrf: csrf! };
}

test("founder HTTP login issues only a pending cookie, checks Origin and CSRF, then uses the stored destination", async () => {
  const email = "founder-route@example.test";
  const user = await bootstrapFirstAdmin(state.db, { email, password: PASSWORD });
  const { seed } = await seedVerifiedFounder(state.db, user);
  const next = `/ar/admin/stores/${randomUUID()}`;
  const password = async (path: string) => loginRoute(
    request("/api/auth/login", { email, password: PASSWORD, locale: "ar", next: path }, preauthOption()),
  );
  const started = await password(next);
  expect(await started.json()).toEqual({ redirectTo: "/ar/login/mfa" });
  expect(started.cookies.get(SESSION_COOKIE)?.maxAge).toBe(0);
  expect(started.cookies.get(CSRF_COOKIE)?.maxAge).toBe(0);
  const pending = started.cookies.get(MFA_PENDING_COOKIE)!;
  expect(pending).toMatchObject({ httpOnly: true, sameSite: "strict", maxAge: 300, path: "/" });
  expect(await authenticateSession(state.db, pending.value)).toBeNull();
  const body = { action: "verify", code: generateSync({ secret: seed, epoch: Math.floor(Date.now() / 1000) }), next: "/en/app/override" };
  expect((await mfaRoute(request("/api/auth/mfa", body, {
    ...preauthOption(), pending: pending.value, origin: "https://wrong.example.test",
  }))).status).toBe(403);
  expect((await mfaRoute(request("/api/auth/mfa", body, { pending: pending.value }))).status).toBe(403);
  const verified = await mfaRoute(request("/api/auth/mfa", body, { ...preauthOption(), pending: pending.value }));
  expect(verified.status).toBe(200);
  expect(await verified.json()).toEqual({ redirectTo: next });
  expect(verified.cookies.get(MFA_PENDING_COOKIE)?.maxAge).toBe(0);
  expect(await authenticateSession(state.db, verified.cookies.get(SESSION_COOKIE)?.value)).toMatchObject({ userId: user.id });
  expect((await mfaRoute(request("/api/auth/mfa", body, { ...preauthOption(), pending: pending.value }))).status).toBe(403);

  const restarted = await password(next);
  const restartedToken = restarted.cookies.get(MFA_PENDING_COOKIE)!.value;
  const missingCsrf = await logoutRoute(request("/api/auth/logout", {}, { pending: restartedToken }));
  expect(missingCsrf.status).toBe(403);
  expect(await missingCsrf.json()).toEqual({ error: { code: "csrf_rejected" } });
  const wrongOrigin = await logoutRoute(request("/api/auth/logout", {}, {
    ...preauthOption(), pending: restartedToken, origin: "https://wrong.example.test",
  }));
  expect(wrongOrigin.status).toBe(403);
  expect(await wrongOrigin.json()).toEqual({ error: { code: "origin_rejected" } });
  const pendingRows = () => state.db.select({ userId: founderMfaChallenges.userId }).from(founderMfaChallenges)
    .where(eq(founderMfaChallenges.userId, user.id));
  expect(await pendingRows()).toEqual([{ userId: user.id }]);
  const loggedOut = await logoutRoute(request("/api/auth/logout", {}, { ...preauthOption(), pending: restartedToken }));
  expect(loggedOut.status).toBe(200);
  expect(loggedOut.cookies.get(MFA_PENDING_COOKIE)?.maxAge).toBe(0);
  expect(await pendingRows()).toEqual([]);
  expect((await mfaRoute(request("/api/auth/mfa", body, { ...preauthOption(), pending: restartedToken }))).status).toBe(403);
});

test("the admin invitation journey runs through the real HTTP entry points", async () => {
  const admin = await createAdmin();
  const storeId = await createStore(admin.auth);

  const invite = await issueInvite(admin.auth, storeId, "merchant@example.com");
  const lookup = await lookupRoute(
    request("/api/invitations/lookup", { token: invite.token }, preauthOption()),
  );
  expect(lookup.status).toBe(200);
  expect(await lookup.json()).toMatchObject({
    storeName: "Route Store",
    email: "merchant@example.com",
    accountExists: false,
  });

  const acceptBody = { token: invite.token, password: PASSWORD, locale: "ar" };
  const missingCsrf = await acceptRoute(
    request("/api/invitations/accept", { ...acceptBody, verificationCode: invite.verificationCode }),
  );
  expect(await missingCsrf.json()).toEqual({ error: { code: "csrf_rejected" } });
  const wrongOrigin = await acceptRoute(request(
    "/api/invitations/accept", { ...acceptBody, verificationCode: invite.verificationCode },
    { ...preauthOption(), origin: "https://wrong.example.test" },
  ));
  expect(await wrongOrigin.json()).toEqual({ error: { code: "origin_rejected" } });
  const linkOnly = await acceptRoute(request("/api/invitations/accept", acceptBody, preauthOption()));
  expect(linkOnly.status).toBe(403);
  expect(linkOnly.cookies.get(SESSION_COOKIE)).toBeUndefined();
  expect(await linkOnly.json()).toEqual({ error: { code: "invitation_proof_invalid" } });

  const merchantAuth = await acceptInvite(invite);
  const merchant = await authenticateSession(state.db, merchantAuth.session);
  expect(merchant?.email).toBe("merchant@example.com");
  expect(merchant?.isPlatformAdmin).toBe(false);

  const retried = await acceptRoute(
    request("/api/invitations/accept", { ...acceptBody, verificationCode: invite.verificationCode }, preauthOption()),
  );
  expect(retried.status).toBe(409);
  expect(await retried.json()).toEqual({ error: { code: "invitation_used" } });

  const forbidden = await createStoreRoute(
    request(
      "/api/admin/stores",
      { name: "Merchant Store", operationKey: randomUUID() },
      { auth: merchantAuth, csrf: merchantAuth.csrf },
    ),
  );
  expect(forbidden.status).toBe(403);
  expect(await forbidden.json()).toEqual({ error: { code: "forbidden" } });
});

test("handlers enforce origin, CSRF, session and admin permissions server side", async () => {
  const admin = await createAdmin();

  const wrongOrigin = await loginRoute(
    request(
      "/api/auth/login",
      { email: admin.email, password: PASSWORD, locale: "ar" },
      { preauth: true, csrf: PREAUTH, origin: "https://evil.example" },
    ),
  );
  expect(wrongOrigin.status).toBe(403);
  expect(await wrongOrigin.json()).toEqual({ error: { code: "origin_rejected" } });

  const noPreauth = await loginRoute(
    request("/api/auth/login", { email: admin.email, password: PASSWORD, locale: "ar" }, { preauth: false }),
  );
  expect(noPreauth.status).toBe(403);
  expect(await noPreauth.json()).toEqual({ error: { code: "csrf_rejected" } });

  const noSession = await createStoreRoute(
    request("/api/admin/stores", { name: "No Auth", operationKey: randomUUID() }),
  );
  expect(noSession.status).toBe(403);
  expect(await noSession.json()).toEqual({ error: { code: "forbidden" } });

  const noCsrf = await createStoreRoute(
    request(
      "/api/admin/stores",
      { name: "No CSRF", operationKey: randomUUID() },
      { auth: admin.auth },
    ),
  );
  expect(noCsrf.status).toBe(403);
  expect(await noCsrf.json()).toEqual({ error: { code: "csrf_rejected" } });
});

function readSessionRevocation(auth: AuthCookies) {
  return state.db.select({ revokedAt: sessions.revokedAt }).from(sessions)
    .where(eq(sessions.tokenHash, hashToken(auth.session)));
}

function readLogoutAudits() {
  return state.db.select().from(administrativeAuditEvents)
    .where(eq(administrativeAuditEvents.action, "founder.sessions.revoke"));
}

test.each([undefined, "invalid-keyset"])("Founder logout revokes despite unusable MFA keys (%s)", async (keyset) => {
  const { auth } = await createAdmin();
  const principal = await authenticateSession(state.db, auth.session);
  expect(principal?.mfaVerifiedAt).toBeInstanceOf(Date);
  const [otherFounder] = await state.db.insert(users).values({
    email: "other-founder@example.test", passwordHash: "synthetic", isPlatformAdmin: true,
  }).returning({ id: users.id });
  const { sessionToken: otherToken, csrfToken: otherCsrf } = await seedVerifiedFounder(state.db, otherFounder);
  const logout = (options: Parameters<typeof request>[2] = {}) =>
    logoutRoute(request("/api/auth/logout", {}, { auth, ...options }));
  const stepUp = () => stepUpRoute(request("/api/admin/mfa/step-up", { code: "000000" }, { auth, csrf: auth.csrf }));

  vi.stubEnv("FOUNDER_MFA_SEED_KEYS", keyset);
  try {
    expect(await authenticateSession(state.db, auth.session)).toBeNull();
    const denied = await stepUp();
    expect(denied.status).toBe(403);
    expect(await denied.json()).toEqual({ error: { code: "forbidden" } });
    const crossOrigin = await logout({ csrf: auth.csrf, origin: "https://wrong.example.test" });
    expect(crossOrigin.status).toBe(403);
    expect(await crossOrigin.json()).toEqual({ error: { code: "origin_rejected" } });
    for (const options of [{}, { csrf: otherCsrf }, { auth: { ...auth, csrf: otherCsrf }, csrf: otherCsrf }]) {
      const rejected = await logout(options);
      expect(rejected.status).toBe(403);
      expect(await rejected.json()).toEqual({ error: { code: "csrf_rejected" } });
      expect(rejected.cookies.get(SESSION_COOKIE)).toBeUndefined();
      expect(await readSessionRevocation(auth)).toEqual([{ revokedAt: null }]);
    }
    expect(await readLogoutAudits()).toEqual([]);

    const responses = await Promise.all([logout({ csrf: auth.csrf }), logout({ csrf: auth.csrf })]);
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(response.cookies.get(SESSION_COOKIE)?.maxAge).toBe(0);
      expect(response.cookies.get(CSRF_COOKIE)?.maxAge).toBe(0);
    }
    expect(await readSessionRevocation(auth)).toEqual([{ revokedAt: expect.any(Date) }]);
    expect(await readLogoutAudits()).toEqual([expect.objectContaining({
      actorUserId: principal?.userId, targetId: principal?.userId, outcome: "succeeded", reason: "routine",
    })]);
  } finally {
    vi.unstubAllEnvs();
  }

  expect(await authenticateSession(state.db, auth.session)).toBeNull();
  const denied = await stepUp();
  expect(denied.status).toBe(403);
  expect(await denied.json()).toEqual({ error: { code: "forbidden" } });
  expect(await authenticateSession(state.db, otherToken)).toMatchObject({ userId: otherFounder.id });
  expect((await logout()).status).toBe(200);
  expect(await readLogoutAudits()).toHaveLength(1);
});

test("Founder logout rolls back when its required audit insert fails", async () => {
  const { auth } = await createAdmin();
  await state.db.execute(sql`
    create function reject_logout_audit() returns trigger language plpgsql as $$
    begin
      raise exception 'synthetic logout audit failure';
    end
    $$;
    create trigger reject_logout_audit before insert on administrative_audit_events
      for each row when (new.action = 'founder.sessions.revoke') execute function reject_logout_audit();
  `);
  const logout = () => logoutRoute(request("/api/auth/logout", {}, { auth, csrf: auth.csrf }));
  vi.stubEnv("FOUNDER_MFA_SEED_KEYS", undefined);
  try {
    const failed = await logout();
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: { code: "internal" } });
    expect(failed.cookies.get(SESSION_COOKIE)).toBeUndefined();
    expect(await readSessionRevocation(auth)).toEqual([{ revokedAt: null }]);
    expect(await readLogoutAudits()).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    await state.db.execute(sql`
      drop trigger reject_logout_audit on administrative_audit_events;
      drop function reject_logout_audit();
    `);
  }
  expect(await authenticateSession(state.db, auth.session)).not.toBeNull();
  expect((await logout()).status).toBe(200);
  expect(await readLogoutAudits()).toHaveLength(1);
});

test("logout safely clears cookies without a live session", async () => {
  const { auth } = await createAdmin();
  await state.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1_000) })
    .where(eq(sessions.tokenHash, hashToken(auth.session)));
  for (const cookies of [undefined, { ...auth, session: "unknown" }, auth]) {
    const response = await logoutRoute(request("/api/auth/logout", {}, { auth: cookies }));
    expect(response.status).toBe(200);
    expect(response.cookies.get(SESSION_COOKIE)?.maxAge).toBe(0);
  }
  expect(await readSessionRevocation(auth)).toEqual([{ revokedAt: null }]);
  expect(await readLogoutAudits()).toEqual([]);
});

test("logout, invitation revocation and account disable invalidate access", async () => {
  const admin = await createAdmin();
  const storeId = await createStore(admin.auth);
  const invite = await issueInvite(admin.auth, storeId, "merchant@example.com");
  const merchantAuth = await acceptInvite(invite);
  const merchant = await authenticateSession(state.db, merchantAuth.session);

  const revocation = await revokeRoute(
    request(`/api/admin/invitations/${invite.invitationId}/revoke`, {}, { auth: admin.auth, csrf: admin.auth.csrf }),
    { params: Promise.resolve({ invitationId: invite.invitationId }) },
  );
  expect(revocation.status).toBe(409);

  const missingCsrf = await logoutRoute(request("/api/auth/logout", {}, { auth: merchantAuth }));
  expect(missingCsrf.status).toBe(403);
  expect(await authenticateSession(state.db, merchantAuth.session)).not.toBeNull();
  const logout = await logoutRoute(
    request("/api/auth/logout", {}, { auth: merchantAuth, csrf: merchantAuth.csrf }),
  );
  expect(logout.status).toBe(200);
  expect(await authenticateSession(state.db, merchantAuth.session)).toBeNull();

  const secondLogin = await login("merchant@example.com", PASSWORD);
  expect(await authenticateSession(state.db, secondLogin.session)).not.toBeNull();

  const disable = await disableRoute(
    request(`/api/admin/users/${merchant!.userId}/disable`, {}, { auth: admin.auth, csrf: admin.auth.csrf }),
    { params: Promise.resolve({ userId: merchant!.userId }) },
  );
  expect(disable.status).toBe(200);
  expect(await authenticateSession(state.db, secondLogin.session)).toBeNull();
});

test("revoked invitations are rejected without echoing the token", async () => {
  const admin = await createAdmin();
  const storeId = await createStore(admin.auth);
  const invite = await issueInvite(admin.auth, storeId, "revoked@example.com");
  const revoke = await revokeRoute(
    request(`/api/admin/invitations/${invite.invitationId}/revoke`, {}, { auth: admin.auth, csrf: admin.auth.csrf }),
    { params: Promise.resolve({ invitationId: invite.invitationId }) },
  );
  expect(revoke.status).toBe(200);

  const lookup = await lookupRoute(
    request("/api/invitations/lookup", { token: invite.token }, preauthOption()),
  );
  expect(lookup.status).toBe(410);
  const body = await lookup.text();
  expect(body).not.toContain(invite.token);
  expect(JSON.parse(body)).toEqual({ error: { code: "invitation_revoked" } });
});

test("direct reissue API enforces scope, authorization, CSRF, and operation intent", async () => {
  const admin = await createAdmin();
  const storeId = await createStore(admin.auth);
  const otherStore = await createStore(admin.auth);
  const invite = await issueInvite(admin.auth, storeId, "replace@example.test");
  const other = await issueInvite(admin.auth, otherStore, "other@example.test");
  const merchant = await acceptInvite(other);
  const body = { previousInvitationId: invite.invitationId, operationKey: randomUUID(), locale: "en" };
  const replace = (
    id: string, input: Record<string, unknown>, options: Parameters<typeof request>[2],
  ) => inviteRoute(request(`/api/admin/stores/${id}/invitations`, input, options), {
    params: Promise.resolve({ storeId: id }),
  });
  const adminOptions = { auth: admin.auth, csrf: admin.auth.csrf };
  expect((await replace(storeId, body, {})).status).toBe(403);
  expect((await replace(storeId, body, { auth: merchant, csrf: merchant.csrf })).status).toBe(403);
  expect(await (await replace(storeId, body, { auth: admin.auth })).json())
    .toEqual({ error: { code: "csrf_rejected" } });
  expect(await (await replace(storeId, body, { ...adminOptions, origin: "https://wrong.example.test" })).json())
    .toEqual({ error: { code: "origin_rejected" } });
  expect((await replace(otherStore, body, adminOptions)).status).toBe(404);
  expect((await replace(storeId, { ...body, email: "override@example.test" }, adminOptions)).status).toBe(400);

  const result = await replace(storeId, body, adminOptions);
  expect(result.status).toBe(201);
  expect(result.headers.get("cache-control")).toBe("no-store");
  const fresh = await result.json();
  expect(fresh).toMatchObject({
    invitation: { email: "replace@example.test", role: "owner" },
    verificationCode: expect.stringMatching(/^[a-f0-9]{32}$/),
  });
  expect(fresh.inviteUrl).not.toContain(fresh.verificationCode);
  const replay = await replace(storeId, body, adminOptions);
  expect(replay.status).toBe(200);
  expect(await replay.json()).toEqual({
    invitation: fresh.invitation, inviteUrl: null, verificationCode: null, replayed: true,
  });
  expect((await replace(storeId, { ...body, ttlHours: 24 }, adminOptions)).status).toBe(409);
  expect((await replace(storeId, { ...body, previousInvitationId: other.invitationId }, adminOptions)).status).toBe(409);
});
