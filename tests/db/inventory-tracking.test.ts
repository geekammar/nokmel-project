import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import {
  inventory,
  inventoryReservations,
  orders,
} from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import {
  addProductToCart,
  confirmCheckout,
  getBuyerCart,
  prepareCheckoutQuote,
  setCartItemQuantity,
  setCartPaymentMethod,
  setCartZone,
  updateCartField,
  type BuyerActor,
} from "../../src/modules/checkout";
import {
  createCategory,
  createProduct,
  getBuyerCatalog,
  getBuyerProduct,
  publishProduct,
} from "../../src/modules/catalog";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  getSalesProcessSettings,
  issueInvitation,
  updateSalesProcessSettings,
  updateStoreSettings,
  type SalesProcessSettingsView,
} from "../../src/modules/stores";
import {
  openManualPaymentAttemptTx,
  recordPaymentSenderPhoneTx,
  reviewManualPayment,
  submitManualPaymentEvidenceTx,
  updateManualWalletSettings,
  expireManualPayments,
} from "../../src/modules/payments";
import { executeOrderCommand } from "../../src/modules/orders";
import { loadOrderDetail } from "../../src/modules/orders/merchant-orders";
import { routeQuantityRequest } from "../../src/modules/channels/route-quantity";
import type { TelegramCallbackQuery } from "../../src/modules/channels/telegram-update";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";
const PICKUP_AR = "الاستلام من فرع وسط البلد يوميًا من ١٠ صباحًا حتى ٦ مساءً.";
const PICKUP_EN = "Pick up from the downtown branch daily from 10 am to 6 pm.";
const DETAILS = {
  customerName: "Buyer One",
  customerPhone: "+201000000001",
  addressText: "12 Nile Street, Cairo",
};

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("inventory_tracking");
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

