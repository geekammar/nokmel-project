import { randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import {
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import {
  createCategory,
  createProduct,
  publishProduct,
} from "../../src/modules/catalog";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  issueInvitation,
} from "../../src/modules/stores";
import { switchPricingMode } from "./shipping-settings";
import {
  addProductToCart,
  confirmCheckout,
  prepareCheckoutQuote,
  setCartPaymentMethod,
  setCartZone,
  updateCartField,
} from "../../src/modules/checkout";
import {
  recordPaymentSenderPhone,
  submitManualPaymentEvidence,
  updateManualWalletSettings,
} from "../../src/modules/payments";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  SESSION_COOKIE,
} from "../../src/shared/cookies";
import { POST as walletRoute } from "../../src/app/api/stores/[storeId]/wallet/route";
import { POST as reviewRoute } from "../../src/app/api/stores/[storeId]/orders/[orderId]/payment/review/route";
import { GET as evidenceRoute } from "../../src/app/api/stores/[storeId]/payment-evidence/[evidenceId]/route";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const state = vi.hoisted(() => ({ db: undefined as unknown as Database }));
vi.mock("@/db/client", () => ({ database: () => state.db }));

const PASSWORD = "correct horse battery staple";
const ORIGIN = "http://localhost";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

let disposable: DisposableDatabase;
let close: () => Promise<void>;
type AuthCookies = { session: string; csrf: string };

