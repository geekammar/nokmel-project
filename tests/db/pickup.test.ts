import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import {
  inventory,
  inventoryReservations,
  notificationEvents,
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
  getStoreSettings,
  getSalesProcessSettings,
  issueInvitation,
  updateSalesProcessSettings,
  updateStoreSettings,
} from "../../src/modules/stores";
import {
  addProductToCart,
  confirmCheckout,
  getBuyerCart,
  getBuyerOrder,
  prepareCheckoutQuote,
  setCartItemQuantity,
  setCartPaymentMethod,
  setCartZone,
  skipCartField,
  updateCartField,
  type BuyerActor,
} from "../../src/modules/checkout";
import {
  openManualPaymentAttemptTx,
  recordPaymentSenderPhoneTx,
  reviewManualPayment,
  submitManualPaymentEvidenceTx,
  updateManualWalletSettings,
} from "../../src/modules/payments";
import { executeOrderCommand, listOrdersNeedingAttention } from "../../src/modules/orders";
import { loadOrderDetail } from "../../src/modules/orders/merchant-orders";
import { renderReceipt } from "../../src/modules/channels/render-telegram";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";
const PICKUP_AR = "الاستلام من فرع وسط البلد يوميًا من ١٠ صباحًا حتى ٦ مساءً.";
const PICKUP_EN = "Pick up from the downtown branch daily from 10 am to 6 pm.";

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("pickup");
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
    name: "Pickup Store",
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(
    admin,
    store.store.id,
    input.email ?? "pickup-merchant@example.com",
  );
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: "متجر الاستلام",
    nameEn: "Pickup Store",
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
    slug: "pickup-tea",
    nameAr: "شاي استلام",
    nameEn: "Pickup tea",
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
  const result = await updateManualWalletSettings(db, merchant, {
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
  return result;
}

async function savePickup(
  merchant: Principal,
  storeId: string,
  overrides: {
    name?: "required" | "optional" | "hidden";
    phone?: "required" | "optional" | "hidden";
    quantity?: boolean;
    instructionsAr?: string;
    instructionsEn?: string;
  } = {},
) {
  const current = await getSalesProcessSettings(db, merchant, storeId);
  return updateSalesProcessSettings(db, merchant, {
    storeId,
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: overrides.instructionsAr ?? PICKUP_AR,
    pickupInstructionsEn: overrides.instructionsEn ?? PICKUP_EN,
    pickupCustomerNameRequirement: overrides.name ?? "required",
    pickupCustomerPhoneRequirement: overrides.phone ?? "required",
    quantitySelectionEnabled: overrides.quantity ?? true,
    inventoryTrackingEnabled: true,
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  });
}

async function confirmPickupOrder(
  actor: BuyerActor,
  setup: Awaited<ReturnType<typeof setupStore>>,
  overrides: { name?: string | null; phone?: string | null; quantity?: number } = {},
) {
  await addProductToCart(db, actor, { productId: setup.product.id });
  if ((overrides.quantity ?? 1) !== 1) {
    await setCartItemQuantity(db, actor, {
      skuId: setup.product.skuId,
      quantity: overrides.quantity ?? 1,
    });
  }
  if (overrides.name !== null) {
    await updateCartField(db, actor, {
      field: "customerName",
      value: overrides.name ?? "Buyer One",
    });
  }
  if (overrides.phone !== null) {
    await updateCartField(db, actor, {
      field: "customerPhone",
      value: overrides.phone ?? "+201000000001",
    });
  }
  const quote = await prepareCheckoutQuote(db, actor);
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  return { quote, order: confirmed.order };
}

async function verifyPickupPayment(
  orderId: string,
  actor: BuyerActor,
  merchant: Principal,
) {
  const opened = await db.transaction(async (tx) => {
    await openManualPaymentAttemptTx(tx, actor, { orderId });
    return recordPaymentSenderPhoneTx(tx, actor, {
      orderId,
      senderPhone: "+201111111111",
    });
  });
  expect(opened.attempt.senderPhone).toBe("+201111111111");
  const submitted = await db.transaction(async (tx) => submitManualPaymentEvidenceTx(tx, actor, {
    orderId,
    submissionKey: randomUUID(),
    evidence: { kind: "reference", reference: "TRX-100" },
  }));
  const reviewed = await reviewManualPayment(db, merchant, {
    storeId: actor.storeId,
    orderId,
    evidenceId: submitted.evidence.id,
    decision: "verified",
    reason: "Payment verified against the transfer reference",
    source: "merchant_dashboard",
    expectedVersion: submitted.order.revision,
    operationKey: randomUUID(),
  });
  return { submitted, reviewed };
}

async function runPickupCommand(
  merchant: Principal,
  storeId: string,
  orderId: string,
  command:
    | { type: "accept" }
    | { type: "prepare" }
    | { type: "ready_for_pickup" }
    | { type: "collect" }
    | { type: "cancel"; reason: string },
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
  });
}

