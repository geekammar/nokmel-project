import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import { bootstrapFirstAdmin } from "../../src/modules/identity";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  PREAUTH_COOKIE,
  SESSION_COOKIE,
} from "../../src/shared/cookies";
import { POST as loginRoute } from "../../src/app/api/auth/login/route";
import { POST as createStoreRoute } from "../../src/app/api/admin/stores/route";
import { POST as inviteRoute } from "../../src/app/api/admin/stores/[storeId]/invitations/route";
import { POST as acceptRoute } from "../../src/app/api/invitations/accept/route";
import { POST as settingsRoute } from "../../src/app/api/stores/[storeId]/settings/route";
import { POST as categoriesRoute } from "../../src/app/api/stores/[storeId]/categories/route";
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
  disposable = await createDisposableDatabase("catalog_routes");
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
  options: { csrf?: string; auth?: AuthCookies; preauth?: boolean; origin?: string } = {},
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

async function login(email: string): Promise<AuthCookies> {
  const response = await loginRoute(
    request("/api/auth/login", { email, password: PASSWORD, locale: "ar" }, { csrf: PREAUTH }),
  );
  expect(response.status).toBe(200);
  return {
    session: response.cookies.get(SESSION_COOKIE)!.value,
    csrf: response.cookies.get(CSRF_COOKIE)!.value,
  };
}

async function createAdmin(): Promise<AuthCookies> {
  await bootstrapFirstAdmin(state.db, { email: "admin@example.com", password: PASSWORD });
  return login("admin@example.com");
}

async function createStore(admin: AuthCookies, name: string): Promise<string> {
  const response = await createStoreRoute(
    request("/api/admin/stores", { name, operationKey: randomUUID() }, { auth: admin, csrf: admin.csrf }),
  );
  expect(response.status).toBe(201);
  return ((await response.json()) as { store: { id: string } }).store.id;
}

async function merchantFor(admin: AuthCookies, storeId: string, email: string): Promise<AuthCookies> {
  const invitation = await inviteRoute(
    request(
      `/api/admin/stores/${storeId}/invitations`,
      { email, role: "owner", ttlHours: 72, operationKey: randomUUID(), locale: "ar" },
      { auth: admin, csrf: admin.csrf },
    ),
    { params: Promise.resolve({ storeId }) },
  );
  expect(invitation.status).toBe(201);
  const payload = (await invitation.json()) as { inviteUrl: string };
  const token = new URL(payload.inviteUrl).hash.slice(1);
  const accepted = await acceptRoute(
    request("/api/invitations/accept", { token, password: PASSWORD, locale: "ar" }, { csrf: PREAUTH }),
  );
  expect(accepted.status).toBe(200);
  return {
    session: accepted.cookies.get(SESSION_COOKIE)!.value,
    csrf: accepted.cookies.get(CSRF_COOKIE)!.value,
  };
}

function settingsBody() {
  return {
    nameAr: "متجر",
    nameEn: "Store",
    greetingAr: "مرحبًا",
    greetingEn: "Welcome",
    supportPhone: "+201000000001",
    defaultLocale: "ar",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  };
}

test("merchant catalog routes enforce origin, CSRF, store scope and validation", async () => {
  const admin = await createAdmin();
  const storeA = await createStore(admin, "Store A");
  const storeB = await createStore(admin, "Store B");
  const merchantA = await merchantFor(admin, storeA, "a@example.com");
  const merchantB = await merchantFor(admin, storeB, "b@example.com");

  const noCsrf = await settingsRoute(
    request(`/api/stores/${storeA}/settings`, settingsBody(), { auth: merchantA }),
    { params: Promise.resolve({ storeId: storeA }) },
  );
  expect(noCsrf.status).toBe(403);
  expect(await noCsrf.json()).toEqual({ error: { code: "csrf_rejected" } });

  const wrongOrigin = await settingsRoute(
    request(
      `/api/stores/${storeA}/settings`,
      settingsBody(),
      { auth: merchantA, csrf: merchantA.csrf, origin: "https://evil.example" },
    ),
    { params: Promise.resolve({ storeId: storeA }) },
  );
  expect(wrongOrigin.status).toBe(403);
  expect(await wrongOrigin.json()).toEqual({ error: { code: "origin_rejected" } });

  const foreignStore = await settingsRoute(
    request(`/api/stores/${storeA}/settings`, settingsBody(), { auth: merchantB, csrf: merchantB.csrf }),
    { params: Promise.resolve({ storeId: storeA }) },
  );
  expect(foreignStore.status).toBe(403);
  expect(await foreignStore.json()).toEqual({ error: { code: "forbidden" } });

  const invalid = await settingsRoute(
    request(
      `/api/stores/${storeA}/settings`,
      { ...settingsBody(), nameAr: "" },
      { auth: merchantA, csrf: merchantA.csrf },
    ),
    { params: Promise.resolve({ storeId: storeA }) },
  );
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: { code: "invalid_input", field: "nameAr" } });

  const saved = await settingsRoute(
    request(`/api/stores/${storeA}/settings`, settingsBody(), { auth: merchantA, csrf: merchantA.csrf }),
    { params: Promise.resolve({ storeId: storeA }) },
  );
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({ settings: { settingsRevision: 1 } });

  const savedLabels = await settingsRoute(
    request(
      `/api/stores/${storeA}/settings`,
      {
        ...settingsBody(),
        expectedRevision: 1,
        storefrontLabelOverrides: { ar: { browse: "قائمة الطعام" }, en: { browse: "Food menu" } },
      },
      { auth: merchantA, csrf: merchantA.csrf },
    ),
    { params: Promise.resolve({ storeId: storeA }) },
  );
  expect(savedLabels.status).toBe(200);
  expect(await savedLabels.json()).toMatchObject({
    settings: {
      settingsRevision: 2,
      storefrontLabelOverrides: { ar: { browse: "قائمة الطعام" }, en: { browse: "Food menu" } },
    },
  });

  const invalidLabel = await settingsRoute(
    request(
      `/api/stores/${storeA}/settings`,
      {
        ...settingsBody(),
        expectedRevision: 2,
        storefrontLabelOverrides: { ar: { newestProducts: "Newest" } },
      },
      { auth: merchantA, csrf: merchantA.csrf },
    ),
    { params: Promise.resolve({ storeId: storeA }) },
  );
  expect(invalidLabel.status).toBe(400);
  expect(await invalidLabel.json()).toEqual({
    error: { code: "invalid_input", field: "storefrontLabelOverrides.ar.newestProducts" },
  });

  const foreignCategory = await categoriesRoute(
    request(
      `/api/stores/${storeB}/categories`,
      { slug: "tea", nameAr: "شاي", nameEn: "Tea", operationKey: randomUUID() },
      { auth: merchantA, csrf: merchantA.csrf },
    ),
    { params: Promise.resolve({ storeId: storeB }) },
  );
  expect(foreignCategory.status).toBe(403);
});