async function setupStore(input: {
  onHand?: number;
  email?: string;
  admin?: Principal;
} = {}) {
  const admin = input.admin ?? await adminPrincipal();
  const store = await createDraftStore(db, admin, {
    name: "Inventory Store",
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(
    admin,
    store.store.id,
    input.email ?? "inventory-merchant@example.com",
  );
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: "متجر المخزون",
    nameEn: "Inventory Store",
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
    slug: "tea",
    nameAr: "شاي",
    nameEn: "Tea",
    enabled: true,
    operationKey: randomUUID(),
  });
  const created = await createProduct(db, merchant, {
    storeId: store.store.id,
    categoryId: category.id,
    slug: "inventory-tea",
    nameAr: "شاي مخزون",
    nameEn: "Inventory tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 12_500,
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

function buyer(storeId: string): BuyerActor {
  return { buyerId: randomUUID(), storeId };
}

async function enableWallet(merchant: Principal, storeId: string) {
  return updateManualWalletSettings(db, merchant, {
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

async function saveSalesProcess(
  merchant: Principal,
  storeId: string,
  overrides: {
    fulfillmentMethod?: "delivery" | "pickup";
    quantity?: boolean;
    inventoryTracking?: boolean;
    inventoryReviewConfirmed?: boolean;
    name?: "required" | "optional" | "hidden";
    phone?: "required" | "optional" | "hidden";
  } = {},
): Promise<{ settings: SalesProcessSettingsView; replayed: boolean }> {
  const current = await getSalesProcessSettings(db, merchant, storeId);
  return updateSalesProcessSettings(db, merchant, {
    storeId,
    fulfillmentMethod: overrides.fulfillmentMethod ?? current.fulfillmentMethod,
    pickupInstructionsAr: current.pickupInstructionsAr || PICKUP_AR,
    pickupInstructionsEn: current.pickupInstructionsEn || PICKUP_EN,
    pickupCustomerNameRequirement:
      overrides.name ?? current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement:
      overrides.phone ?? current.pickupCustomerPhoneRequirement,
    quantitySelectionEnabled: overrides.quantity ?? current.quantitySelectionEnabled,
    inventoryTrackingEnabled:
      overrides.inventoryTracking ?? current.inventoryTrackingEnabled,
    inventoryReviewConfirmed: overrides.inventoryReviewConfirmed,
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  });
}

async function disableTracking(merchant: Principal, storeId: string) {
  return saveSalesProcess(merchant, storeId, { inventoryTracking: false });
}

async function enableTracking(merchant: Principal, storeId: string) {
  return saveSalesProcess(merchant, storeId, {
    inventoryTracking: true,
    inventoryReviewConfirmed: true,
  });
}

async function addDeliveryDetails(
  actor: BuyerActor,
  setup: Awaited<ReturnType<typeof setupStore>>,
  quantity = 1,
) {
  await addProductToCart(db, actor, { productId: setup.product.id });
  if (quantity !== 1) {
    await setCartItemQuantity(db, actor, {
      skuId: setup.product.skuId,
      quantity,
    });
  }
  await updateCartField(db, actor, {
    field: "customerName",
    value: DETAILS.customerName,
  });
  await updateCartField(db, actor, {
    field: "customerPhone",
    value: DETAILS.customerPhone,
  });
  await updateCartField(db, actor, {
    field: "addressText",
    value: DETAILS.addressText,
  });
  await setCartZone(db, actor, { zoneId: setup.zone.id });
}

async function confirmDeliveryOrder(
  actor: BuyerActor,
  setup: Awaited<ReturnType<typeof setupStore>>,
  quantity = 1,
) {
  await addDeliveryDetails(actor, setup, quantity);
  const quote = await prepareCheckoutQuote(db, actor);
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  return { quote, order: confirmed.order, replayed: confirmed.replayed };
}

async function confirmPickupOrder(
  actor: BuyerActor,
  setup: Awaited<ReturnType<typeof setupStore>>,
) {
  await addProductToCart(db, actor, { productId: setup.product.id });
  await updateCartField(db, actor, {
    field: "customerName",
    value: DETAILS.customerName,
  });
  await updateCartField(db, actor, {
    field: "customerPhone",
    value: DETAILS.customerPhone,
  });
  await setCartPaymentMethod(db, actor, { paymentMethod: "manual_wallet" });
  const quote = await prepareCheckoutQuote(db, actor);
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  return { quote, order: confirmed.order, replayed: confirmed.replayed };
}

async function verifyPickupPayment(
  orderId: string,
  actor: BuyerActor,
  merchant: Principal,
) {
  await db.transaction(async (tx) => {
    await openManualPaymentAttemptTx(tx, actor, { orderId });
    await recordPaymentSenderPhoneTx(tx, actor, {
      orderId,
      senderPhone: "+201111111111",
    });
  });
  const submitted = await db.transaction(async (tx) => submitManualPaymentEvidenceTx(tx, actor, {
    orderId,
    submissionKey: randomUUID(),
    evidence: { kind: "reference", reference: "TRX-100" },
  }));
  return reviewManualPayment(db, merchant, {
    storeId: actor.storeId,
    orderId,
    evidenceId: submitted.evidence.id,
    decision: "verified",
    reason: "Payment verified against the transfer reference",
    source: "merchant_dashboard",
    expectedVersion: submitted.order.revision,
    operationKey: randomUUID(),
  });
}

async function runCommand(
  merchant: Principal,
  storeId: string,
  orderId: string,
  command:
    | { type: "accept" }
    | { type: "prepare" }
    | { type: "ship"; carrier?: string; trackingNumber?: string }
    | { type: "deliver" }
    | { type: "ready_for_pickup" }
    | { type: "collect" }
    | { type: "cancel"; reason: string }
    | { type: "return_stock"; note?: string },
) {
  const current = await loadOrderDetail(db, storeId, orderId);
  if (!current) throw new Error("Expected the order.");
  return executeOrderCommand(db, merchant, {
    storeId,
    orderId,
    source: "merchant_dashboard",
    operationKey: randomUUID(),
    expectedVersion: current.revision,
    command: command.type,
    ...(command.type === "cancel" ? { reason: command.reason } : {}),
    ...(command.type === "return_stock" ? { note: command.note } : {}),
    ...(command.type === "ship"
      ? {
          carrier: command.carrier ?? "Test carrier",
          trackingNumber: command.trackingNumber ?? "TRK-1",
        }
      : {}),
  });
}

async function onHand(skuId: string): Promise<number> {
  const [row] = await db
    .select({ onHand: inventory.onHand })
    .from(inventory)
    .where(eq(inventory.skuId, skuId));
  return row?.onHand ?? -1;
}

async function orderReservations(orderId: string) {
  return db
    .select()
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, orderId));
}

async function counts() {
  const [orderCount] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(orders);
  const [reservationCount] = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(inventoryReservations);
  return { orders: orderCount.value, reservations: reservationCount.value };
}

test("defaults to tracking and requires an explicit stock review to re-enable", async () => {
  const setup = await setupStore({ onHand: 2 });
  const before = await getSalesProcessSettings(db, setup.merchant, setup.storeId);
  expect(before).toMatchObject({
    inventoryTrackingEnabled: true,
    inventoryTrackingReviewedAt: null,
    inventoryReservations: { active: 0, units: 0 },
  });

  const disabled = await disableTracking(setup.merchant, setup.storeId);
  expect(disabled.settings.inventoryTrackingEnabled).toBe(false);
  expect(disabled.settings.inventoryTrackingReviewedAt).toBeNull();

  await expect(saveSalesProcess(setup.merchant, setup.storeId, {
    inventoryTracking: true,
  })).rejects.toMatchObject({
    code: "inventory_review_required",
    field: "inventoryTrackingEnabled",
  });
  expect(
    (await getSalesProcessSettings(db, setup.merchant, setup.storeId))
      .inventoryTrackingEnabled,
  ).toBe(false);

  const enabled = await enableTracking(setup.merchant, setup.storeId);
  expect(enabled.settings.inventoryTrackingEnabled).toBe(true);
  expect(enabled.settings.inventoryTrackingReviewedAt).toBeInstanceOf(Date);
});

test("replays a settings save with the same operation key without another revision", async () => {
  const setup = await setupStore();
  const current = await getSalesProcessSettings(db, setup.merchant, setup.storeId);
  const operationKey = randomUUID();
  const first = await updateSalesProcessSettings(db, setup.merchant, {
    storeId: setup.storeId,
    fulfillmentMethod: current.fulfillmentMethod,
    pickupInstructionsAr: current.pickupInstructionsAr,
    pickupInstructionsEn: current.pickupInstructionsEn,
    pickupCustomerNameRequirement: current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: current.pickupCustomerPhoneRequirement,
    quantitySelectionEnabled: current.quantitySelectionEnabled,
    inventoryTrackingEnabled: false,
    expectedRevision: current.settingsRevision,
    operationKey,
  });
  const replay = await updateSalesProcessSettings(db, setup.merchant, {
    storeId: setup.storeId,
    fulfillmentMethod: current.fulfillmentMethod,
    pickupInstructionsAr: current.pickupInstructionsAr,
    pickupInstructionsEn: current.pickupInstructionsEn,
    pickupCustomerNameRequirement: current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: current.pickupCustomerPhoneRequirement,
    quantitySelectionEnabled: current.quantitySelectionEnabled,
    inventoryTrackingEnabled: false,
    expectedRevision: current.settingsRevision + 1,
    operationKey,
  });
  expect(first.replayed).toBe(false);
  expect(replay.replayed).toBe(true);
  expect(replay.settings.settingsRevision).toBe(first.settings.settingsRevision);
});

test("accepts a legacy sales settings payload without changing stock tracking", async () => {
  const setup = await setupStore();
  const disabled = await disableTracking(setup.merchant, setup.storeId);
  const current = disabled.settings;
  const legacyPayload = {
    storeId: setup.storeId,
    fulfillmentMethod: current.fulfillmentMethod,
    pickupInstructionsAr: current.pickupInstructionsAr,
    pickupInstructionsEn: current.pickupInstructionsEn,
    pickupCustomerNameRequirement: current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: current.pickupCustomerPhoneRequirement,
    quantitySelectionEnabled: false,
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  };

  await expect(updateSalesProcessSettings(db, setup.merchant, {
    ...legacyPayload,
    inventoryTrackingEnabled: null,
  })).rejects.toMatchObject({ code: "invalid_input", field: "inventoryTrackingEnabled" });

  const saved = await updateSalesProcessSettings(db, setup.merchant, legacyPayload);
  expect(saved.settings).toMatchObject({
    quantitySelectionEnabled: false,
    inventoryTrackingEnabled: false,
    inventoryTrackingReviewedAt: current.inventoryTrackingReviewedAt,
    settingsRevision: current.settingsRevision + 1,
  });
});

test("sells zero-stock untracked delivery orders without reservations or stock movement", async () => {
  const setup = await setupStore({ onHand: 0 });
  await disableTracking(setup.merchant, setup.storeId);

  const catalog = await getBuyerCatalog(db, setup.storeId, { locale: "en", limit: 10 });
  expect(catalog.items.find((item) => item.id === setup.product.id)?.inStock).toBe(true);
  const product = await getBuyerProduct(db, setup.storeId, {
    locale: "en",
    productId: setup.product.id,
  });
  expect(product).toMatchObject({ inStock: true, availableQuantity: 99 });

  const shipped = buyer(setup.storeId);
  const { quote, order } = await confirmDeliveryOrder(shipped, setup);
  expect(quote.inventoryTracking).toBe(false);
  expect(order.inventoryTracking).toBe(false);
  expect(await orderReservations(order.id)).toHaveLength(0);
  expect(await onHand(setup.product.skuId)).toBe(0);

  await runCommand(setup.merchant, setup.storeId, order.id, { type: "accept" });
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "prepare" });
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "ship" });
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "deliver" });
  expect(await onHand(setup.product.skuId)).toBe(0);
  expect(await orderReservations(order.id)).toHaveLength(0);

  const returned = await confirmDeliveryOrder(buyer(setup.storeId), setup);
  await runCommand(setup.merchant, setup.storeId, returned.order.id, { type: "accept" });
  await runCommand(setup.merchant, setup.storeId, returned.order.id, { type: "prepare" });
  await runCommand(setup.merchant, setup.storeId, returned.order.id, { type: "ship" });
  await runCommand(setup.merchant, setup.storeId, returned.order.id, { type: "deliver" });
  const returnResult = await runCommand(
    setup.merchant,
    setup.storeId,
    returned.order.id,
    { type: "return_stock", note: "Physical return" },
  );
  expect(returnResult.order.fulfillmentStatus).toBe("returned");
  expect(returnResult.order.stockReturnedAt).toBeNull();
  expect(await onHand(setup.product.skuId)).toBe(0);

  const cancelled = await confirmDeliveryOrder(buyer(setup.storeId), setup);
  const cancelResult = await runCommand(
    setup.merchant,
    setup.storeId,
    cancelled.order.id,
    { type: "cancel", reason: "Buyer changed their mind" },
  );
  expect(cancelResult.order.fulfillmentStatus).toBe("cancelled");
  expect(await onHand(setup.product.skuId)).toBe(0);
  expect(await orderReservations(cancelled.order.id)).toHaveLength(0);
});