test("rejects pickup without a ready wallet and keeps delivery as the default", async () => {
  const setup = await setupStore();
  const before = await getSalesProcessSettings(db, setup.merchant, setup.storeId);
  expect(before).toMatchObject({
    fulfillmentMethod: "delivery",
    quantitySelectionEnabled: true,
    pickupPaymentReady: true,
  });
  await expect(updateSalesProcessSettings(db, setup.merchant, {
    storeId: setup.storeId,
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: PICKUP_AR,
    pickupInstructionsEn: PICKUP_EN,
    pickupCustomerNameRequirement: "required",
    pickupCustomerPhoneRequirement: "required",
    quantitySelectionEnabled: true,
    inventoryTrackingEnabled: true,
    expectedRevision: before.settingsRevision,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "pickup_payment_unavailable" });
  expect((await getSalesProcessSettings(db, setup.merchant, setup.storeId)).fulfillmentMethod)
    .toBe("delivery");
});

test("saves pickup with wallet, explicit field rules and quantity, and enforces permissions and revisions", async () => {
  const setup = await setupStore();
  const other = await setupStore({ email: "other-pickup-merchant@example.com", admin: setup.admin });
  await enableWallet(setup.merchant, setup.storeId);
  const saved = await savePickup(setup.merchant, setup.storeId, {
    name: "optional",
    phone: "hidden",
    quantity: false,
  });
  expect(saved.settings).toMatchObject({
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: PICKUP_AR,
    pickupCustomerNameRequirement: "optional",
    pickupCustomerPhoneRequirement: "hidden",
    quantitySelectionEnabled: false,
    pickupPaymentReady: true,
  });
  expect(saved.settings.settingsRevision).toBe(2);

  await expect(updateSalesProcessSettings(db, other.merchant, {
    storeId: setup.storeId,
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: PICKUP_AR,
    pickupInstructionsEn: PICKUP_EN,
    pickupCustomerNameRequirement: "required",
    pickupCustomerPhoneRequirement: "required",
    quantitySelectionEnabled: true,
    inventoryTrackingEnabled: true,
    expectedRevision: saved.settings.settingsRevision,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "forbidden" });

  const concurrent = await Promise.allSettled([
    updateSalesProcessSettings(db, setup.merchant, {
      storeId: setup.storeId,
      fulfillmentMethod: "delivery",
      pickupInstructionsAr: PICKUP_AR,
      pickupInstructionsEn: PICKUP_EN,
      pickupCustomerNameRequirement: "required",
      pickupCustomerPhoneRequirement: "required",
      quantitySelectionEnabled: true,
      inventoryTrackingEnabled: true,
      expectedRevision: saved.settings.settingsRevision,
      operationKey: randomUUID(),
    }),
    updateSalesProcessSettings(db, setup.merchant, {
      storeId: setup.storeId,
      fulfillmentMethod: "delivery",
      pickupInstructionsAr: PICKUP_AR,
      pickupInstructionsEn: PICKUP_EN,
      pickupCustomerNameRequirement: "required",
      pickupCustomerPhoneRequirement: "required",
      quantitySelectionEnabled: true,
      inventoryTrackingEnabled: true,
      expectedRevision: saved.settings.settingsRevision,
      operationKey: randomUUID(),
    }),
  ]);
  expect(concurrent.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const rejected = concurrent.find((result) => result.status === "rejected");
  expect(rejected).toMatchObject({ reason: { code: "stale_revision" } });

  await expect(updateSalesProcessSettings(db, setup.merchant, {
    storeId: setup.storeId,
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: PICKUP_AR,
    pickupInstructionsEn: PICKUP_EN,
    pickupCustomerNameRequirement: "required",
    pickupCustomerPhoneRequirement: "required",
    quantitySelectionEnabled: true,
    inventoryTrackingEnabled: true,
    expectedRevision: saved.settings.settingsRevision,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "stale_revision" });
});

test("creates a pickup order without address, zone or shipping, then verifies payment and hands it over", async () => {
  const setup = await setupStore({ onHand: 5 });
  await enableWallet(setup.merchant, setup.storeId);
  await savePickup(setup.merchant, setup.storeId);
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  await updateCartField(db, actor, { field: "customerName", value: "Pickup Buyer" });
  await updateCartField(db, actor, { field: "customerPhone", value: "+201000000001" });
  await setCartPaymentMethod(db, actor, { paymentMethod: "manual_wallet" });
  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote).toMatchObject({
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: PICKUP_AR,
    pickupInstructionsEn: PICKUP_EN,
    customerName: "Pickup Buyer",
    customerPhone: "+201000000001",
    addressText: null,
    zoneId: null,
    zoneNameAr: null,
    shippingFeeMinor: 0,
    subtotalMinor: 12_500,
    totalMinor: 12_500,
    quantityLimit: 99,
    paymentMethod: "manual_wallet",
  });
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.order).toMatchObject({
    fulfillmentMethod: "pickup",
    fulfillmentStatus: "pending",
    addressText: null,
    zoneId: null,
    zoneNameAr: null,
    shippingFeeMinor: 0,
    totalMinor: 12_500,
    paymentStatus: "wallet_awaiting_proof",
  });
  const receipt = renderReceipt(confirmed.order, { locale: "en", revision: 1 });
  expect(receipt.text).toContain("Store pickup");
  expect(receipt.text).toContain(PICKUP_EN);
  expect(receipt.text).not.toContain("Shipping");

  // Orders snapshot fulfillment, so processing continues after the store
  // switches back to delivery for new purchases.
  const pickupSettings = await getSalesProcessSettings(db, setup.merchant, setup.storeId);
  await updateSalesProcessSettings(db, setup.merchant, {
    storeId: setup.storeId,
    fulfillmentMethod: "delivery",
    pickupInstructionsAr: pickupSettings.pickupInstructionsAr,
    pickupInstructionsEn: pickupSettings.pickupInstructionsEn,
    pickupCustomerNameRequirement: pickupSettings.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: pickupSettings.pickupCustomerPhoneRequirement,
    quantitySelectionEnabled: pickupSettings.quantitySelectionEnabled,
    inventoryTrackingEnabled: true,
    expectedRevision: pickupSettings.settingsRevision,
    operationKey: randomUUID(),
  });

  const payment = await verifyPickupPayment(confirmed.order.id, actor, setup.merchant);
  expect(payment.reviewed.paymentStatus).toBe("wallet_verified");
  const ready = await runPickupCommand(
    setup.merchant,
    setup.storeId,
    confirmed.order.id,
    { type: "accept" },
  );
  expect(ready.order.availableCommands).toContain("prepare");
  const preparing = await runPickupCommand(
    setup.merchant,
    setup.storeId,
    confirmed.order.id,
    { type: "prepare" },
  );
  expect(preparing.order.availableCommands).toContain("ready_for_pickup");
  expect(preparing.order.availableCommands).not.toContain("ship");
  const readyForPickup = await runPickupCommand(
    setup.merchant,
    setup.storeId,
    confirmed.order.id,
    { type: "ready_for_pickup" },
  );
  expect(readyForPickup.order).toMatchObject({
    fulfillmentStatus: "ready_for_pickup",
    paymentStatus: "wallet_verified",
  });
  expect(readyForPickup.order.nextAction).toMatchObject({
    action: "collect",
    reason: "pickup_ready",
  });
  expect((await listOrdersNeedingAttention(db, setup.merchant, setup.storeId))
    .map((item) => item.id)).toContain(confirmed.order.id);
  const [reservationBefore] = await db
    .select()
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, confirmed.order.id));
  expect(reservationBefore.status).toBe("active");

  const collected = await runPickupCommand(
    setup.merchant,
    setup.storeId,
    confirmed.order.id,
    { type: "collect" },
  );
  expect(collected.order).toMatchObject({
    fulfillmentStatus: "collected",
    paymentStatus: "wallet_verified",
    collectedAt: expect.any(Date),
  });
  const [reservationAfter] = await db
    .select()
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, confirmed.order.id));
  expect(reservationAfter.status).toBe("consumed");
  const [stock] = await db
    .select()
    .from(inventory)
    .where(and(eq(inventory.storeId, setup.storeId), eq(inventory.skuId, setup.product.skuId)));
  expect(stock.onHand).toBe(4);
  const [readBack] = await db.select().from(orders).where(eq(orders.id, confirmed.order.id));
  expect(readBack.customerPhone).toBe("+201000000001");
  const events = await db
    .select()
    .from(notificationEvents)
    .where(eq(notificationEvents.aggregateId, confirmed.order.id));
  expect(events).toHaveLength(0);
});

