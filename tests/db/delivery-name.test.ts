import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import { checkoutCarts, orders } from "../../src/db/schema";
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
  getSalesProcessSettings,
  issueInvitation,
  updateSalesProcessSettings,
  updateStoreSettings,
} from "../../src/modules/stores";
import {
  addProductToCart,
  confirmCheckout,
  getBuyerCart,
  prepareCheckoutQuote,
  setCartPaymentMethod,
  setCartZone,
  skipCartField,
  updateCartField,
  type BuyerActor,
} from "../../src/modules/checkout";
import { updateManualWalletSettings } from "../../src/modules/payments";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";
const DETAILS = {
  customerName: "Delivery Buyer",
  customerPhone: "+201000000001",
  addressText: "12 Nile Street, Cairo",
};

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("delivery_name");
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
  admin?: Principal;
  email?: string;
  feeMinor?: number;
} = {}) {
  const admin = input.admin ?? await adminPrincipal();
  const store = await createDraftStore(db, admin, {
    name: "Delivery Store",
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(
    admin,
    store.store.id,
    input.email ?? "delivery-merchant@example.com",
  );
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: "متجر التوصيل",
    nameEn: "Delivery Store",
    greetingAr: "مرحبًا",
    greetingEn: "Welcome",
    supportPhone: "+201000000002",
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
    slug: "delivery-tea",
    nameAr: "شاي توصيل",
    nameEn: "Delivery tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 12_500,
    onHand: 10,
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
    name?: "required" | "optional" | "hidden";
    omitDeliveryName?: boolean;
    omitInventoryTracking?: boolean;
    quantity?: boolean;
  } = {},
) {
  const current = await getSalesProcessSettings(db, merchant, storeId);
  return updateSalesProcessSettings(db, merchant, {
    storeId,
    fulfillmentMethod: current.fulfillmentMethod,
    pickupInstructionsAr: current.pickupInstructionsAr,
    pickupInstructionsEn: current.pickupInstructionsEn,
    pickupCustomerNameRequirement: current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: current.pickupCustomerPhoneRequirement,
    ...(overrides.omitDeliveryName
      ? {}
      : {
          deliveryCustomerNameRequirement:
            overrides.name ?? current.deliveryCustomerNameRequirement,
        }),
    quantitySelectionEnabled: overrides.quantity ?? current.quantitySelectionEnabled,
    ...(overrides.omitInventoryTracking
      ? {}
      : {
          inventoryTrackingEnabled: current.inventoryTrackingEnabled,
        }),
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  });
}

async function addDetails(
  actor: BuyerActor,
  setup: Awaited<ReturnType<typeof setupStore>>,
  input: {
    name?: string;
    paymentMethod?: "cod" | "manual_wallet";
  } = {},
) {
  await addProductToCart(db, actor, { productId: setup.product.id });
  if (input.name) {
    await updateCartField(db, actor, { field: "customerName", value: input.name });
  }
  await updateCartField(db, actor, { field: "customerPhone", value: DETAILS.customerPhone });
  await updateCartField(db, actor, { field: "addressText", value: DETAILS.addressText });
  await setCartZone(db, actor, { zoneId: setup.zone.id });
  if (input.paymentMethod) {
    await setCartPaymentMethod(db, actor, { paymentMethod: input.paymentMethod });
  }
}

test("keeps delivery name required by default and preserves COD shipping details", async () => {
  const setup = await setupStore();
  const settings = await getSalesProcessSettings(db, setup.merchant, setup.storeId);
  expect(settings.deliveryCustomerNameRequirement).toBe("required");

  const actor = buyer(setup.storeId);
  await addDetails(actor, setup);
  await expect(prepareCheckoutQuote(db, actor)).rejects.toMatchObject({
    code: "checkout_incomplete",
    field: "customerName",
  });

  await updateCartField(db, actor, { field: "customerName", value: DETAILS.customerName });
  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote).toMatchObject({
    fulfillmentMethod: "delivery",
    customerName: DETAILS.customerName,
    customerPhone: DETAILS.customerPhone,
    customerNameRequirement: "required",
    customerPhoneRequirement: "required",
    addressText: DETAILS.addressText,
    zoneId: setup.zone.id,
    shippingFeeMinor: 2_500,
    paymentMethod: "cod",
  });

  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.order).toMatchObject({
    fulfillmentMethod: "delivery",
    customerName: DETAILS.customerName,
    customerPhone: DETAILS.customerPhone,
    addressText: DETAILS.addressText,
    zoneId: setup.zone.id,
    shippingFeeMinor: 2_500,
    paymentMethod: "cod",
    paymentStatus: "cod_pending",
  });
});

test("allows an optional delivery name with an explicit skip and keeps wallet and shipping data", async () => {
  const setup = await setupStore();
  const wallet = await enableWallet(setup.merchant, setup.storeId);
  await saveSalesProcess(setup.merchant, setup.storeId, { name: "optional" });

  const actor = buyer(setup.storeId);
  await addDetails(actor, setup, { paymentMethod: "manual_wallet" });
  await skipCartField(db, actor, { field: "customerName" });
  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote).toMatchObject({
    customerName: null,
    customerPhone: DETAILS.customerPhone,
    customerNameRequirement: "optional",
    customerPhoneRequirement: "required",
    addressText: DETAILS.addressText,
    zoneId: setup.zone.id,
    shippingFeeMinor: 2_500,
    paymentMethod: "manual_wallet",
    paymentRecipientName: wallet.recipientName,
    paymentRecipientPhone: wallet.recipientPhone,
  });

  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.order).toMatchObject({
    customerName: null,
    customerPhone: DETAILS.customerPhone,
    addressText: DETAILS.addressText,
    zoneId: setup.zone.id,
    shippingFeeMinor: 2_500,
    paymentMethod: "manual_wallet",
    paymentRecipientPhone: wallet.recipientPhone,
  });
});