test("sells zero-stock untracked pickup orders without reservations or stock movement", async () => {
  const setup = await setupStore({ onHand: 0 });
  await enableWallet(setup.merchant, setup.storeId);
  await saveSalesProcess(setup.merchant, setup.storeId, {
    fulfillmentMethod: "pickup",
    inventoryTracking: false,
  });

  const actor = buyer(setup.storeId);
  const { quote, order } = await confirmPickupOrder(actor, setup);
  expect(quote.inventoryTracking).toBe(false);
  expect(order.inventoryTracking).toBe(false);
  expect(await orderReservations(order.id)).toHaveLength(0);

  await verifyPickupPayment(order.id, actor, setup.merchant);
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "accept" });
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "prepare" });
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "ready_for_pickup" });
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "collect" });
  expect(await onHand(setup.product.skuId)).toBe(0);
  expect(await orderReservations(order.id)).toHaveLength(0);

  const cancelled = await confirmPickupOrder(buyer(setup.storeId), setup);
  const cancelResult = await runCommand(
    setup.merchant,
    setup.storeId,
    cancelled.order.id,
    { type: "cancel", reason: "Buyer changed their mind" },
  );
  expect(cancelResult.order.fulfillmentStatus).toBe("cancelled");
  expect(await onHand(setup.product.skuId)).toBe(0);
});