test("enforces pickup state transitions, payment-before-handover and merchant scope", async () => {
  const setup = await setupStore({ onHand: 2 });
  await enableWallet(setup.merchant, setup.storeId);
  await savePickup(setup.merchant, setup.storeId);
  const other = await setupStore({
    email: "transition-other@example.com",
    admin: setup.admin,
  });
  const actor = buyer(setup.storeId);
  const { order } = await confirmPickupOrder(actor, setup);
  const accepted = await runPickupCommand(
    setup.merchant,
    setup.storeId,
    order.id,
    { type: "accept" },
  );
  expect(accepted.order.availableCommands).toContain("prepare");
  await runPickupCommand(setup.merchant, setup.storeId, order.id, { type: "prepare" });
  await expect(runPickupCommand(setup.merchant, setup.storeId, order.id, {
    type: "ready_for_pickup",
  })).rejects.toMatchObject({ code: "payment_verification_required" });
  await expect(runPickupCommand(setup.merchant, setup.storeId, order.id, {
    type: "collect",
  })).rejects.toMatchObject({ code: "order_state_invalid" });
  await expect(executeOrderCommand(db, setup.merchant, {
    storeId: setup.storeId,
    orderId: order.id,
    source: "merchant_dashboard",
    operationKey: randomUUID(),
    expectedVersion: (await loadOrderDetail(db, setup.storeId, order.id))!.revision,
    command: "ship",
    carrier: "Carrier",
    trackingNumber: null,
  })).rejects.toMatchObject({ code: "order_state_invalid" });
  await expect(runPickupCommand(setup.merchant, setup.storeId, order.id, {
    type: "cancel",
    reason: "test scope",
  })).resolves.toMatchObject({ order: { fulfillmentStatus: "cancelled" } });

  const second = buyer(setup.storeId);
  const { order: secondOrder } = await confirmPickupOrder(second, setup);
  await expect(executeOrderCommand(db, other.merchant, {
    storeId: setup.storeId,
    orderId: secondOrder.id,
    source: "merchant_dashboard",
    operationKey: randomUUID(),
    expectedVersion: secondOrder.revision,
    command: "accept",
  })).rejects.toMatchObject({ code: "forbidden" });
});

