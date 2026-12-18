import { randomUUID } from "node:crypto";
import { changeStoreControl } from "../../src/modules/founder-store-control";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import {
  inventory,
  inventoryReservations,
  orderEvents,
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
} from "../../src/modules/catalog";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  issueInvitation,
  updateStoreSettings,
} from "../../src/modules/stores";
import { switchPricingMode } from "./shipping-settings";
import {
  addProductToCart,
  confirmCheckout,
  prepareCheckoutQuote,
  setCartItemQuantity,
  setCartZone,
  updateCartField,
  type BuyerActor,
} from "../../src/modules/checkout";
import {
  executeOrderCommand,
  getMerchantOrder,
  listMerchantOrders,
  listOrdersNeedingAttention,
  nextOrderAction,
} from "../../src/modules/orders";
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
  disposable = await createDisposableDatabase("orders");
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

type StoreSetup = Awaited<ReturnType<typeof createStoreSetup>>;

async function createStoreSetup(
  admin: Principal,
  suffix: string,
  input: { priceMinor?: number; onHand?: number; feeMinor?: number } = {},
) {
  const store = await createDraftStore(db, admin, {
    name: `Orders Store ${suffix}`,
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(
    admin,
    store.store.id,
    `orders-${suffix}@example.com`,
  );
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: `متجر الطلبات ${suffix}`,
    nameEn: `Orders Store ${suffix}`,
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
    slug: `tea-${suffix}`,
    nameAr: "شاي",
    nameEn: "Tea",
    enabled: true,
    operationKey: randomUUID(),
  });
  const created = await createProduct(db, merchant, {
    storeId: store.store.id,
    categoryId: category.id,
    slug: `classic-tea-${suffix}`,
    nameAr: "شاي كلاسيك",
    nameEn: "Classic tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: input.priceMinor ?? 12_500,
    onHand: input.onHand ?? 5,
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

async function setupStore(input: { priceMinor?: number; onHand?: number; feeMinor?: number } = {}) {
  const admin = await adminPrincipal();
  return createStoreSetup(admin, "a", input);
}

async function placeOrder(
  setup: StoreSetup,
  input: { quantity?: number; details?: Partial<typeof DETAILS> } = {},
) {
  const actor: BuyerActor = { buyerId: randomUUID(), storeId: setup.storeId };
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
  const quote = await prepareCheckoutQuote(db, actor);
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  return { actor, quote, order: confirmed.order };
}

function command(
  setup: StoreSetup,
  orderId: string,
  expectedVersion: number,
  name: string,
  extra: Record<string, unknown> = {},
) {
  return executeOrderCommand(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    source: "merchant_dashboard",
    operationKey: randomUUID(),
    expectedVersion,
    command: name,
    ...extra,
  });
}

async function stockOnHand(skuId: string): Promise<number> {
  const [row] = await db
    .select({ onHand: inventory.onHand })
    .from(inventory)
    .where(eq(inventory.skuId, skuId));
  return row.onHand;
}

async function reservationRows(orderId: string) {
  return db
    .select()
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, orderId));
}

