import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { operationKeys, stores } from "../../src/db/schema";
import { getBuyerCatalog } from "../../src/modules/catalog";
import { parseProductContent, productCommandFingerprint } from "../../src/modules/catalog/product-authoring";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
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
import { POST as createProductRoute } from "../../src/app/api/stores/[storeId]/products/route";
import { POST as editProductRoute } from "../../src/app/api/stores/[storeId]/products/[productId]/route";
import { POST as publishProductRoute } from "../../src/app/api/stores/[storeId]/products/[productId]/publish/route";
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

async function createAdmin(): Promise<AuthCookies> {
  const user = await bootstrapFirstAdmin(state.db, { email: "admin@example.com", password: PASSWORD });
  const { sessionToken, csrfToken } = await seedVerifiedFounder(state.db, user);
  return { session: sessionToken, csrf: csrfToken };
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
  const payload = (await invitation.json()) as { inviteUrl: string; verificationCode: string };
  const token = new URL(payload.inviteUrl).hash.slice(1);
  const accepted = await acceptRoute(
    request("/api/invitations/accept", {
      token, verificationCode: payload.verificationCode, password: PASSWORD, locale: "ar",
    }, { csrf: PREAUTH }),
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

test("canonical merchant route creates a draft, edits it, then publishes with its own revision and retry key", async () => {
  const admin = await createAdmin();
  const storeId = await createStore(admin, "Store");
  const auth = await merchantFor(admin, storeId, "owner@example.com");
  const path = `/api/stores/${storeId}/products`;
  const post = (url: string, body: unknown) => request(url, body, { auth, csrf: auth.csrf });
  const draft = { name: "اختبار", nameLocale: "ar", description: "", descriptionLocale: "ar",
    priceMinor: 42500, onHand: 3, imageMediaIds: [], operationKey: randomUUID() };
  const route = { params: Promise.resolve({ storeId }) };
  const first = await createProductRoute(post(path, draft), route);
  expect(first.status).toBe(201);
  const { product } = await first.json();
  expect(product).toMatchObject({ status: "draft", revision: 0, replayed: false });
  expect((await createProductRoute(post(path, draft), route)).status).toBe(200);
  const detail = { params: Promise.resolve({ storeId, productId: product.id }) };
  const itemPath = `${path}/${product.id}`;
  const edit = { ...draft, slug: product.slug, categoryId: product.categoryId, name: "أسود",
    operationKey: randomUUID(), expectedRevision: 0 };
  expect((await editProductRoute(post(itemPath, edit), detail)).status).toBe(200);
  const publish = { expectedRevision: 1, operationKey: randomUUID() };
  const result = await publishProductRoute(post(`${itemPath}/publish`, publish), detail);
  expect(result.status).toBe(200);
  expect(await result.json()).toMatchObject({ product: { id: product.id, status: "published", revision: 2 } });
  const wrong = await createProductRoute(request(path, draft, { auth }), route);
  expect(wrong.status).toBe(403);
});

test("quick create keeps historical default receipts and independently saves visibility, publishing and Offers", async () => {
  const admin = await createAdmin();
  const storeId = await createStore(admin, "Offers fixture");
  const auth = await merchantFor(admin, storeId, "offers-owner@example.test");
  const path = `/api/stores/${storeId}/products`;
  const post = (url: string, body: unknown) => request(url, body, { auth, csrf: auth.csrf });
  const route = { params: Promise.resolve({ storeId }) };
  const original = {
    name: "Default fixture", nameLocale: "en", description: "", descriptionLocale: "en",
    priceMinor: 12345, onHand: 3, imageMediaIds: [], operationKey: randomUUID(),
  };
  const originalDraft = await createProductRoute(post(path, original), route);
  expect(originalDraft.status).toBe(201);
  const defaultProduct = (await originalDraft.json()).product;
  expect(defaultProduct).toMatchObject({ status: "draft", saleEnabled: true, featuredOffer: false });
  const [receipt] = await state.db.select().from(operationKeys).where(eq(operationKeys.key, original.operationKey));
  // Independently build the old six-field fingerprint, before visibility existed.
  expect(receipt.result.fingerprint).toBe(productCommandFingerprint([
    null, null, parseProductContent(original, "create").values, original.priceMinor, original.onHand, [],
  ]));
  const oldReplay = await createProductRoute(post(path, original), route);
  const explicitDefaults = await createProductRoute(post(path, { ...original, saleEnabled: true, featuredOffer: false }), route);
  for (const replay of [oldReplay, explicitDefaults]) {
    expect(replay.status).toBe(200);
    expect((await replay.json()).product).toMatchObject({ id: defaultProduct.id, revision: 0, replayed: true });
  }
  expect((await createProductRoute(post(path, { ...original, featuredOffer: true }), route)).status).toBe(409);

  async function createOptions(name: string, saleEnabled: boolean) {
    const command = { ...original, name, operationKey: randomUUID(), saleEnabled, featuredOffer: true };
    const response = await createProductRoute(post(path, command), route);
    expect(response.status).toBe(201);
    const draft = (await response.json()).product;
    expect(draft).toMatchObject({ status: "draft", revision: 0, saleEnabled, featuredOffer: true, priceMinor: original.priceMinor });
    const replay = await createProductRoute(post(path, command), route);
    expect(replay.status).toBe(200);
    expect((await replay.json()).product).toMatchObject({ id: draft.id, revision: 0, replayed: true });
    expect((await createProductRoute(post(path, { ...command, saleEnabled: !saleEnabled }), route)).status).toBe(409);
    return draft.id as string;
  }
  const featured = await createOptions("Featured perfume", true);
  const paused = await createOptions("Paused perfume", false);
  const invalid = await createProductRoute(post(path, { ...original, operationKey: randomUUID(), featuredOffer: "true" }), route);
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({ error: { field: "featuredOffer" } });

  await state.db.update(stores).set({ status: "active" }).where(eq(stores.id, storeId));
  const offers = () => getBuyerCatalog(state.db, storeId, { locale: "en", offersOnly: true });
  expect((await offers()).items).toEqual([]);
  for (const [productId, saleEnabled] of [[featured, true], [paused, false]] as const) {
    const publish = { expectedRevision: 0, operationKey: randomUUID() };
    const detailRoute = { params: Promise.resolve({ storeId, productId }) };
    const publishPath = `${path}/${productId}/publish`;
    const first = await publishProductRoute(post(publishPath, publish), detailRoute);
    expect(first.status).toBe(200);
    expect((await first.json()).product).toMatchObject({ id: productId, revision: 1, status: "published", saleEnabled, featuredOffer: true });
    const replay = await publishProductRoute(post(publishPath, publish), detailRoute);
    expect(replay.status).toBe(200);
    expect((await replay.json()).product).toMatchObject({ id: productId, revision: 1, replayed: true });
  }
  expect((await offers()).items).toMatchObject([{ id: featured, priceMinor: original.priceMinor }]);
  const ordinary = await getBuyerCatalog(state.db, storeId, { locale: "en" });
  expect(ordinary.items.find(({ id }) => id === paused)).toMatchObject({ saleEnabled: false, priceMinor: original.priceMinor });
});