test("releases a pickup reservation when cancelled before handover", async () => {
  const setup = await setupStore({ onHand: 3 });
  await enableWallet(setup.merchant, setup.storeId);
  await savePickup(setup.merchant, setup.storeId);
  const actor = buyer(setup.storeId);
  const { order } = await confirmPickupOrder(actor, setup);
  const [before] = await db
    .select()
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, order.id));
  expect(before.status).toBe("active");
  const cancelled = await runPickupCommand(setup.merchant, setup.storeId, order.id, {
    type: "cancel",
    reason: "Buyer changed their mind",
  });
  expect(cancelled.order).toMatchObject({
    fulfillmentStatus: "cancelled",
    paymentStatus: "wallet_cancelled",
  });
  const [reservation] = await db
    .select()
    .from(inventoryReservations)
    .where(eq(inventoryReservations.orderId, order.id));
  expect(reservation.status).toBe("released");
  const [stock] = await db
    .select()
    .from(inventory)
    .where(and(eq(inventory.storeId, setup.storeId), eq(inventory.skuId, setup.product.skuId)));
  expect(stock.onHand).toBe(3);
});

test("supports optional and hidden pickup fields without copying stale cart values", async () => {
  const setup = await setupStore();
  await enableWallet(setup.merchant, setup.storeId);
  await savePickup(setup.merchant, setup.storeId, {
    name: "optional",
    phone: "hidden",
  });
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  await setCartZone(db, actor, { zoneId: setup.zone.id }).then(
    () => { throw new Error("Pickup must reject a delivery zone."); },
    (error) => expect(error).toMatchObject({ code: "checkout_field_unavailable" }),
  );
  await expect(updateCartField(db, actor, {
    field: "customerPhone",
    value: "+201000000001",
  })).rejects.toMatchObject({ code: "checkout_field_unavailable" });
  await expect(updateCartField(db, actor, {
    field: "addressText",
    value: "Old delivery address",
  })).rejects.toMatchObject({ code: "checkout_field_unavailable" });
  await expect(setCartPaymentMethod(db, actor, {
    paymentMethod: "cod",
  })).rejects.toMatchObject({ code: "pickup_payment_unavailable" });
  await skipCartField(db, actor, { field: "customerName" });
  const skipped = await prepareCheckoutQuote(db, actor);
  expect(skipped.customerName).toBeNull();
  expect(skipped.customerPhone).toBeNull();
  expect(skipped.customerNameRequirement).toBe("optional");
  expect(skipped.customerPhoneRequirement).toBe("hidden");
  await confirmCheckout(db, actor, {
    checkoutKey: skipped.checkoutKey,
    expectedVersion: skipped.version,
  });

  const second = buyer(setup.storeId);
  await addProductToCart(db, second, { productId: setup.product.id });
  await updateCartField(db, second, { field: "customerName", value: "Optional Name" });
  const named = await prepareCheckoutQuote(db, second);
  expect(named.customerName).toBe("Optional Name");
  expect(named.customerPhone).toBeNull();
});

