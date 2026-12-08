import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import {
  authenticateSession,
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
  updateStoreSettings,
} from "../../src/modules/stores";
import {
  addProductToCart,
  confirmCheckout,
  prepareCheckoutQuote,
  setCartPaymentMethod,
  setCartZone,
  updateCartField,
  type BuyerActor,
} from "../../src/modules/checkout";
import {
  countOrdersNeedingAttention,
  countOrdersNeedingTransferReview,
  getMerchantOrder,
  listMerchantOrders,
  listOrdersNeedingAttention,
  listOrdersNeedingTransferReview,
} from "../../src/modules/orders";
import {
  recordPaymentSenderPhone,
  reviewManualPayment,
  submitManualPaymentEvidence,
  updateManualWalletSettings,
} from "../../src/modules/payments";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";
const DETAILS = {
  customerName: "Buyer One",
  customerPhone: "+201000000001",
  addressText: "12 Nile Street, Cairo",
};

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("merchant-orders-view");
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

async function adminPrincipal(): Promise<Principal> {
  const user = await bootstrapFirstAdmin(db, { email: "admin@example.com", password: PASSWORD });
  return principalFor({ ...user, isPlatformAdmin: true });
}

async function merchantFor(admin: Principal, storeId: string, email: string): Promise<Principal> {
  const invitation = await issueInvitation(db, admin, {
    storeId,
    email,
    role: "owner",
    ttlHours: 72,
    operationKey: randomUUID(),
  });
  if (!invitation.token) throw new Error("Expected a fresh invitation.");
  const accepted = await acceptInvitation(db, { token: invitation.token, password: PASSWORD });
  const principal = await authenticateSession(db, accepted.session.sessionToken);
  if (!principal) throw new Error("Expected an authenticated merchant.");
  return principal;
}

type StoreSetup = Awaited<ReturnType<typeof createStoreSetup>>;