test("runs existing COD through shipment, delivery and collection while intake is paused", async () => {
  const setup = await setupStore({ onHand: 5 });
  const placed = await placeOrder(setup, { quantity: 2 });
  await changeStoreControl(db, setup.admin, {
    storeId: setup.storeId, command: "pause", expectedRevision: 0, operationKey: randomUUID(),
  });
  const orderId = placed.order.id;
  const originalSubtotal = placed.order.subtotalMinor;
  const originalShipping = placed.order.shippingFeeMinor;
  const originalTotal = placed.order.totalMinor;

  const list = await listMerchantOrders(db, setup.merchant, setup.storeId);
  expect(list.items).toHaveLength(1);
  expect(list.items[0]).toMatchObject({
    id: orderId,
    fulfillmentStatus: "pending",
    needsAttention: true,
  });
  expect(list.items[0]?.nextAction.action).toBe("accept");
  expect(await listOrdersNeedingAttention(db, setup.merchant, setup.storeId)).toHaveLength(1);

  const acceptKey = randomUUID();
  const accepted = await executeOrderCommand(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    source: "merchant_tool",
    operationKey: acceptKey,
    expectedVersion: 0,
    command: "accept",
  });
  expect(accepted.replayed).toBe(false);
  expect(accepted.order.fulfillmentStatus).toBe("accepted");
  expect(accepted.order.revision).toBe(1);
  expect(accepted.order.access.role).toBe("owner");

  const acceptedReplay = await executeOrderCommand(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    source: "merchant_tool",
    operationKey: acceptKey,
    expectedVersion: 0,
    command: "accept",
  });
  expect(acceptedReplay.replayed).toBe(true);
  expect(acceptedReplay.order.revision).toBe(1);

  const prepared = await command(setup, orderId, 1, "prepare");
  expect(prepared.order.fulfillmentStatus).toBe("preparing");

  const corrected = await command(setup, orderId, 2, "correct_address", {
    addressText: "14 Nile Street, Cairo",
  });
  expect(corrected.order.addressText).toBe("14 Nile Street, Cairo");
  expect(corrected.order.subtotalMinor).toBe(originalSubtotal);
  expect(corrected.order.shippingFeeMinor).toBe(originalShipping);
  expect(corrected.order.totalMinor).toBe(originalTotal);
  const addressEvent = corrected.order.events.find(
    (event) => event.command === "correct_address",
  );
  expect(addressEvent?.addressBefore).toBe(DETAILS.addressText);
  expect(addressEvent?.addressAfter).toBe("14 Nile Street, Cairo");

  const shipped = await command(setup, orderId, 3, "ship", {
    carrier: "Aramex",
    trackingNumber: "TRACK-1001",
  });
  expect(shipped.order.fulfillmentStatus).toBe("shipped");
  expect(shipped.order.carrier).toBe("Aramex");
  expect(shipped.order.trackingNumber).toBe("TRACK-1001");
  expect(shipped.order.totalMinor).toBe(originalTotal);
  expect(await stockOnHand(setup.product.skuId)).toBe(3);
  expect((await reservationRows(orderId)).map((row) => row.status)).toEqual(["consumed"]);

  const delivered = await command(setup, orderId, 4, "deliver");
  expect(delivered.order.fulfillmentStatus).toBe("delivered");
  expect(delivered.order.paymentStatus).toBe("cod_pending");
  expect(delivered.order.nextAction).toMatchObject({
    action: "collect",
    reason: "cod_pending",
    needsAttention: true,
  });

  const followedUp = await command(setup, orderId, 5, "cod_follow_up", {
    note: "Buyer will pay the courier on the next attempt.",
  });
  expect(followedUp.order.fulfillmentStatus).toBe("delivered");
  expect(followedUp.order.codFollowUpNote).toContain("Buyer will pay");

  const collectKey = randomUUID();
  const collected = await executeOrderCommand(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    source: "merchant_dashboard",
    operationKey: collectKey,
    expectedVersion: 6,
    command: "collect",
  });
  expect(collected.order.fulfillmentStatus).toBe("collected");
  expect(collected.order.paymentStatus).toBe("cod_collected");
  expect(collected.order.nextAction.reason).toBe("completed");
  expect(collected.order.subtotalMinor).toBe(originalSubtotal);
  expect(collected.order.shippingFeeMinor).toBe(originalShipping);
  expect(collected.order.totalMinor).toBe(originalTotal);
  expect(collected.order.lines).toHaveLength(1);
  expect(collected.order.lines[0]?.quantity).toBe(2);
  expect(collected.order.lines[0]?.lineTotalMinor).toBe(originalSubtotal);

  const collectReplay = await executeOrderCommand(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    source: "merchant_dashboard",
    operationKey: collectKey,
    expectedVersion: 6,
    command: "collect",
  });
  expect(collectReplay.replayed).toBe(true);
  expect(collectReplay.order.revision).toBe(7);

  expect(await listOrdersNeedingAttention(db, setup.merchant, setup.storeId)).toEqual([]);
  const [eventCount] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(orderEvents)
    .where(eq(orderEvents.orderId, orderId));
  expect(eventCount.value).toBe(7);
  const events = collected.order.events;
  expect(events[0]).toMatchObject({
    command: "accept",
    source: "merchant_tool",
    actorUserId: setup.merchant.userId,
    orderRevision: 1,
    result: {
      command: "accept",
      fulfillmentStatus: "accepted",
      paymentStatus: "cod_pending",
      orderRevision: 1,
    },
  });
  expect(events.at(-1)).toMatchObject({
    command: "collect",
    fromFulfillmentStatus: "delivered",
    toFulfillmentStatus: "collected",
    fromPaymentStatus: "cod_pending",
    toPaymentStatus: "cod_collected",
  });
});

