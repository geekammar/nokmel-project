import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import {
  checkoutCarts,
  checkoutQuotes,
  inventoryReservations,
  notificationIntents,
  orderLines,
  orders,
} from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import {
  createCategory,
  createProduct,
  publishProduct,
  updateProduct,
  getBuyerCatalog,
} from "../../src/modules/catalog";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  getStoreSettings,
  issueInvitation,
  updateShippingZone,
  updateStoreSettings,
} from "../../src/modules/stores";
import {
  addProductToCart,
  confirmCheckout,
  getBuyerCart,
  getBuyerOrder,
  getQuoteForBuyer,
  listBuyerOrders,
  prepareCheckoutQuote,
  setCartItemQuantity,
  setCartZone,
  updateCartField,
  type BuyerActor,
} from "../../src/modules/checkout";
import { defaultStorefrontOrder } from "../../src/shared/storefront-menu";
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
  disposable = await createDisposableDatabase("checkout");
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

async function setupStore(input: { priceMinor?: number; onHand?: number; feeMinor?: number } = {}) {
  const admin = await adminPrincipal();
  const store = await createDraftStore(db, admin, {
    name: "Checkout Store",
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(admin, store.store.id, "checkout-merchant@example.com");
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: "متجر الطلب",
    nameEn: "Checkout Store",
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
    feeMinor: input.feeMinor ?? 2_500,
    enabled: true,
    operationKey: randomUUID(),
  });
  const category = await createCategory(db, merchant, {
    storeId: store.store.id,
    slug: "tea",
    nameAr: "شاي",
    nameEn: "Tea",
    enabled: true,
    operationKey: randomUUID(),
  });
  const created = await createProduct(db, merchant, {
    storeId: store.store.id,
    categoryId: category.id,
    slug: "classic-tea",
    nameAr: "شاي كلاسيك",
    nameEn: "Classic tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: input.priceMinor ?? 12_500,
    onHand: input.onHand ?? 4,
    operationKey: randomUUID(),
  });
  const product = await publishProduct(db, merchant, {
    storeId: store.store.id,
    productId: created.id,
    expectedRevision: created.revision,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set status = 'active' where id = ${store.store.id}`);
  return { admin, merchant, storeId: store.store.id, zone, category, product };
}

function buyer(storeId: string): BuyerActor {
  return { buyerId: randomUUID(), storeId };
}

async function addDetailsAndPrepare(
  actor: BuyerActor,
  setup: Awaited<ReturnType<typeof setupStore>>,
  input: { quantity?: number; details?: Partial<typeof DETAILS> } = {},
) {
  await addProductToCart(db, actor, { productId: setup.product.id });
  if ((input.quantity ?? 1) !== 1) {
    await setCartItemQuantity(db, actor, {
      skuId: setup.product.skuId,
      quantity: input.quantity,
    });
  }
  const details = { ...DETAILS, ...input.details };
  await updateCartField(db, actor, { field: "customerName", value: details.customerName });
  await updateCartField(db, actor, { field: "customerPhone", value: details.customerPhone });
  await updateCartField(db, actor, { field: "addressText", value: details.addressText });
  await setCartZone(db, actor, { zoneId: setup.zone.id });
  return prepareCheckoutQuote(db, actor);
}

async function counts() {
  const [orderCount] = await db.select({ value: sql<number>`count(*)::int` }).from(orders);
  const [lineCount] = await db.select({ value: sql<number>`count(*)::int` }).from(orderLines);
  const [reservationCount] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(inventoryReservations);
  const [intentCount] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(notificationIntents);
  return {
    orders: orderCount.value,
    lines: lineCount.value,
    reservations: reservationCount.value,
    intents: intentCount.value,
  };
}

test("creates and confirms a COD quote with historical lines, reservation and receipt intent", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup, { quantity: 2 });
  expect(quote.status).toBe("pending");
  expect(quote.version).toBe(1);
  expect(quote.checkoutKey).toMatch(/^[A-Za-z0-9_-]{24}$/);
  expect(quote.lines).toHaveLength(1);
  expect(quote.subtotalMinor).toBe(25_000);
  expect(quote.shippingFeeMinor).toBe(2_500);
  expect(quote.totalMinor).toBe(27_500);

  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.replayed).toBe(false);
  expect(confirmed.order.storeId).toBe(setup.storeId);
  expect(confirmed.order.buyerId).toBe(actor.buyerId);
  expect(confirmed.order.quoteId).toBe(quote.id);
  expect(confirmed.order.quoteVersion).toBe(quote.version);
  expect(confirmed.order.checkoutKey).toBe(quote.checkoutKey);
  expect(confirmed.order.orderNumber).toMatch(/^NK-\d{6,}$/);
  expect(confirmed.order.paymentMethod).toBe("cod");
  expect(confirmed.order.paymentStatus).toBe("cod_pending");
  expect(confirmed.order.fulfillmentStatus).toBe("pending");
  expect(confirmed.order.lines).toHaveLength(1);
  expect(confirmed.order.lines[0]?.quantity).toBe(2);
  expect(confirmed.order.lines[0]?.lineTotalMinor).toBe(25_000);

  const [storedQuote] = await db
    .select()
    .from(checkoutQuotes)
    .where(eq(checkoutQuotes.id, quote.id));
  expect(storedQuote.status).toBe("confirmed");
  expect(storedQuote.orderId).toBe(confirmed.order.id);

  const [storedCart] = await db
    .select()
    .from(checkoutCarts)
    .where(
      and(
        eq(checkoutCarts.storeId, setup.storeId),
        eq(checkoutCarts.buyerId, actor.buyerId),
      ),
    );
  expect(storedCart.status).toBe("converted");

  const reservations = await db
    .select()
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, confirmed.order.id));
  expect(reservations).toHaveLength(1);
  expect(reservations[0]?.status).toBe("active");
  expect(reservations[0]?.quantity).toBe(2);

  const intents = await db
    .select()
    .from(notificationIntents)
    .where(eq(notificationIntents.orderId, confirmed.order.id));
  expect(intents).toHaveLength(1);
  expect(intents[0]?.status).toBe("pending");
  expect(intents[0]?.payload.orderNumber).toBe(confirmed.order.orderNumber);

  const list = await listBuyerOrders(db, actor);
  expect(list.items.map((order) => order.id)).toEqual([confirmed.order.id]);
  const loaded = await getBuyerOrder(db, actor, confirmed.order.id);
  expect(loaded?.lines).toHaveLength(1);
  expect(loaded?.orderNumber).toBe(confirmed.order.orderNumber);
});

test("rejects a stale price before writing an order", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup);

  await updateProduct(db, setup.merchant, {
    storeId: setup.storeId,
    productId: setup.product.id,
    categoryId: setup.category.id,
    slug: setup.product.slug,
    nameAr: setup.product.nameAr,
    nameEn: setup.product.nameEn,
    descriptionAr: setup.product.descriptionAr,
    descriptionEn: setup.product.descriptionEn,
    priceMinor: 13_000,
    onHand: setup.product.onHand,
    expectedRevision: setup.product.revision,
    operationKey: randomUUID(),
  });

  await expect(
    confirmCheckout(db, actor, {
      checkoutKey: quote.checkoutKey,
      expectedVersion: quote.version,
    }),
  ).rejects.toMatchObject({ code: "checkout_stale" });
  expect(await counts()).toEqual({ orders: 0, lines: 0, reservations: 0, intents: 0 });
});

test("features a product at its current price and blocks an old quote after pausing sale", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup);
  const { product } = setup;
  async function saveSaleSettings(revision: number, saleEnabled: boolean) {
    return updateProduct(db, setup.merchant, {
      ...product,
      storeId: setup.storeId,
      productId: product.id,
      saleEnabled,
      featuredOffer: true,
      expectedRevision: revision,
      operationKey: randomUUID(),
    });
  }
  const featured = await saveSaleSettings(product.revision, true);
  const offers = await getBuyerCatalog(db, setup.storeId, { locale: "en", offersOnly: true });
  expect(offers.items).toMatchObject([{ id: product.id, priceMinor: product.priceMinor }]);

  const paused = await saveSaleSettings(featured.revision, false);
  expect(paused.onHand).toBe(product.onHand);
  expect((await getBuyerCatalog(db, setup.storeId, { locale: "en", offersOnly: true })).items).toEqual([]);
  await expect(addProductToCart(db, buyer(setup.storeId), { productId: product.id }))
    .rejects.toMatchObject({ code: "cart_unavailable" });
  await expect(confirmCheckout(db, actor, { checkoutKey: quote.checkoutKey, expectedVersion: quote.version }))
    .rejects.toMatchObject({ code: "cart_unavailable" });
  expect(await counts()).toEqual({ orders: 0, lines: 0, reservations: 0, intents: 0 });
});

test("rejects a stale shipping fee before writing an order", async () => {
  const setup = await setupStore({ feeMinor: 3_000 });
  const actor = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup);
  await updateShippingZone(db, setup.merchant, {
    storeId: setup.storeId,
    zoneId: setup.zone.id,
    nameAr: setup.zone.nameAr,
    nameEn: setup.zone.nameEn,
    feeMinor: 4_000,
    enabled: true,
    expectedRevision: setup.zone.revision,
    operationKey: randomUUID(),
  });
  await expect(
    confirmCheckout(db, actor, {
      checkoutKey: quote.checkoutKey,
      expectedVersion: quote.version,
    }),
  ).rejects.toMatchObject({ code: "checkout_stale" });
  expect(await counts()).toEqual({ orders: 0, lines: 0, reservations: 0, intents: 0 });
});

test("rejects an old quote version and accepts the exact reviewed version", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  const first = await addDetailsAndPrepare(actor, setup);
  const second = await prepareCheckoutQuote(db, actor);
  expect(second.version).toBe(first.version + 1);

  await expect(
    confirmCheckout(db, actor, {
      checkoutKey: first.checkoutKey,
      expectedVersion: first.version,
    }),
  ).rejects.toMatchObject({ code: "checkout_stale" });

  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: second.checkoutKey,
    expectedVersion: second.version,
  });
  expect(confirmed.order.quoteVersion).toBe(second.version);
  expect((await counts()).orders).toBe(1);
});

test("allows exactly one of two buyers to reserve the last unit", async () => {
  const setup = await setupStore({ onHand: 1 });
  const first = buyer(setup.storeId);
  const second = buyer(setup.storeId);
  const firstQuote = await addDetailsAndPrepare(first, setup);
  const secondQuote = await addDetailsAndPrepare(second, setup);

  const results = await Promise.allSettled([
    confirmCheckout(db, first, {
      checkoutKey: firstQuote.checkoutKey,
      expectedVersion: firstQuote.version,
    }),
    confirmCheckout(db, second, {
      checkoutKey: secondQuote.checkoutKey,
      expectedVersion: secondQuote.version,
    }),
  ]);
  const fulfilled = results.filter((result) => result.status === "fulfilled");
  const rejected = results.filter((result) => result.status === "rejected");
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  if (rejected[0]?.status === "rejected") {
    expect(rejected[0].reason).toMatchObject({ code: "out_of_stock" });
  }

  const [orderCount] = await db.select({ value: sql<number>`count(*)::int` }).from(orders);
  expect(orderCount.value).toBe(1);
  const active = await db
    .select()
    .from(inventoryReservations)
    .where(eq(inventoryReservations.status, "active"));
  expect(active).toHaveLength(1);
  expect(active[0]?.quantity).toBe(1);
});

test("replays the same order, scopes My Orders and rejects a wrong buyer", async () => {
  const setup = await setupStore({ onHand: 5 });
  const actor = buyer(setup.storeId);
  const other = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup);
  const first = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  const replay = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(replay.replayed).toBe(true);
  expect(replay.order.id).toBe(first.order.id);
  expect(replay.order.orderNumber).toBe(first.order.orderNumber);
  expect((await counts()).orders).toBe(1);
  expect((await counts()).intents).toBe(1);

  await expect(
    confirmCheckout(db, other, {
      checkoutKey: quote.checkoutKey,
      expectedVersion: quote.version,
    }),
  ).rejects.toMatchObject({ code: "not_found" });
  expect(await listBuyerOrders(db, other)).toEqual({ items: [], nextCursor: null });
  expect(await getBuyerOrder(db, other, first.order.id)).toBeNull();
});

test("rolls back order, lines, reservation and receipt intent when a later write fails", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup);
  await db.execute(sql`create table p04_fail_once (id int primary key, remaining int not null)`);
  await db.execute(sql`insert into p04_fail_once values (1, 1)`);
  await db.execute(sql`
    create function p04_fail_receipt() returns trigger language plpgsql as $$
    begin
      if (select remaining from p04_fail_once where id = 1) > 0 then
        update p04_fail_once set remaining = remaining - 1 where id = 1;
        raise exception 'forced p04 receipt failure';
      end if;
      return new;
    end $$;
  `);
  await db.execute(sql`
    create trigger p04_fail_receipt before insert on notification_intents
    for each row execute function p04_fail_receipt();
  `);
  try {
    await expect(
      confirmCheckout(db, actor, {
        checkoutKey: quote.checkoutKey,
        expectedVersion: quote.version,
      }),
    ).rejects.toBeTruthy();
  } finally {
    await db.execute(sql`drop trigger p04_fail_receipt on notification_intents`);
    await db.execute(sql`drop function p04_fail_receipt()`);
    await db.execute(sql`drop table p04_fail_once`);
  }
  expect(await counts()).toEqual({ orders: 0, lines: 0, reservations: 0, intents: 0 });
  const [storedQuote] = await db
    .select()
    .from(checkoutQuotes)
    .where(eq(checkoutQuotes.id, quote.id));
  expect(storedQuote.status).toBe("pending");
  const [storedCart] = await db
    .select()
    .from(checkoutCarts)
    .where(
      and(
        eq(checkoutCarts.storeId, setup.storeId),
        eq(checkoutCarts.buyerId, actor.buyerId),
      ),
    );
  expect(storedCart.status).toBe("open");

  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.replayed).toBe(false);
  expect((await counts()).orders).toBe(1);
});

test("bounds My Orders pages and keeps them scoped to the buyer", async () => {
  const setup = await setupStore({ onHand: 10 });
  const actor = buyer(setup.storeId);
  const other = buyer(setup.storeId);
  const created: string[] = [];
  for (let index = 0; index < 3; index += 1) {
    const quote = await addDetailsAndPrepare(actor, setup);
    const confirmed = await confirmCheckout(db, actor, {
      checkoutKey: quote.checkoutKey,
      expectedVersion: quote.version,
    });
    created.push(confirmed.order.id);
  }
  const first = await listBuyerOrders(db, actor, { limit: 2 });
  expect(first.items).toHaveLength(2);
  expect(first.nextCursor).toBeTruthy();
  const second = await listBuyerOrders(db, actor, {
    limit: 2,
    cursor: first.nextCursor,
  });
  expect(second.items).toHaveLength(1);
  expect(second.nextCursor).toBeNull();
  const ids = [...first.items, ...second.items].map((order) => order.id);
  expect(new Set(ids).size).toBe(3);
  expect([...ids].sort()).toEqual([...created].sort());
  expect(await listBuyerOrders(db, other, { limit: 2 })).toEqual({
    items: [],
    nextCursor: null,
  });
});

test("storefront label edits during checkout keep the cart and pending quote valid", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup, { quantity: 2 });
  const before = await getBuyerCart(db, actor);
  expect(before.items).toHaveLength(1);
  expect(before.subtotalMinor).toBe(25_000);

  const { settings } = await getStoreSettings(db, setup.merchant, setup.storeId);
  await updateStoreSettings(db, setup.merchant, {
    ...settings,
    storeId: setup.storeId,
    storefrontOrder: [...defaultStorefrontOrder],
    storefrontLabelOverrides: {
      ar: { cart: "صينية الطلب", checkoutStart: "ابدأ إتمام الطلب" },
      en: { cart: "Order tray", checkoutStart: "Start checkout" },
    },
    expectedRevision: settings.settingsRevision,
    operationKey: randomUUID(),
  });

  const after = await getBuyerCart(db, actor);
  expect(after.items).toEqual(before.items);
  expect(after.subtotalMinor).toBe(before.subtotalMinor);
  const pending = await getQuoteForBuyer(db, actor, quote.id);
  expect(pending).toMatchObject({
    status: "pending",
    version: quote.version,
    subtotalMinor: 25_000,
    shippingFeeMinor: 2_500,
    totalMinor: 27_500,
  });

  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.order.totalMinor).toBe(27_500);
});