test("keeps archived and sale-disabled products unbuyable while tracking is off", async () => {
  const setup = await setupStore({ onHand: 0 });
  await disableTracking(setup.merchant, setup.storeId);
  const actor = buyer(setup.storeId);

  await db.execute(sql`
    update products set sale_enabled = false where id = ${setup.product.id}
  `);
  await expect(addProductToCart(db, actor, { productId: setup.product.id }))
    .rejects.toMatchObject({ code: "cart_unavailable" });

  await db.execute(sql`
    update products set sale_enabled = true, status = 'archived'
    where id = ${setup.product.id}
  `);
  expect(await getBuyerProduct(db, setup.storeId, {
    locale: "en",
    productId: setup.product.id,
  })).toBeNull();
  await expect(addProductToCart(db, actor, { productId: setup.product.id }))
    .rejects.toMatchObject({ code: "cart_unavailable" });
});

test("enforces one unit per SKU across cart and the Telegram quantity widget while tracking is off", async () => {
  const setup = await setupStore({ onHand: 0 });
  await disableTracking(setup.merchant, setup.storeId);
  await saveSalesProcess(setup.merchant, setup.storeId, { quantity: false });
  const actor = buyer(setup.storeId);

  await addProductToCart(db, actor, { productId: setup.product.id });
  await addProductToCart(db, actor, { productId: setup.product.id });
  let cart = await getBuyerCart(db, actor);
  expect(cart.items[0]?.quantity).toBe(1);

  await expect(setCartItemQuantity(db, actor, {
    skuId: setup.product.skuId,
    quantity: 2,
  })).rejects.toMatchObject({ code: "quantity_limit_exceeded" });
  cart = await getBuyerCart(db, actor);
  expect(cart.items[0]?.quantity).toBe(1);

  const session = {
    buyerId: actor.buyerId,
    storeId: setup.storeId,
    connectionId: randomUUID(),
    view: "quantity",
    locale: "en",
    productId: setup.product.id,
    activeMessageKind: "widget",
    activeMessageId: 77,
    navigationRevision: 3,
  } as never;
  const query = {
    messageId: 77,
    data: `set:3:${setup.product.priceMinor}:2`,
  } as unknown as TelegramCallbackQuery;
  const result = await routeQuantityRequest(db, session, query, new Date(), true);
  expect(result.notice).toBe("quantity_stale");
  cart = await getBuyerCart(db, actor);
  expect(cart.items[0]?.quantity).toBe(1);
});