beforeAll(async () => {
  disposable = await createDisposableDatabase("payment_routes");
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
  options: { csrf?: string; auth?: AuthCookies; method?: "GET" | "POST"; origin?: string } = {},
): NextRequest {
  const headers = new Headers({ origin: options.origin ?? ORIGIN });
  if (options.method !== "GET") headers.set("content-type", "application/json");
  if (options.csrf) headers.set(CSRF_HEADER, options.csrf);
  const req = new NextRequest(`${ORIGIN}${path}`, {
    method: options.method ?? "POST",
    headers,
    ...(options.method === "GET" ? {} : { body: JSON.stringify(body) }),
  });
  if (options.auth) {
    req.cookies.set(SESSION_COOKIE, options.auth.session);
    req.cookies.set(CSRF_COOKIE, options.auth.csrf);
  }
  return req;
}

function principalFor(user: { id: string; email: string; isPlatformAdmin: boolean }): Principal {
  return {
    userId: user.id,
    email: user.email,
    isPlatformAdmin: user.isPlatformAdmin,
    sessionId: randomUUID(),
    csrfTokenHash: "0".repeat(64),
    sessionExpiresAt: new Date(Date.now() + 60_000),
  };
}

async function adminAndAuth() {
  const user = await bootstrapFirstAdmin(state.db, {
    email: "admin@example.com",
    password: PASSWORD,
  });
  const { principal: admin } = await seedVerifiedFounder(state.db, user);
  return { admin };
}

async function merchantAuth(
  admin: Principal,
  storeId: string,
  email: string,
): Promise<{ principal: Principal; auth: AuthCookies }> {
  const invitation = await issueInvitation(state.db, admin, {
    storeId,
    email,
    role: "owner",
    ttlHours: 72,
    operationKey: randomUUID(),
  });
  if (!invitation.token) throw new Error("Expected a fresh invitation.");
  const accepted = await acceptInvitation(state.db, {
    token: invitation.token,
    verificationCode: invitation.verificationCode,
    password: PASSWORD,
  });
  const principal = principalFor({
    id: accepted.user.id,
    email: accepted.user.email,
    isPlatformAdmin: false,
  });
  return {
    principal,
    auth: { session: accepted.session.sessionToken, csrf: accepted.session.csrfToken },
  };
}

async function createWalletTenant(admin: Principal, suffix: string) {
  const store = await createDraftStore(state.db, admin, {
    name: `Route Wallet ${suffix}`,
    operationKey: randomUUID(),
  });
  const merchant = await merchantAuth(
    admin,
    store.store.id,
    `route-wallet-${suffix}@example.com`,
  );
  await updateManualWalletSettings(state.db, merchant.principal, {
    storeId: store.store.id,
    enabled: true,
    recipientName: "Route Wallet",
    recipientPhone: "01000000000",
    instructionsAr: "",
    instructionsEn: "Send proof.",
    expiryHours: 24,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  const zone = await createShippingZone(state.db, merchant.principal, {
    storeId: store.store.id,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 1_000,
    enabled: true,
    operationKey: randomUUID(),
  });
  await switchPricingMode(state.db, merchant.principal, store.store.id, "area");
  const category = await createCategory(state.db, merchant.principal, {
    storeId: store.store.id,
    slug: `route-tea-${suffix}`,
    nameAr: "شاي",
    nameEn: "Tea",
    enabled: true,
    operationKey: randomUUID(),
  });
  const created = await createProduct(state.db, merchant.principal, {
    storeId: store.store.id,
    categoryId: category.id,
    slug: `route-product-${suffix}`,
    nameAr: "شاي",
    nameEn: "Tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 9_000,
    onHand: 3,
    operationKey: randomUUID(),
  });
  const product = await publishProduct(state.db, merchant.principal, {
    storeId: store.store.id,
    productId: created.id,
    expectedRevision: created.revision,
    operationKey: randomUUID(),
  });
  await state.db.execute(sql`update stores set status = 'active' where id = ${store.store.id}`);

  const actor = { buyerId: randomUUID(), storeId: store.store.id };
  await addProductToCart(state.db, actor, { productId: product.id });
  await updateCartField(state.db, actor, { field: "customerName", value: "Route Buyer" });
  await updateCartField(state.db, actor, { field: "customerPhone", value: "+201000000021" });
  await updateCartField(state.db, actor, { field: "addressText", value: "10 Route Street, Cairo" });
  await setCartZone(state.db, actor, { zoneId: zone.id });
  await setCartPaymentMethod(state.db, actor, { paymentMethod: "manual_wallet" });
  const quote = await prepareCheckoutQuote(state.db, actor);
  const confirmed = await confirmCheckout(state.db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  await recordPaymentSenderPhone(state.db, actor, {
    orderId: confirmed.order.id,
    senderPhone: "01100000021",
  });
  const submitted = await submitManualPaymentEvidence(state.db, actor, {
    orderId: confirmed.order.id,
    submissionKey: `route:${randomUUID()}`,
    evidence: { kind: "screenshot", bytes: PNG, contentType: "image/png" },
  });
  return {
    ...merchant,
    storeId: store.store.id,
    order: submitted.order,
    evidence: submitted.evidence,
  };
}

test("wallet and payment routes enforce CSRF, store scope and authorized evidence access", async () => {
  const { admin } = await adminAndAuth();
  const tenant = await createWalletTenant(admin, "a");
  const other = await createWalletTenant(admin, "b");

  const walletBody = {
    enabled: true,
    recipientName: "Route Wallet",
    recipientPhone: "01000000001",
    instructionsAr: "",
    instructionsEn: "Send proof.",
    expiryHours: 12,
    expectedRevision: 1,
    operationKey: randomUUID(),
  };
  const noCsrf = await walletRoute(
    request(`/api/stores/${tenant.storeId}/wallet`, walletBody, { auth: tenant.auth }),
    { params: Promise.resolve({ storeId: tenant.storeId }) },
  );
  expect(noCsrf.status).toBe(403);
  expect(await noCsrf.json()).toEqual({ error: { code: "csrf_rejected" } });

  const crossStore = await walletRoute(
    request(
      `/api/stores/${tenant.storeId}/wallet`,
      walletBody,
      { auth: other.auth, csrf: other.auth.csrf },
    ),
    { params: Promise.resolve({ storeId: tenant.storeId }) },
  );
  expect(crossStore.status).toBe(403);
  expect(await crossStore.json()).toEqual({ error: { code: "forbidden" } });

  const saved = await walletRoute(
    request(
      `/api/stores/${tenant.storeId}/wallet`,
      walletBody,
      { auth: tenant.auth, csrf: tenant.auth.csrf },
    ),
    { params: Promise.resolve({ storeId: tenant.storeId }) },
  );
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({
    settings: { enabled: true, expiryHours: 12, revision: 2 },
  });

  const reviewBody = {
    evidenceId: tenant.evidence.id,
    decision: "verified",
    reason: "Route review matched the transfer.",
    expectedVersion: tenant.order.revision,
    operationKey: randomUUID(),
  };
  const crossReview = await reviewRoute(
    request(
      `/api/stores/${tenant.storeId}/orders/${tenant.order.id}/payment/review`,
      reviewBody,
      { auth: other.auth, csrf: other.auth.csrf },
    ),
    {
      params: Promise.resolve({
        storeId: tenant.storeId,
        orderId: tenant.order.id,
      }),
    },
  );
  expect(crossReview.status).toBe(403);

  const reviewed = await reviewRoute(
    request(
      `/api/stores/${tenant.storeId}/orders/${tenant.order.id}/payment/review`,
      reviewBody,
      { auth: tenant.auth, csrf: tenant.auth.csrf },
    ),
    {
      params: Promise.resolve({
        storeId: tenant.storeId,
        orderId: tenant.order.id,
      }),
    },
  );
  expect(reviewed.status).toBe(200);
  expect(await reviewed.json()).toMatchObject({
    review: {
      decision: "verified",
      late: false,
      paymentStatus: "wallet_verified",
    },
  });

  const noSession = await evidenceRoute(
    request(
      `/api/stores/${tenant.storeId}/payment-evidence/${tenant.evidence.id}`,
      null,
      { method: "GET" },
    ),
    {
      params: Promise.resolve({
        storeId: tenant.storeId,
        evidenceId: tenant.evidence.id,
      }),
    },
  );
  expect(noSession.status).toBe(403);

  const otherStoreEvidence = await evidenceRoute(
    request(
      `/api/stores/${other.storeId}/payment-evidence/${tenant.evidence.id}`,
      null,
      { method: "GET", auth: other.auth },
    ),
    {
      params: Promise.resolve({
        storeId: other.storeId,
        evidenceId: tenant.evidence.id,
      }),
    },
  );
  expect(otherStoreEvidence.status).toBe(404);

  const evidence = await evidenceRoute(
    request(
      `/api/stores/${tenant.storeId}/payment-evidence/${tenant.evidence.id}`,
      null,
      { method: "GET", auth: tenant.auth },
    ),
    {
      params: Promise.resolve({
        storeId: tenant.storeId,
        evidenceId: tenant.evidence.id,
      }),
    },
  );
  expect(evidence.status).toBe(200);
  expect(evidence.headers.get("content-type")).toBe("image/png");
  expect(evidence.headers.get("cache-control")).toBe("private, no-store");
  expect(Buffer.from(await evidence.arrayBuffer()).equals(PNG)).toBe(true);
});