test("enforces one unit per SKU across cart mutations and corrects an old oversized cart without losing it", async () => {
  const setup = await setupStore({ onHand: 5 });
  await enableWallet(setup.merchant, setup.storeId);
  await savePickup(setup.merchant, setup.storeId, { quantity: false });
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  await setCartItemQuantity(db, actor, { skuId: setup.product.skuId, quantity: 1 });
  await expect(setCartItemQuantity(db, actor, {
    skuId: setup.product.skuId,
    quantity: 2,
  })).rejects.toMatchObject({ code: "quantity_limit_exceeded" });
  await addProductToCart(db, actor, { productId: setup.product.id });
  expect(
    (await getBuyerCart(db, actor)).items.find((item) => item.skuId === setup.product.skuId)?.quantity,
  ).toBe(1);

  // Simulate a cart created before the merchant disabled quantity selection.
  await db.execute(sql`
    update checkout_cart_items set quantity = 2
    where store_id = ${setup.storeId} and sku_id = ${setup.product.skuId}
  `);
  await updateCartField(db, actor, { field: "customerName", value: "Legacy Cart" });
  await updateCartField(db, actor, { field: "customerPhone", value: "+201000000001" });
  await expect(prepareCheckoutQuote(db, actor)).rejects.toMatchObject({
    code: "quantity_limit_exceeded",
  });
  expect(
    (await getBuyerCart(db, actor)).items.find((item) => item.skuId === setup.product.skuId)?.quantity,
  ).toBe(2);
  await setCartItemQuantity(db, actor, { skuId: setup.product.skuId, quantity: 1 });
  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote.quantityLimit).toBe(1);
  expect(quote.lines[0]?.quantity).toBe(1);
});