test("pre-shipment cancel releases once without restocking and rejects later commands", async () => {
  const setup = await setupStore({ onHand: 5 });
  const placed = await placeOrder(setup, { quantity: 2 });
  await changeStoreControl(db, setup.admin, {
    storeId: setup.storeId, command: "pause", expectedRevision: 0, operationKey: randomUUID(),
  });
  const orderId = placed.order.id;
  const accepted = await command(setup, orderId, 0, "accept");
  expect(accepted.order.fulfillmentStatus).toBe("accepted");

  const cancelKey = randomUUID();
  const cancelled = await executeOrderCommand(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    source: "merchant_dashboard",
    operationKey: cancelKey,
    expectedVersion: 1,
    command: "cancel",
    reason: "Buyer asked to cancel before shipping.",
  });
  expect(cancelled.order.fulfillmentStatus).toBe("cancelled");
  expect(cancelled.order.paymentStatus).toBe("cod_cancelled");
  expect(cancelled.order.cancellationReason).toContain("Buyer asked");
  expect(cancelled.order.nextAction.reason).toBe("cancelled");
  expect(await stockOnHand(setup.product.skuId)).toBe(5);
  expect((await reservationRows(orderId)).map((row) => row.status)).toEqual(["released"]);

  const replay = await executeOrderCommand(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    source: "merchant_dashboard",
    operationKey: cancelKey,
    expectedVersion: 1,
    command: "cancel",
    reason: "Buyer asked to cancel before shipping.",
  });
  expect(replay.replayed).toBe(true);
  expect(replay.order.revision).toBe(2);
  expect(await stockOnHand(setup.product.skuId)).toBe(5);

  await expect(command(setup, orderId, 2, "cancel", { reason: "Second cancel" })).rejects.toMatchObject({
    code: "order_state_invalid",
  });
  await expect(command(setup, orderId, 2, "ship")).rejects.toMatchObject({
    code: "order_state_invalid",
  });
  const [eventCount] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(orderEvents)
    .where(eq(orderEvents.orderId, orderId));
  expect(eventCount.value).toBe(2);
});

test("allows exactly one winner in a ship and cancel race", async () => {
  const setup = await setupStore({ onHand: 5 });
  const placed = await placeOrder(setup);
  const orderId = placed.order.id;
  await command(setup, orderId, 0, "accept");
  await command(setup, orderId, 1, "prepare");

  const results = await Promise.allSettled([
    command(setup, orderId, 2, "ship", { carrier: "Aramex" }),
    command(setup, orderId, 2, "cancel", { reason: "Buyer changed their mind." }),
  ]);
  const fulfilled = results.filter((result) => result.status === "fulfilled");
  const rejected = results.filter((result) => result.status === "rejected");
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  if (rejected[0]?.status === "rejected") {
    expect(rejected[0].reason).toMatchObject({ code: "stale_revision" });
  }

  const [stored] = await db.select().from(orders).where(eq(orders.id, orderId));
  const [reservation] = await reservationRows(orderId);
  if (stored.fulfillmentStatus === "shipped") {
    expect(stored.paymentStatus).toBe("cod_pending");
    expect(await stockOnHand(setup.product.skuId)).toBe(4);
    expect(reservation?.status).toBe("consumed");
  } else {
    expect(stored.fulfillmentStatus).toBe("cancelled");
    expect(stored.paymentStatus).toBe("cod_cancelled");
    expect(await stockOnHand(setup.product.skuId)).toBe(5);
    expect(reservation?.status).toBe("released");
  }
  const [eventCount] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(orderEvents)
    .where(eq(orderEvents.orderId, orderId));
  expect(eventCount.value).toBe(3);
});


