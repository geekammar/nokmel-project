import { randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import { eq } from "drizzle-orm";
import { operationKeys, stores } from "../../src/db/schema";
import { bootstrapFirstAdmin } from "../../src/modules/identity";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  PREAUTH_COOKIE,
  SESSION_COOKIE,
} from "../../src/shared/cookies";
import { POST as createStoreRoute } from "../../src/app/api/admin/stores/route";
import { POST as inviteRoute } from "../../src/app/api/admin/stores/[storeId]/invitations/route";
import { POST as acceptRoute } from "../../src/app/api/invitations/accept/route";
import { POST as settingsRoute } from "../../src/app/api/stores/[storeId]/settings/route";
import { GET as salesProcessRead, POST as salesProcessRoute } from "../../src/app/api/stores/[storeId]/sales-process/route";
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
  disposable = await createDisposableDatabase("shipping_legacy_routes");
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
  options: { csrf?: string; auth?: AuthCookies } = {},
): NextRequest {
  const headers = new Headers({
    origin: ORIGIN,
    "content-type": "application/json",
    "x-forwarded-for": "127.0.0.1",
  });
  if (options.csrf) headers.set(CSRF_HEADER, options.csrf);
  const req = new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  req.cookies.set(PREAUTH_COOKIE, PREAUTH);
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

function salesProcessBody() {
  return {
    deliveryCustomerNameRequirement: "required",
    quantitySelectionEnabled: true,
    inventoryTrackingEnabled: true,
    expectedRevision: 0,
    operationKey: randomUUID(),
  };
}

test("R04: the storefront settings route rejects stale shipping-pricing fields without partial application", async () => {
  const admin = await createAdmin();
  const storeId = await createStore(admin, "Legacy Settings Store");
  const merchant = await merchantFor(admin, storeId, "settings-legacy@example.com");

  // An older open storefront page still sends the removed pricing fields.
  for (const stale of [
    { telegramFlatFeeMinor: 5_500 },
    { telegramDefaultZoneId: null },
    { telegramFlatFeeMinor: 0, telegramDefaultZoneId: null },
  ]) {
    const response = await settingsRoute(
      request(`/api/stores/${storeId}/settings`, { ...settingsBody(), ...stale }, {
        auth: merchant,
        csrf: merchant.csrf,
      }),
      { params: Promise.resolve({ storeId }) },
    );
    expect(response.status).toBe(409);
    const payload = (await response.json()) as {
      error: { code: string; field: string };
    };
    expect(payload.error.code).toBe("stale_shipping_mutation");
  }

  // Nothing was partially applied: the settings revision is unchanged and no
  // flat-rate pricing row was created.
  const [store] = await state.db.select().from(stores).where(eq(stores.id, storeId));
  expect(store!.settingsRevision).toBe(0);

  // A current client without those fields still succeeds.
  const current = await settingsRoute(
    request(`/api/stores/${storeId}/settings`, settingsBody(), { auth: merchant, csrf: merchant.csrf }),
    { params: Promise.resolve({ storeId }) },
  );
  expect(current.status).toBe(200);
});

test("R04: the sales-process route rejects stale fulfillment fields without partial application", async () => {
  const admin = await createAdmin();
  const storeId = await createStore(admin, "Legacy Sales Process Store");
  const merchant = await merchantFor(admin, storeId, "sales-legacy@example.com");

  for (const stale of [
    { fulfillmentMethod: "pickup" },
    { pickupInstructionsAr: "الاستلام من الفرع." },
    { pickupCustomerPhoneRequirement: "hidden" },
  ]) {
    const response = await salesProcessRoute(
      request(`/api/stores/${storeId}/sales-process`, { ...salesProcessBody(), ...stale }, {
        auth: merchant,
        csrf: merchant.csrf,
      }),
      { params: Promise.resolve({ storeId }) },
    );
    expect(response.status).toBe(409);
    const payload = (await response.json()) as { error: { code: string } };
    expect(payload.error.code).toBe("stale_shipping_mutation");
  }

  const [store] = await state.db.select().from(stores).where(eq(stores.id, storeId));
  expect(store!.settingsRevision).toBe(0);
  expect(store!.fulfillmentMethod).toBe("delivery");

  const current = await salesProcessRoute(
    request(`/api/stores/${storeId}/sales-process`, salesProcessBody(), {
      auth: merchant,
      csrf: merchant.csrf,
    }),
    { params: Promise.resolve({ storeId }) },
  );
  expect(current.status).toBe(200);
});


test("R05 sales process read-back is private and only bound receipts report a save", async () => {
  const admin = await createAdmin();
  const storeId = await createStore(admin, "Scoped sales process fixture");
  const otherStoreId = await createStore(admin, "Another sales process fixture");
  const owner = await merchantFor(admin, storeId, "sales-owner@example.com");
  const other = await merchantFor(admin, otherStoreId, "sales-other@example.com");
  const endpoint = `/api/stores/${storeId}/sales-process`;
  const context = { params: Promise.resolve({ storeId }) };
  async function read(auth?: AuthCookies) {
    const req = new NextRequest(`${ORIGIN}${endpoint}`);
    if (auth) req.cookies.set(SESSION_COOKIE, auth.session);
    return salesProcessRead(req, context);
  }
  for (const auth of [undefined, other]) {
    const rejected = await read(auth);
    expect(rejected.status).toBe(403);
    expect(rejected.headers.get("Cache-Control")).toBe("no-store");
    expect(await rejected.json()).not.toHaveProperty("settings");
  }
  const before = await read(owner);
  expect(before.status).toBe(200);
  expect(before.headers.get("Cache-Control")).toBe("no-store");
  expect(await before.json()).toEqual({ settings: { id: storeId, storeId, revision: 0 } });

  const command = { ...salesProcessBody(), inventoryTrackingEnabled: false };
  function save() {
    return salesProcessRoute(request(endpoint, command, { auth: owner, csrf: owner.csrf }), context);
  }
  expect((await salesProcessRoute(request(endpoint, command, { auth: owner }), context)).status).toBe(403);
  expect(await (await save()).json()).toMatchObject({
    replayed: false, settings: { id: storeId, storeId, revision: 1, inventoryTrackingEnabled: false },
  });
  expect(await (await read(owner)).json()).toEqual({ settings: { id: storeId, storeId, revision: 1 } });

  // Simulate a pre-binding receipt; there is no safe basis to confirm its payload.
  await state.db.update(operationKeys).set({ result: { storeId, settingsRevision: 1 } })
    .where(eq(operationKeys.key, command.operationKey));
  const unbound = await save();
  expect(unbound.status).toBe(409);
  expect(await unbound.json()).toMatchObject({ error: { code: "conflict" } });
  const [row] = await state.db.select().from(stores).where(eq(stores.id, storeId));
  // The before/after recovery reads above use a legitimate setup-stage merchant.
  expect(row).toMatchObject({
    status: "draft", settingsRevision: 1, inventoryTrackingEnabled: false, fulfillmentMethod: "delivery",
  });

  // Keep the same session and revision: suspension alone must prevent a
  // mounted form from treating this read as permission to retry a write.
  await state.db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeId));
  const suspended = await read(owner);
  expect(suspended.status).toBe(403);
  expect(suspended.headers.get("Cache-Control")).toBe("no-store");
  expect(await suspended.json()).toEqual({ error: { code: "store_suspended" } });
  const [unchanged] = await state.db.select().from(stores).where(eq(stores.id, storeId));
  expect(unchanged).toMatchObject({ status: "suspended", settingsRevision: 1, inventoryTrackingEnabled: false });
});