test("invalidates pickup price when fulfillment instructions change but ignores label-only changes", async () => {
  const setup = await setupStore();
  await enableWallet(setup.merchant, setup.storeId);
  await savePickup(setup.merchant, setup.storeId);
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  await updateCartField(db, actor, { field: "customerName", value: "Stale Buyer" });
  await updateCartField(db, actor, { field: "customerPhone", value: "+201000000001" });
  const staleQuote = await prepareCheckoutQuote(db, actor);
  await savePickup(setup.merchant, setup.storeId, {
    instructionsAr: "الاستلام من المدخل الجانبي.",
    instructionsEn: "Pick up from the side entrance.",
  });
  await expect(confirmCheckout(db, actor, {
    checkoutKey: staleQuote.checkoutKey,
    expectedVersion: staleQuote.version,
  })).rejects.toMatchObject({ code: "checkout_stale" });

  const second = buyer(setup.storeId);
  await addProductToCart(db, second, { productId: setup.product.id });
  await updateCartField(db, second, { field: "customerName", value: "Label Buyer" });
  await updateCartField(db, second, { field: "customerPhone", value: "+201000000001" });
  const pending = await prepareCheckoutQuote(db, second);
  const settings = (await getStoreSettings(db, setup.merchant, setup.storeId)).settings;
  await updateStoreSettings(db, setup.merchant, {
    ...settings,
    storeId: setup.storeId,
    storefrontOrder: undefined,
    storefrontLabelOverrides: {
      ar: { cart: "حِمل المشتري" },
      en: { cart: "Buyer bag" },
    },
    expectedRevision: settings.settingsRevision,
    operationKey: randomUUID(),
  });
  const confirmed = await confirmCheckout(db, second, {
    checkoutKey: pending.checkoutKey,
    expectedVersion: pending.version,
  });
  expect(confirmed.order.id).toBeTruthy();
});

test("blocks new pickup checkout when the wallet is disabled later but keeps existing orders processable", async () => {
  const setup = await setupStore();
  const wallet = await enableWallet(setup.merchant, setup.storeId);
  await savePickup(setup.merchant, setup.storeId);
  const existing = buyer(setup.storeId);
  const { order } = await confirmPickupOrder(existing, setup);
  await db.transaction(async (tx) => {
    await recordPaymentSenderPhoneTx(tx, existing, {
      orderId: order.id,
      senderPhone: "+201111111111",
    });
    await submitManualPaymentEvidenceTx(tx, existing, {
      orderId: order.id,
      submissionKey: randomUUID(),
      evidence: { kind: "reference", reference: "TRX-EXISTING" },
    });
  });
  const merchantSettings = await getSalesProcessSettings(db, setup.merchant, setup.storeId);
  expect(merchantSettings.pickupPaymentReady).toBe(true);

  const quotedBuyer = buyer(setup.storeId);
  await addProductToCart(db, quotedBuyer, { productId: setup.product.id });
  await updateCartField(db, quotedBuyer, { field: "customerName", value: "Quoted Buyer" });
  await updateCartField(db, quotedBuyer, { field: "customerPhone", value: "+201000000001" });
  const pending = await prepareCheckoutQuote(db, quotedBuyer);

  await updateManualWalletSettings(db, setup.merchant, {
    storeId: setup.storeId,
    enabled: false,
    recipientName: wallet.recipientName,
    recipientPhone: wallet.recipientPhone,
    instructionsAr: wallet.instructionsAr,
    instructionsEn: wallet.instructionsEn,
    expiryHours: wallet.expiryHours,
    expectedRevision: wallet.revision,
    operationKey: randomUUID(),
  });
  expect((await getSalesProcessSettings(db, setup.merchant, setup.storeId)).pickupPaymentReady)
    .toBe(false);
  await expect(confirmCheckout(db, quotedBuyer, {
    checkoutKey: pending.checkoutKey,
    expectedVersion: pending.version,
  })).rejects.toMatchObject({ code: "pickup_payment_unavailable" });
  expect((await getBuyerCart(db, quotedBuyer)).items).toHaveLength(1);

  const blocked = buyer(setup.storeId);
  await addProductToCart(db, blocked, { productId: setup.product.id });
  await updateCartField(db, blocked, { field: "customerName", value: "Blocked Buyer" });
  await updateCartField(db, blocked, { field: "customerPhone", value: "+201000000001" });
  await expect(prepareCheckoutQuote(db, blocked)).rejects.toMatchObject({
    code: "pickup_payment_unavailable",
  });
  expect((await getBuyerCart(db, blocked)).items).toHaveLength(1);

  const detail = await loadOrderDetail(db, setup.storeId, order.id);
  expect(detail?.paymentStatus).toBe("wallet_under_review");
  const accepted = await runPickupCommand(
    setup.merchant,
    setup.storeId,
    order.id,
    { type: "accept" },
  );
  expect(accepted.order.fulfillmentStatus).toBe("accepted");
  expect(await getBuyerOrder(db, existing, order.id)).toMatchObject({
    fulfillmentStatus: "accepted",
    paymentStatus: "wallet_under_review",
  });
});