test("rolls stock and reservation changes back when the shipment audit write fails", async () => {
  const setup = await setupStore({ onHand: 5 });
  const placed = await placeOrder(setup, { quantity: 2 });
  const orderId = placed.order.id;
  await command(setup, orderId, 0, "accept");
  await command(setup, orderId, 1, "prepare");

  await db.execute(sql`create table p05_fail_event (id int primary key, remaining int not null)`);
  await db.execute(sql`insert into p05_fail_event values (1, 1)`);
  await db.execute(sql`
    create function p05_fail_event_insert() returns trigger language plpgsql as $$
    begin
      if (select remaining from p05_fail_event where id = 1) > 0 then
        update p05_fail_event set remaining = remaining - 1 where id = 1;
        raise exception 'forced p05 event failure';
      end if;
      return new;
    end $$;
  `);
  await db.execute(sql`
    create trigger p05_fail_event_insert before insert on order_events
    for each row execute function p05_fail_event_insert();
  `);
  const operationKey = randomUUID();
  try {
    await expect(
      executeOrderCommand(db, setup.merchant, {
        storeId: setup.storeId,
        orderId,
        source: "merchant_dashboard",
        operationKey,
        expectedVersion: 2,
        command: "ship",
        carrier: "Aramex",
      }),
    ).rejects.toBeTruthy();
  } finally {
    await db.execute(sql`drop trigger p05_fail_event_insert on order_events`);
    await db.execute(sql`drop function p05_fail_event_insert()`);
    await db.execute(sql`drop table p05_fail_event`);
  }

  expect(await stockOnHand(setup.product.skuId)).toBe(5);
  expect((await reservationRows(orderId)).map((row) => row.status)).toEqual(["active"]);
  const [stored] = await db.select().from(orders).where(eq(orders.id, orderId));
  expect(stored.fulfillmentStatus).toBe("preparing");
  expect(stored.revision).toBe(2);

  const retried = await executeOrderCommand(db, setup.merchant, {
    storeId: setup.storeId,
    orderId,
    source: "merchant_dashboard",
    operationKey,
    expectedVersion: 2,
    command: "ship",
    carrier: "Aramex",
  });
  expect(retried.replayed).toBe(false);
  expect(retried.order.fulfillmentStatus).toBe("shipped");
  expect(await stockOnHand(setup.product.skuId)).toBe(3);
  expect((await reservationRows(orderId)).map((row) => row.status)).toEqual(["consumed"]);
});

test("consumes stock once under a replayed double shipment", async () => {
  const setup = await setupStore({ onHand: 5 });
  const placed = await placeOrder(setup, { quantity: 2 });
  const orderId = placed.order.id;
  await command(setup, orderId, 0, "accept");
  await command(setup, orderId, 1, "prepare");

  const operationKey = randomUUID();
  const runShip = () =>
    executeOrderCommand(db, setup.merchant, {
      storeId: setup.storeId,
      orderId,
      source: "merchant_tool",
      operationKey,
      expectedVersion: 2,
      command: "ship",
      carrier: "Aramex",
      trackingNumber: "TRACK-1",
    });
  const results = await Promise.all([runShip(), runShip(), runShip()]);
  expect(results[0]?.order.revision).toBe(3);
  expect(results.filter((result) => !result.replayed)).toHaveLength(1);
  expect(results.filter((result) => result.replayed)).toHaveLength(2);
  expect(await stockOnHand(setup.product.skuId)).toBe(3);
  expect((await reservationRows(orderId)).map((row) => row.status)).toEqual(["consumed"]);
  const [eventCount] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(orderEvents)
    .where(eq(orderEvents.orderId, orderId));
  expect(eventCount.value).toBe(3);
});