test("hides the delivery name, drops a stale cart value from a new quote and order, and leaves existing orders intact", async () => {
  const setup = await setupStore();
  const first = buyer(setup.storeId);
  await addDetails(first, setup, { name: "Original Delivery Buyer" });
  const firstQuote = await prepareCheckoutQuote(db, first);
  const firstOrder = await confirmCheckout(db, first, {
    checkoutKey: firstQuote.checkoutKey,
    expectedVersion: firstQuote.version,
  });

  const actor = buyer(setup.storeId);
  await addDetails(actor, setup, { name: "Stale Delivery Buyer" });
  await saveSalesProcess(setup.merchant, setup.storeId, { name: "hidden" });

  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote).toMatchObject({
    customerName: null,
    customerPhone: DETAILS.customerPhone,
    customerNameRequirement: "hidden",
    addressText: DETAILS.addressText,
    zoneId: setup.zone.id,
  });
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.order.customerName).toBeNull();

  const [cart] = await db
    .select({ customerName: checkoutCarts.customerName })
    .from(checkoutCarts)
    .where(eq(checkoutCarts.buyerId, actor.buyerId));
  expect(cart?.customerName).toBe("Stale Delivery Buyer");

  const [unchanged] = await db
    .select({ customerName: orders.customerName })
    .from(orders)
    .where(eq(orders.id, firstOrder.order.id));
  expect(unchanged?.customerName).toBe("Original Delivery Buyer");
});

test("invalidates an open delivery quote when the name rule changes and keeps the cart", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  await addDetails(actor, setup, { name: DETAILS.customerName });
  const quote = await prepareCheckoutQuote(db, actor);

  await saveSalesProcess(setup.merchant, setup.storeId, { name: "hidden" });
  await expect(confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  })).rejects.toMatchObject({ code: "checkout_stale" });

  const cart = await getBuyerCart(db, actor);
  expect(cart.cart?.status).toBe("open");
  expect(cart.items).toHaveLength(1);
  expect(cart.cart?.customerName).toBe(DETAILS.customerName);

  const fresh = await prepareCheckoutQuote(db, actor);
  expect(fresh.customerName).toBeNull();
  expect(fresh.customerNameRequirement).toBe("hidden");
  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: fresh.checkoutKey,
    expectedVersion: fresh.version,
  });
  expect(confirmed.order.customerName).toBeNull();
});

test("preserves the delivery name setting when an older sales form omits it and rejects invalid values", async () => {
  const setup = await setupStore();
  const hidden = await saveSalesProcess(setup.merchant, setup.storeId, { name: "hidden" });
  expect(hidden.settings.deliveryCustomerNameRequirement).toBe("hidden");

  const oldForm = await saveSalesProcess(setup.merchant, setup.storeId, {
    omitDeliveryName: true,
    omitInventoryTracking: true,
    quantity: false,
  });
  expect(oldForm.settings.deliveryCustomerNameRequirement).toBe("hidden");
  expect(oldForm.settings.inventoryTrackingEnabled).toBe(true);
  expect(oldForm.settings.quantitySelectionEnabled).toBe(false);
  expect(oldForm.settings.settingsRevision).toBe(hidden.settings.settingsRevision + 1);

  const current = await getSalesProcessSettings(db, setup.merchant, setup.storeId);
  await expect(updateSalesProcessSettings(db, setup.merchant, {
    storeId: setup.storeId,
    fulfillmentMethod: current.fulfillmentMethod,
    pickupInstructionsAr: current.pickupInstructionsAr,
    pickupInstructionsEn: current.pickupInstructionsEn,
    pickupCustomerNameRequirement: current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: current.pickupCustomerPhoneRequirement,
    deliveryCustomerNameRequirement: "sometimes",
    quantitySelectionEnabled: current.quantitySelectionEnabled,
    inventoryTrackingEnabled: current.inventoryTrackingEnabled,
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({
    code: "invalid_input",
    field: "deliveryCustomerNameRequirement",
  });
});

test("isolates delivery name rules and permissions between two stores", async () => {
  const admin = await adminPrincipal();
  const first = await setupStore({ admin, email: "first-delivery@example.com" });
  const second = await setupStore({ admin, email: "second-delivery@example.com" });
  await saveSalesProcess(first.merchant, first.storeId, { name: "hidden" });

  const firstBuyer = buyer(first.storeId);
  await addDetails(firstBuyer, first);
  const firstQuote = await prepareCheckoutQuote(db, firstBuyer);
  expect(firstQuote.customerName).toBeNull();
  expect(firstQuote.customerNameRequirement).toBe("hidden");

  const secondBuyer = buyer(second.storeId);
  await addDetails(secondBuyer, second);
  await expect(prepareCheckoutQuote(db, secondBuyer)).rejects.toMatchObject({
    code: "checkout_incomplete",
    field: "customerName",
  });
  expect(
    (await getSalesProcessSettings(db, second.merchant, second.storeId))
      .deliveryCustomerNameRequirement,
  ).toBe("required");

  await expect(saveSalesProcess(first.merchant, second.storeId, { name: "hidden" }))
    .rejects.toMatchObject({ code: "forbidden" });
  expect(
    (await getSalesProcessSettings(db, second.merchant, second.storeId))
      .deliveryCustomerNameRequirement,
  ).toBe("required");
});