test("rejects a stale pickup quote when hidden field rules or quantity limits change", async () => {
  const setup = await setupStore();
  await enableWallet(setup.merchant, setup.storeId);
  await savePickup(setup.merchant, setup.storeId);
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  await updateCartField(db, actor, { field: "customerName", value: "Rule Buyer" });
  await updateCartField(db, actor, { field: "customerPhone", value: "+201000000001" });
  const quote = await prepareCheckoutQuote(db, actor);
  const current = await getSalesProcessSettings(db, setup.merchant, setup.storeId);
  await updateSalesProcessSettings(db, setup.merchant, {
    storeId: setup.storeId,
    fulfillmentMethod: "pickup",
    pickupInstructionsAr: current.pickupInstructionsAr,
    pickupInstructionsEn: current.pickupInstructionsEn,
    pickupCustomerNameRequirement: "hidden",
    pickupCustomerPhoneRequirement: "hidden",
    quantitySelectionEnabled: false,
    inventoryTrackingEnabled: true,
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  });
  await expect(confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  })).rejects.toMatchObject({ code: "checkout_stale" });
  expect((await getBuyerCart(db, actor)).items).toHaveLength(1);
});

test("requires a fresh pickup quote after a change to the wallet destination", async () => {
  const setup = await setupStore();
  const wallet = await enableWallet(setup.merchant, setup.storeId);
  await savePickup(setup.merchant, setup.storeId, { name: "hidden", phone: "hidden" });
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  const original = await prepareCheckoutQuote(db, actor);

  const updated = await updateManualWalletSettings(db, setup.merchant, {
    storeId: setup.storeId,
    enabled: true,
    recipientName: wallet.recipientName,
    recipientPhone: "01000000002",
    instructionsAr: wallet.instructionsAr,
    instructionsEn: wallet.instructionsEn,
    expiryHours: wallet.expiryHours,
    expectedRevision: wallet.revision,
    operationKey: randomUUID(),
  });

  await expect(confirmCheckout(db, actor, {
    checkoutKey: original.checkoutKey,
    expectedVersion: original.version,
  })).rejects.toMatchObject({ code: "checkout_stale" });

  const fresh = await prepareCheckoutQuote(db, actor);
  expect(fresh.paymentRecipientPhone).toBe(updated.recipientPhone);
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: fresh.checkoutKey,
    expectedVersion: fresh.version,
  });
  expect(confirmed.order.paymentRecipientPhone).toBe(updated.recipientPhone);
});