test("rejects stale versions, wrong merchants and cross-store order URLs", async () => {
  const setup = await setupStore({ onHand: 5 });
  const placed = await placeOrder(setup);
  const orderId = placed.order.id;

  await expect(command(setup, orderId, 99, "accept")).rejects.toMatchObject({
    code: "stale_revision",
  });

  const outsider = principalFor({
    id: randomUUID(),
    email: "outsider@example.com",
    isPlatformAdmin: false,
  });
  await expect(
    executeOrderCommand(db, outsider, {
      storeId: setup.storeId,
      orderId,
      source: "merchant_dashboard",
      operationKey: randomUUID(),
      expectedVersion: 0,
      command: "accept",
    }),
  ).rejects.toMatchObject({ code: "forbidden" });

  const second = await createStoreSetup(setup.admin, "b", { onHand: 5 });
  const otherOrder = await placeOrder(second);
  await expect(
    getMerchantOrder(db, setup.merchant, setup.storeId, otherOrder.order.id),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    executeOrderCommand(db, setup.merchant, {
      storeId: setup.storeId,
      orderId: otherOrder.order.id,
      source: "merchant_dashboard",
      operationKey: randomUUID(),
      expectedVersion: 0,
      command: "accept",
    }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    executeOrderCommand(db, setup.merchant, {
      storeId: second.storeId,
      orderId: otherOrder.order.id,
      source: "merchant_dashboard",
      operationKey: randomUUID(),
      expectedVersion: 0,
      command: "accept",
    }),
  ).rejects.toMatchObject({ code: "forbidden" });

  const secondList = await listMerchantOrders(db, second.merchant, second.storeId);
  expect(secondList.items.map((order) => order.id)).toEqual([otherOrder.order.id]);
  const firstList = await listMerchantOrders(db, setup.merchant, setup.storeId);
  expect(firstList.items.map((order) => order.id)).toEqual([orderId]);

  await db.execute(sql`update stores set status = 'suspended' where id = ${setup.storeId}`);
  const readOnly = await getMerchantOrder(db, setup.merchant, setup.storeId, orderId);
  expect(readOnly.canOperate).toBe(false);
  expect(readOnly.fulfillmentStatus).toBe("pending");
  await expect(command(setup, orderId, 0, "accept")).rejects.toMatchObject({
    code: "store_suspended",
  });
  await db.execute(sql`update stores set status = 'active' where id = ${setup.storeId}`);

  const draft = await createDraftStore(db, setup.admin, {
    name: "Draft Orders Store",
    operationKey: randomUUID(),
  });
  const draftMerchant = await merchantFor(
    setup.admin,
    draft.store.id,
    "draft-orders@example.com",
  );
  await expect(command(setup, orderId, 0, "accept")).resolves.toBeTruthy();
  await expect(
    executeOrderCommand(db, draftMerchant, {
      storeId: draft.store.id,
      orderId,
      source: "merchant_dashboard",
      operationKey: randomUUID(),
      expectedVersion: 0,
      command: "accept",
    }),
  ).rejects.toMatchObject({ code: "store_inactive" });
});

test("requires reasons before shipping and keeps physical return restock separate", async () => {
  const setup = await setupStore({ onHand: 5 });
  const placed = await placeOrder(setup, { quantity: 2 });
  await changeStoreControl(db, setup.admin, {
    storeId: setup.storeId, command: "pause", expectedRevision: 0, operationKey: randomUUID(),
  });
  const orderId = placed.order.id;

  await expect(command(setup, orderId, 0, "cancel")).rejects.toMatchObject({
    code: "invalid_input",
    field: "reason",
  });
  await expect(
    command(setup, orderId, 0, "correct_address", { addressText: "bad" }),
  ).rejects.toMatchObject({ code: "invalid_input", field: "addressText" });

  await command(setup, orderId, 0, "accept");
  await command(setup, orderId, 1, "correct_address", {
    addressText: "14 Nile Street, Cairo",
  });
  await command(setup, orderId, 2, "prepare");
  const shipped = await command(setup, orderId, 3, "ship");
  expect(shipped.order.carrier).toBeNull();
  expect(shipped.order.trackingNumber).toBeNull();
  expect(await stockOnHand(setup.product.skuId)).toBe(3);
  await expect(
    command(setup, orderId, 4, "correct_address", { addressText: "15 Nile Street, Cairo" }),
  ).rejects.toMatchObject({ code: "order_state_invalid" });
  await expect(
    command(setup, orderId, 4, "cancel", { reason: "Too late to cancel" }),
  ).rejects.toMatchObject({ code: "order_state_invalid" });

  const failed = await command(setup, orderId, 4, "fail_delivery", {
    reason: "Buyer was not reachable at the address.",
  });
  expect(failed.order.fulfillmentStatus).toBe("delivery_failed");
  expect(failed.order.nextAction.action).toBe("retry_delivery");
  expect(await stockOnHand(setup.product.skuId)).toBe(3);

  const retried = await command(setup, orderId, 5, "ship", {
    carrier: "Aramex",
    trackingNumber: "TRACK-2",
  });
  expect(retried.order.fulfillmentStatus).toBe("shipped");
  expect(retried.order.carrier).toBe("Aramex");
  expect(await stockOnHand(setup.product.skuId)).toBe(3);

  const returned = await command(setup, orderId, 6, "return_stock", {
    note: "Courier returned the parcel physically.",
  });
  expect(returned.order.fulfillmentStatus).toBe("returned");
  expect(returned.order.paymentStatus).toBe("cod_cancelled");
  expect(returned.order.stockReturnedAt).toBeTruthy();
  expect(await stockOnHand(setup.product.skuId)).toBe(5);
  await expect(
    command(setup, orderId, 7, "return_stock", { note: "Second return" }),
  ).rejects.toMatchObject({ code: "order_state_invalid" });
  await expect(command(setup, orderId, 7, "collect")).rejects.toMatchObject({
    code: "order_state_invalid",
  });
});

test("bounds merchant order pages and derives needs attention from canonical states", async () => {
  const setup = await setupStore({ onHand: 20 });
  const first = await placeOrder(setup);
  const second = await placeOrder(setup);
  const third = await placeOrder(setup);

  await command(setup, first.order.id, 0, "accept");
  await command(setup, second.order.id, 0, "accept");
  await command(setup, second.order.id, 1, "prepare");
  await command(setup, second.order.id, 2, "ship");
  await command(setup, second.order.id, 3, "deliver");
  await command(setup, third.order.id, 0, "cancel", {
    reason: "Cancelled before any shipment.",
  });

  const attention = await listOrdersNeedingAttention(db, setup.merchant, setup.storeId, {
    limit: 5,
  });
  expect(attention.map((order) => order.id)).toEqual([second.order.id]);
  expect(attention.map((order) => order.nextAction.reason)).toEqual(["cod_pending"]);

  const pageOne = await listMerchantOrders(db, setup.merchant, setup.storeId, { limit: 2 });
  expect(pageOne.items).toHaveLength(2);
  expect(pageOne.nextCursor).toBeTruthy();
  const pageTwo = await listMerchantOrders(db, setup.merchant, setup.storeId, {
    limit: 2,
    cursor: pageOne.nextCursor,
  });
  expect(pageTwo.items).toHaveLength(1);
  expect(pageTwo.nextCursor).toBeNull();
  const ids = [...pageOne.items, ...pageTwo.items].map((order) => order.id);
  expect(new Set(ids).size).toBe(3);
  expect(ids.sort()).toEqual([first.order.id, second.order.id, third.order.id].sort());
  expect(nextOrderAction("collected")).toMatchObject({
    action: null,
    reason: "completed",
    needsAttention: false,
  });
  expect(nextOrderAction("delivery_failed")).toMatchObject({
    action: "retry_delivery",
    reason: "delivery_failed",
    needsAttention: true,
  });
});