test("invalidates an open quote when tracking changes, keeps the cart and confirms a fresh untracked review", async () => {
  const setup = await setupStore({ onHand: 2 });
  const actor = buyer(setup.storeId);
  await addDeliveryDetails(actor, setup);
  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote.inventoryTracking).toBe(true);

  await disableTracking(setup.merchant, setup.storeId);
  await expect(confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  })).rejects.toMatchObject({ code: "checkout_stale" });
  const keptCart = await getBuyerCart(db, actor);
  expect(keptCart.items).toHaveLength(1);
  expect(await counts()).toEqual({ orders: 0, reservations: 0 });

  const fresh = await prepareCheckoutQuote(db, actor);
  expect(fresh.inventoryTracking).toBe(false);
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: fresh.checkoutKey,
    expectedVersion: fresh.version,
  });
  expect(confirmed.order.inventoryTracking).toBe(false);
  expect(await orderReservations(confirmed.order.id)).toHaveLength(0);
  expect(await onHand(setup.product.skuId)).toBe(2);
});

test("serializes a concurrent confirmation with a tracking setting change without partial stock", async () => {
  const setup = await setupStore({ onHand: 1 });
  const actor = buyer(setup.storeId);
  await addDeliveryDetails(actor, setup);
  const quote = await prepareCheckoutQuote(db, actor);
  const current = await getSalesProcessSettings(db, setup.merchant, setup.storeId);

  const [confirmation, setting] = await Promise.allSettled([
    confirmCheckout(db, actor, {
      checkoutKey: quote.checkoutKey,
      expectedVersion: quote.version,
    }),
    updateSalesProcessSettings(db, setup.merchant, {
      storeId: setup.storeId,
      fulfillmentMethod: current.fulfillmentMethod,
      pickupInstructionsAr: current.pickupInstructionsAr,
      pickupInstructionsEn: current.pickupInstructionsEn,
      pickupCustomerNameRequirement: current.pickupCustomerNameRequirement,
      pickupCustomerPhoneRequirement: current.pickupCustomerPhoneRequirement,
      quantitySelectionEnabled: current.quantitySelectionEnabled,
      inventoryTrackingEnabled: false,
      expectedRevision: current.settingsRevision,
      operationKey: randomUUID(),
    }),
  ]);

  expect(setting.status).toBe("fulfilled");
  const after = await getSalesProcessSettings(db, setup.merchant, setup.storeId);
  expect(after.inventoryTrackingEnabled).toBe(false);
  expect(await onHand(setup.product.skuId)).toBe(1);

  if (confirmation.status === "fulfilled") {
    expect(confirmation.value.order.inventoryTracking).toBe(true);
    const active = await orderReservations(confirmation.value.order.id);
    expect(active).toHaveLength(1);
    expect(active[0]?.status).toBe("active");
    expect(after.inventoryReservations).toMatchObject({ active: 1, units: 1 });
    await runCommand(setup.merchant, setup.storeId, confirmation.value.order.id, {
      type: "accept",
    });
    await runCommand(setup.merchant, setup.storeId, confirmation.value.order.id, {
      type: "prepare",
    });
    await runCommand(setup.merchant, setup.storeId, confirmation.value.order.id, {
      type: "ship",
    });
    expect(await onHand(setup.product.skuId)).toBe(0);
  } else {
    expect(confirmation.reason).toMatchObject({ code: "checkout_stale" });
    expect(await counts()).toEqual({ orders: 0, reservations: 0 });
    expect((await getBuyerCart(db, actor)).items).toHaveLength(1);
  }
});

