import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import {
  authenticateSession,
  bootstrapFirstAdmin,
} from "../../src/modules/identity";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  PREAUTH_COOKIE,
  SESSION_COOKIE,
} from "../../src/shared/cookies";
import { POST as loginRoute } from "../../src/app/api/auth/login/route";
import { POST as logoutRoute } from "../../src/app/api/auth/logout/route";
import { POST as createStoreRoute } from "../../src/app/api/admin/stores/route";
import { POST as inviteRoute } from "../../src/app/api/admin/stores/[storeId]/invitations/route";
import { POST as revokeRoute } from "../../src/app/api/admin/invitations/[invitationId]/revoke/route";
import { POST as disableRoute } from "../../src/app/api/admin/users/[userId]/disable/route";
import { POST as lookupRoute } from "../../src/app/api/invitations/lookup/route";
import { POST as acceptRoute } from "../../src/app/api/invitations/accept/route";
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
});

function request(
  path: string,
  body: unknown,
  options: {
    csrf?: string;
    auth?: AuthCookies;
    preauth?: boolean;
    origin?: string;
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
  await bootstrapFirstAdmin(state.db, { email, password: PASSWORD });
  return { email, auth: await login(email, PASSWORD) };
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
): Promise<{ invitationId: string; token: string; inviteUrl: string }> {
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
  };
  const token = new URL(payload.inviteUrl).hash.slice(1);
  expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  return { invitationId: payload.invitation.id, token, inviteUrl: payload.inviteUrl };
}

async function acceptInvite(token: string): Promise<AuthCookies> {
  const response = await acceptRoute(
    request("/api/invitations/accept", { token, password: PASSWORD, locale: "ar" }, preauthOption()),
  );
  expect(response.status).toBe(200);
  const session = response.cookies.get(SESSION_COOKIE)?.value;
  const csrf = response.cookies.get(CSRF_COOKIE)?.value;
  expect(session).toBeTruthy();
  expect(csrf).toBeTruthy();
  return { session: session!, csrf: csrf! };
}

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

  const merchantAuth = await acceptInvite(invite.token);
  const merchant = await authenticateSession(state.db, merchantAuth.session);
  expect(merchant?.email).toBe("merchant@example.com");
  expect(merchant?.isPlatformAdmin).toBe(false);

  const retried = await acceptRoute(
    request("/api/invitations/accept", { token: invite.token, password: PASSWORD, locale: "ar" }, preauthOption()),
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

test("logout, invitation revocation and account disable invalidate access", async () => {
  const admin = await createAdmin();
  const storeId = await createStore(admin.auth);
  const invite = await issueInvite(admin.auth, storeId, "merchant@example.com");
  const merchantAuth = await acceptInvite(invite.token);
  const merchant = await authenticateSession(state.db, merchantAuth.session);

  const revocation = await revokeRoute(
    request(`/api/admin/invitations/${invite.invitationId}/revoke`, {}, { auth: admin.auth, csrf: admin.auth.csrf }),
    { params: Promise.resolve({ invitationId: invite.invitationId }) },
  );
  expect(revocation.status).toBe(409);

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
