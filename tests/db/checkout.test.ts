import { randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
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
  stores,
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
import { switchPricingMode } from "./shipping-settings";
import {
  addProductToCart,
  confirmCheckout,
  getBuyerCart,
  getBuyerOrder,
  listBuyerOrders,
  prepareCheckoutQuote,
  setCartItemQuantity,
  setCartPaymentMethod,
  setCartZone,
  updateCartField,
  type BuyerActor,
} from "../../src/modules/checkout";
import {
  updateCashOnDeliverySettings,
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

async function adminPrincipal(): Promise<Principal> {
  const user = await bootstrapFirstAdmin(db, { email: "admin@example.com", password: PASSWORD });
  return (await seedVerifiedFounder(db, user)).principal;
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
  const accepted = await acceptInvitation(db, { ...invitation, password: PASSWORD });
  const principal = await authenticateSession(db, accepted.session.sessionToken);
  if (!principal) throw new Error("Expected an authenticated merchant.");
  return principal;
}

async function setupStore(input: {
  priceMinor?: number;
  onHand?: number;
  feeMinor?: number;
  admin?: Principal;
  email?: string;
} = {}) {
  const admin = input.admin ?? await adminPrincipal();
  const store = await createDraftStore(db, admin, {
    name: "Checkout Store",
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(
    admin,
    store.store.id,
    input.email ?? "checkout-merchant@example.com",
  );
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
  await switchPricingMode(db, merchant, store.store.id, "area");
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

async function enableWallet(merchant: Principal, storeId: string) {
  await updateManualWalletSettings(db, merchant, {
    storeId,
    enabled: true,
    recipientName: "Nokmel Wallet",
    recipientPhone: "01000000000",
    instructionsAr: "حوّل المبلغ ثم أرسل الإثبات هنا.",
    instructionsEn: "Send the amount, then submit proof here.",
    expiryHours: 24,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
}

/**
 * Simulates a legacy store default zone (a regular group pinned as the
 * store default) directly on the store row. The canonical writer no longer
 * produces this state, but existing stores can still carry it.
 */
async function setDefaultZone(storeId: string, zoneId: string) {
  await db
    .update(stores)
    .set({ telegramDefaultZoneId: zoneId })
    .where(eq(stores.id, storeId));
}

async function addDetailsAndPrepare(
  actor: BuyerActor,
  setup: Awaited<ReturnType<typeof setupStore>>,
  input: {
    quantity?: number;
    details?: Partial<typeof DETAILS>;
    paymentMethod?: "cod" | "manual_wallet";
  } = {},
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
  if (input.paymentMethod) {
    await setCartPaymentMethod(db, actor, { paymentMethod: input.paymentMethod });
  }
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

test("prices and confirms a wallet journey under the same sales policy", async () => {
  const setup = await setupStore();
  await enableWallet(setup.merchant, setup.storeId);
  const actor = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup, { paymentMethod: "manual_wallet" });
  expect(quote.paymentMethod).toBe("manual_wallet");
  expect(quote.paymentRecipientName).toBe("Nokmel Wallet");
  expect(quote.paymentRecipientPhone).toBe("01000000000");
  expect(quote.paymentExpiresAt).toBeInstanceOf(Date);

  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.order.paymentMethod).toBe("manual_wallet");
  expect(confirmed.order.paymentStatus).toBe("wallet_awaiting_proof");
  expect(confirmed.order.fulfillmentStatus).toBe("pending");
  expect(confirmed.order.paymentRecipientPhone).toBe("01000000000");

  const intents = await db
    .select()
    .from(notificationIntents)
    .where(eq(notificationIntents.orderId, confirmed.order.id));
  expect(intents.map((intent) => intent.kind)).toEqual(["wallet_instructions"]);
});

test("enforces the store default zone and invalidates a quote after the cart zone changes", async () => {
  const setup = await setupStore();
  const alternate = await createShippingZone(db, setup.merchant, {
    storeId: setup.storeId,
    nameAr: "الجيزة",
    nameEn: "Giza",
    feeMinor: 5_000,
    enabled: true,
    operationKey: randomUUID(),
  });
  await setDefaultZone(setup.storeId, setup.zone.id);
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  await updateCartField(db, actor, { field: "customerName", value: DETAILS.customerName });
  await updateCartField(db, actor, { field: "customerPhone", value: DETAILS.customerPhone });
  await updateCartField(db, actor, { field: "addressText", value: DETAILS.addressText });
  await setCartZone(db, actor, { zoneId: alternate.id });
  await expect(prepareCheckoutQuote(db, actor)).rejects.toMatchObject({
    code: "zone_unavailable",
  });

  await setCartZone(db, actor, { zoneId: setup.zone.id });
  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote.zoneId).toBe(setup.zone.id);
  expect(quote.shippingFeeMinor).toBe(setup.zone.feeMinor);

  await setCartZone(db, actor, { zoneId: alternate.id });
  await expect(
    confirmCheckout(db, actor, {
      checkoutKey: quote.checkoutKey,
      expectedVersion: quote.version,
    }),
  ).rejects.toMatchObject({ code: "checkout_stale" });
  expect(await counts()).toEqual({ orders: 0, lines: 0, reservations: 0, intents: 0 });
});

test("rejects pricing and confirmation when the selected zone is disabled", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup);
  await updateShippingZone(db, setup.merchant, {
    storeId: setup.storeId,
    zoneId: setup.zone.id,
    nameAr: setup.zone.nameAr,
    nameEn: setup.zone.nameEn,
    feeMinor: setup.zone.feeMinor,
    enabled: false,
    expectedRevision: setup.zone.revision,
    operationKey: randomUUID(),
  });

  await expect(prepareCheckoutQuote(db, actor)).rejects.toMatchObject({
    code: "zone_unavailable",
  });
  await expect(
    confirmCheckout(db, actor, {
      checkoutKey: quote.checkoutKey,
      expectedVersion: quote.version,
    }),
  ).rejects.toMatchObject({ code: "checkout_stale" });
  expect(await counts()).toEqual({ orders: 0, lines: 0, reservations: 0, intents: 0 });
});

test("stops offering and confirming a payment method disabled after quote", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup);
  const { settings } = await getStoreSettings(db, setup.merchant, setup.storeId);
  await updateCashOnDeliverySettings(db, setup.merchant, {
    storeId: setup.storeId,
    enabled: false,
    expectedRevision: settings.settingsRevision,
  });

  await expect(prepareCheckoutQuote(db, actor)).rejects.toMatchObject({
    code: "payment_method_unavailable",
  });
  await expect(
    confirmCheckout(db, actor, {
      checkoutKey: quote.checkoutKey,
      expectedVersion: quote.version,
    }),
  ).rejects.toMatchObject({ code: "payment_method_unavailable" });
  expect(await counts()).toEqual({ orders: 0, lines: 0, reservations: 0, intents: 0 });
});

test("keeps checkout policy, quotes and zones inside the buyer's store", async () => {
  const first = await setupStore();
  const second = await setupStore({
    admin: first.admin,
    email: "checkout-other@example.com",
  });
  const buyerId = randomUUID();
  const firstBuyer: BuyerActor = { buyerId, storeId: first.storeId };
  const secondBuyer: BuyerActor = { buyerId, storeId: second.storeId };
  const quote = await addDetailsAndPrepare(firstBuyer, first);

  await expect(
    confirmCheckout(db, secondBuyer, {
      checkoutKey: quote.checkoutKey,
      expectedVersion: quote.version,
    }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    setCartZone(db, secondBuyer, { zoneId: first.zone.id }),
  ).rejects.toMatchObject({ code: "zone_unavailable" });
  expect((await getBuyerCart(db, secondBuyer)).items).toEqual([]);
  expect((await counts()).orders).toBe(0);

  const confirmed = await confirmCheckout(db, firstBuyer, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.order.storeId).toBe(first.storeId);
  expect(confirmed.order.buyerId).toBe(buyerId);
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

test("concurrent confirmations of one quote create one order, reservation and receipt", async () => {
  const setup = await setupStore({ onHand: 5 });
  const actor = buyer(setup.storeId);
  const quote = await addDetailsAndPrepare(actor, setup);
  const input = { checkoutKey: quote.checkoutKey, expectedVersion: quote.version };
  const second = openDatabase(disposable.url);
  try {
    const results = await Promise.allSettled([
      confirmCheckout(db, actor, input),
      confirmCheckout(second.db, actor, input),
    ]);
    const confirmations = results.map((result) => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    expect(new Set(confirmations.map(({ order }) => order.id)).size).toBe(1);
    expect(confirmations.filter(({ replayed }) => replayed)).toHaveLength(1);
    expect(await counts()).toEqual({ orders: 1, lines: 1, reservations: 1, intents: 1 });
    const [reservation] = await db.select().from(inventoryReservations);
    expect(reservation).toMatchObject({ status: "active", quantity: 1 });
  } finally {
    await second.close();
  }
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

test("canonical name travels from cart to exact quote and immutable order without synthesized translations", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  const rename = (text: string) => db.execute(sql`update products
    set name = ${text}, name_locale = 'ar', name_ar = null, name_en = null
    where id = ${setup.product.id}`);
  await rename("شاي أصلي");
  const english = await getBuyerCatalog(db, setup.storeId, { locale: "en", query: "أصلي" });
  expect(english.items).toHaveLength(1);
  expect(english.items[0]).toMatchObject({ id: setup.product.id, name: "شاي أصلي", nameLocale: "ar" });
  expect((await getBuyerCatalog(db, setup.storeId, { locale: "ar", query: "Classic tea" })).items).toEqual([]);
  const quote = await addDetailsAndPrepare(actor, setup, { quantity: 2 });
  expect((await getBuyerCart(db, actor)).items[0]?.productName).toEqual({ name: "شاي أصلي", nameLocale: "ar" });
  expect(quote.lines[0]).toMatchObject({ name: "شاي أصلي", nameLocale: "ar", lineTotalMinor: 25_000 });
  expect(quote.lines[0]).not.toHaveProperty("nameAr");
  expect(quote.lines[0]).not.toHaveProperty("nameEn");
  await rename("اسم لاحق");
  const confirmation = { checkoutKey: quote.checkoutKey, expectedVersion: quote.version };
  const { order } = await confirmCheckout(db, actor, confirmation);
  expect(order.lines[0]).toMatchObject({ name: "شاي أصلي", nameLocale: "ar", nameAr: null, nameEn: null, lineTotalMinor: 25_000 });
  expect(order.totalMinor).toBe(27_500);
  expect((await confirmCheckout(db, actor, confirmation)).replayed).toBe(true);
  expect((await getBuyerOrder(db, actor, order.id))?.lines).toEqual(order.lines);
  expect(await getBuyerOrder(db, buyer(setup.storeId), order.id)).toBeNull();
});

test("racing adds create one line and a repeated add preserves an edited quantity", async () => {
  const setup = await setupStore({ onHand: 5 });
  const actor = buyer(setup.storeId);
  const input = { productId: setup.product.id };
  const second = openDatabase(disposable.url);
  try {
    const results = await Promise.allSettled([
      addProductToCart(db, actor, input),
      addProductToCart(second.db, actor, input),
    ]);
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
    }
    const first = await getBuyerCart(db, actor);
    expect(first.items.map((item) => item.quantity)).toEqual([1]);
    expect(first.cart?.revision).toBe(1);
    await setCartItemQuantity(db, actor, { skuId: setup.product.skuId, quantity: 3 });
    const edited = await getBuyerCart(db, actor);
    expect(edited.items.map((item) => item.quantity)).toEqual([3]);
    await addProductToCart(second.db, actor, input);
    expect(await getBuyerCart(db, actor)).toEqual(edited);
    await setCartItemQuantity(db, actor, { skuId: setup.product.skuId, quantity: 0 });
    expect((await getBuyerCart(db, actor)).items).toEqual([]);
    await addProductToCart(second.db, actor, input);
    expect((await getBuyerCart(db, actor)).items.map((item) => item.quantity)).toEqual([1]);
  } finally {
    await second.close();
  }
});