test("processes tracked delivery orders created before tracking was disabled", async () => {
  const setup = await setupStore({ onHand: 1 });
  const shipped = await confirmDeliveryOrder(buyer(setup.storeId), setup);
  const reserved = await orderReservations(shipped.order.id);
  expect(reserved).toHaveLength(1);
  expect(reserved[0]?.status).toBe("active");

  await disableTracking(setup.merchant, setup.storeId);
  await runCommand(setup.merchant, setup.storeId, shipped.order.id, { type: "accept" });
  await runCommand(setup.merchant, setup.storeId, shipped.order.id, { type: "prepare" });
  await runCommand(setup.merchant, setup.storeId, shipped.order.id, { type: "ship" });
  expect((await orderReservations(shipped.order.id))[0]?.status).toBe("consumed");
  expect(await onHand(setup.product.skuId)).toBe(0);

  const returnResult = await runCommand(
    setup.merchant,
    setup.storeId,
    shipped.order.id,
    { type: "return_stock", note: "Physical return" },
  );
  expect(returnResult.order.fulfillmentStatus).toBe("returned");
  expect(returnResult.order.stockReturnedAt).toBeInstanceOf(Date);
  expect(await onHand(setup.product.skuId)).toBe(1);

  await enableTracking(setup.merchant, setup.storeId);
  expect(await onHand(setup.product.skuId)).toBe(1);
  const cancelled = await confirmDeliveryOrder(buyer(setup.storeId), setup);
  expect((await orderReservations(cancelled.order.id))[0]?.status).toBe("active");
  await disableTracking(setup.merchant, setup.storeId);
  await runCommand(setup.merchant, setup.storeId, cancelled.order.id, {
    type: "cancel",
    reason: "Buyer changed their mind",
  });
  expect((await orderReservations(cancelled.order.id))[0]?.status).toBe("released");
  expect(await onHand(setup.product.skuId)).toBe(1);
});