async function createStoreSetup(admin: Principal, suffix: string) {
  const store = await createDraftStore(db, admin, {
    name: `View Store ${suffix}`,
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(
    admin,
    store.store.id,
    `view-${suffix}@example.com`,
  );
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: `متجر العرض ${suffix}`,
    nameEn: `View Store ${suffix}`,
    greetingAr: "مرحبًا",
    greetingEn: "Welcome",
    supportPhone: "+201000000001",
    defaultLocale: "en",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  const zone = await createShippingZone(db, merchant, {
    storeId: store.store.id,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 2_500,
    enabled: true,
    operationKey: randomUUID(),
  });
  const category = await createCategory(db, merchant, {
    storeId: store.store.id,
    slug: `view-tea-${suffix}`,
    nameAr: "شاي",
    nameEn: "Tea",
    enabled: true,
    operationKey: randomUUID(),
  });
  const created = await createProduct(db, merchant, {
    storeId: store.store.id,
    categoryId: category.id,
    slug: `view-product-${suffix}`,
    nameAr: "شاي العرض",
    nameEn: "View tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 10_000,
    onHand: 5,
    operationKey: randomUUID(),
  });
  const product = await publishProduct(db, merchant, {
    storeId: store.store.id,
    productId: created.id,
    expectedRevision: created.revision,
    operationKey: randomUUID(),
  });
  await updateManualWalletSettings(db, merchant, {
    storeId: store.store.id,
    enabled: true,
    recipientName: "View Wallet",
    recipientPhone: "01000000000",
    instructionsAr: "حوّل المبلغ ثم أرسل الإثبات هنا.",
    instructionsEn: "Send the amount, then submit proof here.",
    expiryHours: 24,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set status = 'active' where id = ${store.store.id}`);
  return { admin, merchant, storeId: store.store.id, zone, category, product };
}

async function placeOrder(
  setup: StoreSetup,
  input: { paymentMethod?: "cod" | "manual_wallet"; buyerId?: string } = {},
) {
  const actor: BuyerActor = {
    buyerId: input.buyerId ?? randomUUID(),
    storeId: setup.storeId,
  };
  await addProductToCart(db, actor, { productId: setup.product.id });
  await updateCartField(db, actor, { field: "customerName", value: DETAILS.customerName });
  await updateCartField(db, actor, { field: "customerPhone", value: DETAILS.customerPhone });
  await updateCartField(db, actor, { field: "addressText", value: DETAILS.addressText });
  await setCartZone(db, actor, { zoneId: setup.zone.id });
  // The wallet is enabled on this store, so the buyer must choose explicitly.
  await setCartPaymentMethod(db, actor, {
    paymentMethod: input.paymentMethod ?? "cod",
  });
  const quote = await prepareCheckoutQuote(db, actor);
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  return { actor, quote, order: confirmed.order };
}

async function submitReference(actor: BuyerActor, orderId: string, reference: string) {
  await recordPaymentSenderPhone(db, actor, {
    orderId,
    senderPhone: "01100000002",
  });
  return submitManualPaymentEvidence(db, actor, {
    orderId,
    submissionKey: `ref:${randomUUID()}`,
    evidence: { kind: "reference", reference },
  });
}

test("attention counts and the attention list match for COD and wallet orders", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  await placeOrder(setup); // COD pending — attention
  const wallet = await placeOrder(setup, { paymentMethod: "manual_wallet" });
  await submitReference(wallet.actor, wallet.order.id, "VF-0001"); // under review — attention
  await placeOrder(setup, { paymentMethod: "manual_wallet" }); // awaiting proof — not attention

  await expect(countOrdersNeedingAttention(db, setup.merchant, setup.storeId)).resolves.toBe(2);
  const list = await listOrdersNeedingAttention(db, setup.merchant, setup.storeId);
  expect(list).toHaveLength(2);
  expect(new Set(list.map((order) => order.paymentStatus)).has("wallet_under_review")).toBe(true);
});

test("transfer review count and list cover only wallet orders under review", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  await placeOrder(setup); // COD — excluded
  const wallet = await placeOrder(setup, { paymentMethod: "manual_wallet" });
  await submitReference(wallet.actor, wallet.order.id, "VF-0002");
  await placeOrder(setup, { paymentMethod: "manual_wallet" }); // awaiting proof — excluded

  await expect(
    countOrdersNeedingTransferReview(db, setup.merchant, setup.storeId),
  ).resolves.toBe(1);
  const list = await listOrdersNeedingTransferReview(db, setup.merchant, setup.storeId);
  expect(list.items).toHaveLength(1);
  expect(list.items[0].paymentStatus).toBe("wallet_under_review");
  expect(list.nextCursor).toBeNull();
});

test("a late payment exception counts toward attention without touching payment queries", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const wallet = await placeOrder(setup, { paymentMethod: "manual_wallet" });
  const submitted = await submitReference(wallet.actor, wallet.order.id, "VF-0003");
  const detail = await getMerchantOrder(db, setup.merchant, setup.storeId, wallet.order.id);
  // Rejection cancels the pre-shipment order; no attention remains.
  await reviewManualPayment(db, setup.merchant, {
    storeId: setup.storeId,
    orderId: wallet.order.id,
    evidenceId: submitted.evidence.id,
    decision: "rejected",
    reason: "Transfer did not match the store wallet.",
    source: "merchant_dashboard",
    expectedVersion: detail.revision,
    operationKey: randomUUID(),
  });
  expect(await countOrdersNeedingAttention(db, setup.merchant, setup.storeId)).toBe(0);

  // Proof after the rejection is a late financial exception and needs attention.
  const late = await submitReference(wallet.actor, wallet.order.id, "VF-LATE");
  expect(late.late).toBe(true);
  await expect(countOrdersNeedingAttention(db, setup.merchant, setup.storeId)).resolves.toBe(1);
  const list = await listOrdersNeedingAttention(db, setup.merchant, setup.storeId);
  expect(list).toHaveLength(1);
  expect(list[0].paymentException).toBe(true);
  const cod = await placeOrder(setup);
  const first = await listMerchantOrders(db, setup.merchant, setup.storeId, {
    attentionOnly: true, limit: 1,
  });
  expect(first.nextCursor).toBeTruthy();
  const second = await listMerchantOrders(db, setup.merchant, setup.storeId, {
    attentionOnly: true, limit: 1, cursor: first.nextCursor,
  });
  const items = [...first.items, ...second.items];
  expect(items).toHaveLength(await countOrdersNeedingAttention(db, setup.merchant, setup.storeId));
  expect(new Set(items.map((order) => order.id))).toEqual(new Set([wallet.order.id, cod.order.id]));
  expect(items.find((order) => order.id === wallet.order.id)?.paymentException).toBe(true);
  expect(second.nextCursor).toBeNull();
});

test("each order view paginates by the full timestamp and breaks ties by order ID", async () => {
  const admin = await adminPrincipal();
  const setup = await createStoreSetup(admin, "a");
  const ids: string[] = [];
  for (const [index, reference] of ["VF-0011", "VF-0012", "VF-0013"].entries()) {
    const wallet = await placeOrder(setup, { paymentMethod: "manual_wallet" });
    await submitReference(wallet.actor, wallet.order.id, reference);
    ids.push(wallet.order.id);
    const time = index === 0 ? "2026-01-01T12:00:00.123999Z" : "2026-01-01T12:00:00.123456Z";
    await db.execute(sql`update orders set created_at = ${time}::timestamptz where id = ${wallet.order.id}`);
  }

  const expected = [ids[0], ...ids.slice(1).sort().reverse()];
  const reads = [
    (cursor?: string) => listMerchantOrders(db, setup.merchant, setup.storeId, { limit: 1, cursor }),
    (cursor?: string) => listMerchantOrders(db, setup.merchant, setup.storeId, {
      limit: 1, cursor, attentionOnly: true,
    }),
    (cursor?: string) => listOrdersNeedingTransferReview(db, setup.merchant, setup.storeId, { limit: 1, cursor }),
  ];
  for (const read of reads) {
    const first = await read();
    expect(first.nextCursor).toBeTruthy();
    const second = await read(first.nextCursor!);
    expect(second.nextCursor).toBeTruthy();
    const last = await read(second.nextCursor!);
    expect(last.nextCursor).toBeNull();
    expect([...first.items, ...second.items, ...last.items].map((order) => order.id)).toEqual(expected);
  }
});

test("view reads are store-scoped and require workspace membership", async () => {
  const admin = await adminPrincipal();
  const setupA = await createStoreSetup(admin, "a");
  const setupB = await createStoreSetup(admin, "b");
  await placeOrder(setupA);

  // A second store sees only its own (empty) view.
  expect(await countOrdersNeedingAttention(db, setupB.merchant, setupB.storeId)).toBe(0);
  expect(
    (await listOrdersNeedingTransferReview(db, setupB.merchant, setupB.storeId)).items,
  ).toHaveLength(0);

  // Cross-store and anonymous reads are forbidden.
  await expect(
    countOrdersNeedingAttention(db, setupB.merchant, setupA.storeId),
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    countOrdersNeedingTransferReview(db, null, setupA.storeId),
  ).rejects.toMatchObject({ code: "forbidden" });
  await expect(
    listOrdersNeedingTransferReview(db, setupB.merchant, setupA.storeId),
  ).rejects.toMatchObject({ code: "forbidden" });
});