test("consumes a tracked pickup reservation created before tracking was disabled", async () => {
  const setup = await setupStore({ onHand: 2 });
  await enableWallet(setup.merchant, setup.storeId);
  await saveSalesProcess(setup.merchant, setup.storeId, { fulfillmentMethod: "pickup" });
  const actor = buyer(setup.storeId);
  const { order } = await confirmPickupOrder(actor, setup);
  expect((await orderReservations(order.id))[0]?.status).toBe("active");

  await disableTracking(setup.merchant, setup.storeId);
  await verifyPickupPayment(order.id, actor, setup.merchant);
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "accept" });
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "prepare" });
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "ready_for_pickup" });
  await runCommand(setup.merchant, setup.storeId, order.id, { type: "collect" });
  expect((await orderReservations(order.id))[0]?.status).toBe("consumed");
  expect(await onHand(setup.product.skuId)).toBe(1);
});

test("keeps untracked orders untracked after re-enabling and does not restock them", async () => {
  const setup = await setupStore({ onHand: 0 });
  await disableTracking(setup.merchant, setup.storeId);
  const created = await confirmDeliveryOrder(buyer(setup.storeId), setup);
  expect(created.order.inventoryTracking).toBe(false);

  await enableTracking(setup.merchant, setup.storeId);
  await runCommand(setup.merchant, setup.storeId, created.order.id, { type: "accept" });
  await runCommand(setup.merchant, setup.storeId, created.order.id, { type: "prepare" });
  await runCommand(setup.merchant, setup.storeId, created.order.id, { type: "ship" });
  await runCommand(setup.merchant, setup.storeId, created.order.id, { type: "deliver" });
  expect(await onHand(setup.product.skuId)).toBe(0);
  expect(await orderReservations(created.order.id)).toHaveLength(0);

  await runCommand(setup.merchant, setup.storeId, created.order.id, {
    type: "return_stock",
    note: "Physical return",
  });
  expect(await onHand(setup.product.skuId)).toBe(0);

  await expect(confirmDeliveryOrder(buyer(setup.storeId), setup))
    .rejects.toMatchObject({ code: "out_of_stock" });
});

test("keeps an existing reservation through re-enabling and shows it to the merchant", async () => {
  const setup = await setupStore({ onHand: 2 });
  const tracked = await confirmDeliveryOrder(buyer(setup.storeId), setup);
  expect((await orderReservations(tracked.order.id))[0]?.status).toBe("active");

  await disableTracking(setup.merchant, setup.storeId);
  const enabled = await enableTracking(setup.merchant, setup.storeId);
  expect(enabled.settings.inventoryReservations).toMatchObject({ active: 1, units: 1 });
  expect((await orderReservations(tracked.order.id))[0]?.status).toBe("active");

  await runCommand(setup.merchant, setup.storeId, tracked.order.id, { type: "accept" });
  await runCommand(setup.merchant, setup.storeId, tracked.order.id, { type: "prepare" });
  await runCommand(setup.merchant, setup.storeId, tracked.order.id, { type: "ship" });
  expect((await orderReservations(tracked.order.id))[0]?.status).toBe("consumed");
  expect(await onHand(setup.product.skuId)).toBe(1);
});

test("expires an untracked wallet order without looking for a reservation", async () => {
  const setup = await setupStore({ onHand: 0 });
  await enableWallet(setup.merchant, setup.storeId);
  await disableTracking(setup.merchant, setup.storeId);
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  await updateCartField(db, actor, {
    field: "customerName",
    value: DETAILS.customerName,
  });
  await updateCartField(db, actor, {
    field: "customerPhone",
    value: DETAILS.customerPhone,
  });
  await updateCartField(db, actor, {
    field: "addressText",
    value: DETAILS.addressText,
  });
  await setCartZone(db, actor, { zoneId: setup.zone.id });
  await setCartPaymentMethod(db, actor, { paymentMethod: "manual_wallet" });
  const quote = await prepareCheckoutQuote(db, actor);
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.order.inventoryTracking).toBe(false);

  const result = await expireManualPayments(db, {
    now: new Date(Date.now() + 25 * 60 * 60 * 1_000),
  });
  expect(result.expired).toBe(1);
  const [expired] = await db
    .select()
    .from(orders)
    .where(eq(orders.id, confirmed.order.id));
  expect(expired).toMatchObject({
    fulfillmentStatus: "cancelled",
    paymentStatus: "wallet_expired",
  });
  expect(await orderReservations(confirmed.order.id)).toHaveLength(0);
  expect(await onHand(setup.product.skuId)).toBe(0);
});

test("replays a resent confirmation without an extra order, reservation or deduction", async () => {
  const setup = await setupStore({ onHand: 2 });
  const actor = buyer(setup.storeId);
  await addDeliveryDetails(actor, setup);
  const quote = await prepareCheckoutQuote(db, actor);
  const first = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  const resent = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(resent.replayed).toBe(true);
  expect(resent.order.id).toBe(first.order.id);
  expect(await counts()).toEqual({ orders: 1, reservations: 1 });
  expect(await onHand(setup.product.skuId)).toBe(2);
});

test("keeps tracking decisions isolated between stores", async () => {
  const tracked = await setupStore({ onHand: 0, email: "tracked@example.com" });
  const untracked = await setupStore({
    onHand: 0,
    email: "untracked@example.com",
    admin: tracked.admin,
  });
  await disableTracking(untracked.merchant, untracked.storeId);

  const trackedCatalog = await getBuyerCatalog(db, tracked.storeId, {
    locale: "en",
    limit: 10,
  });
  const untrackedCatalog = await getBuyerCatalog(db, untracked.storeId, {
    locale: "en",
    limit: 10,
  });
  expect(trackedCatalog.items.find((item) => item.id === tracked.product.id)?.inStock)
    .toBe(false);
  expect(untrackedCatalog.items.find((item) => item.id === untracked.product.id)?.inStock)
    .toBe(true);

  await expect(confirmDeliveryOrder(buyer(tracked.storeId), tracked))
    .rejects.toMatchObject({ code: "out_of_stock" });
  const confirmed = await confirmDeliveryOrder(buyer(untracked.storeId), untracked);
  expect(confirmed.order.storeId).toBe(untracked.storeId);
  expect(await onHand(untracked.product.skuId)).toBe(0);
});
