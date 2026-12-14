import { randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import { checkoutQuotes, orders } from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import { createCategory, createProduct, publishProduct } from "../../src/modules/catalog";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  getStoreSettings,
  issueInvitation,
  setOtherAreaShippingFee,
  updateSalesProcessSettings,
  updateStoreSettings,
} from "../../src/modules/stores";
import {
  addProductToCart,
  confirmCheckout,
  getBuyerCart,
  prepareCheckoutQuote,
  setCartItemQuantity,
  setCartOtherArea,
  setCartPaymentMethod,
  setCartZone,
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
  customerName: "Buyer One",
  customerPhone: "+201000000001",
  addressText: "12 Nile Street, Cairo",
};

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("other_area");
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
  pickup?: boolean;
} = {}) {
  const admin = input.admin ?? await adminPrincipal();
  const store = await createDraftStore(db, admin, {
    name: "Other Area Store",
    operationKey: randomUUID(),
  });
  const merchant = await merchantFor(admin, store.store.id, input.email ?? `merchant-${randomUUID()}@example.com`);
  await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: "متجر المناطق",
    nameEn: "Other Area Store",
    greetingAr: "مرحبًا",
    greetingEn: "Welcome",
    supportPhone: "+201000000001",
    defaultLocale: "en",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  if (input.pickup) {
    await updateManualWalletSettings(db, merchant, {
      storeId: store.store.id,
      enabled: true,
      recipientName: "Nokmel Wallet",
      recipientPhone: "01000000000",
      instructionsAr: "حوّل المبلغ ثم أرسل الإثبات هنا.",
      instructionsEn: "Send the amount, then submit proof here.",
      expiryHours: 24,
      expectedRevision: 0,
      operationKey: randomUUID(),
    });
    const current = await getStoreSettings(db, merchant, store.store.id);
    await updateSalesProcessSettings(db, merchant, {
      storeId: store.store.id,
      fulfillmentMethod: "pickup",
      pickupInstructionsAr: "الاستلام من الفرع.",
      pickupInstructionsEn: "Pick up from the branch.",
      pickupCustomerNameRequirement: "required",
      pickupCustomerPhoneRequirement: "required",
      quantitySelectionEnabled: true,
      inventoryTrackingEnabled: true,
      expectedRevision: current.settings.settingsRevision,
      operationKey: randomUUID(),
    });
  }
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

test("B1: a merchant-configured other-area fee flows through the authoritative quote and order snapshot", async () => {
  const setup = await setupStore();
  const { merchant, storeId } = setup;
  await setOtherAreaShippingFee(db, merchant, {
    storeId,
    feeMinor: 4_000,
    operationKey: randomUUID(),
  });
  const actor = buyer(storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  const [item] = (await getBuyerCart(db, actor)).items;
  await setCartItemQuantity(db, actor, { skuId: item.skuId, quantity: 1 });
  await updateCartField(db, actor, { field: "customerName", value: DETAILS.customerName });
  await updateCartField(db, actor, { field: "customerPhone", value: DETAILS.customerPhone });
  await updateCartField(db, actor, { field: "addressText", value: DETAILS.addressText });
  await setCartOtherArea(db, actor, {});
  await setCartPaymentMethod(db, actor, { paymentMethod: "cod" });

  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote).toMatchObject({
    zoneId: null,
    otherAreaSelected: true,
    shippingFeeMinor: 4_000,
    subtotalMinor: 12_500,
    totalMinor: 16_500,
    zoneNameAr: "أخرى — منطقتي غير مدرجة",
    zoneNameEn: "Other — my area is not listed",
  });

  const confirmed = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(confirmed.replayed).toBe(false);
  expect(confirmed.order).toMatchObject({
    zoneId: null,
    otherAreaSelected: true,
    shippingFeeMinor: 4_000,
    totalMinor: 16_500,
    zoneNameAr: "أخرى — منطقتي غير مدرجة",
  });

  // Duplicate confirmation replays the same immutable order.
  const replay = await confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });
  expect(replay.replayed).toBe(true);
  expect(replay.order.id).toBe(confirmed.order.id);
  expect(await db.select().from(orders)).toHaveLength(1);
});

test("B1: zero is explicit free shipping for other areas", async () => {
  const setup = await setupStore();
  await setOtherAreaShippingFee(db, setup.merchant, {
    storeId: setup.storeId,
    feeMinor: 0,
    operationKey: randomUUID(),
  });
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  const [item] = (await getBuyerCart(db, actor)).items;
  await setCartItemQuantity(db, actor, { skuId: item.skuId, quantity: 1 });
  await updateCartField(db, actor, { field: "customerName", value: DETAILS.customerName });
  await updateCartField(db, actor, { field: "customerPhone", value: DETAILS.customerPhone });
  await updateCartField(db, actor, { field: "addressText", value: DETAILS.addressText });
  await setCartOtherArea(db, actor, {});
  await setCartPaymentMethod(db, actor, { paymentMethod: "cod" });

  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote).toMatchObject({ otherAreaSelected: true, shippingFeeMinor: 0, totalMinor: 12_500 });
});

test("B2: a missing fee can never select Other as a payable destination", async () => {
  const setup = await setupStore();
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  await expect(setCartOtherArea(db, actor, {})).rejects.toMatchObject({ code: "other_area_fee_missing" });
  expect((await getBuyerCart(db, actor)).cart?.otherAreaSelected).toBe(false);
  expect(await db.select().from(checkoutQuotes)).toHaveLength(0);
});

test("B1: changed or removed coverage invalidates the pending other-area quote", async () => {
  const setup = await setupStore();
  await setOtherAreaShippingFee(db, setup.merchant, {
    storeId: setup.storeId,
    feeMinor: 4_000,
    operationKey: randomUUID(),
  });
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  const [item] = (await getBuyerCart(db, actor)).items;
  await setCartItemQuantity(db, actor, { skuId: item.skuId, quantity: 1 });
  await updateCartField(db, actor, { field: "customerName", value: DETAILS.customerName });
  await updateCartField(db, actor, { field: "customerPhone", value: DETAILS.customerPhone });
  await updateCartField(db, actor, { field: "addressText", value: DETAILS.addressText });
  await setCartOtherArea(db, actor, {});
  await setCartPaymentMethod(db, actor, { paymentMethod: "cod" });
  const quote = await prepareCheckoutQuote(db, actor);

  // Changed rate fences the confirmation.
  await setOtherAreaShippingFee(db, setup.merchant, {
    storeId: setup.storeId,
    feeMinor: 4_500,
    operationKey: randomUUID(),
  });
  await expect(confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  })).rejects.toMatchObject({ code: "checkout_stale" });

  // Removed coverage both fences the old quote and blocks a new one.
  await setOtherAreaShippingFee(db, setup.merchant, {
    storeId: setup.storeId,
    feeMinor: null,
    operationKey: randomUUID(),
  });
  await expect(confirmCheckout(db, actor, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  })).rejects.toMatchObject({ code: "checkout_stale" });
  await expect(prepareCheckoutQuote(db, actor)).rejects.toMatchObject({ code: "other_area_fee_missing" });
  expect(await db.select().from(orders)).toHaveLength(0);
});

test("B: pickup fulfillment never allows an other-area selection", async () => {
  const setup = await setupStore({ pickup: true });
  await setOtherAreaShippingFee(db, setup.merchant, {
    storeId: setup.storeId,
    feeMinor: 4_000,
    operationKey: randomUUID(),
  });
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });
  await expect(setCartOtherArea(db, actor, {})).rejects.toMatchObject({
    code: "checkout_field_unavailable",
  });
});

test("B: other-area selection is scoped to the buyer's own store and cart", async () => {
  const setup = await setupStore();
  await setOtherAreaShippingFee(db, setup.merchant, {
    storeId: setup.storeId,
    feeMinor: 4_000,
    operationKey: randomUUID(),
  });
  const other = await setupStore({ admin: setup.admin, email: `other-${randomUUID()}@example.com` });
  await setOtherAreaShippingFee(db, other.merchant, {
    storeId: other.storeId,
    feeMinor: 9_000,
    operationKey: randomUUID(),
  });
  // A foreign buyer cannot touch the first store's cart.
  const foreignActor = buyer(other.storeId);
  await addProductToCart(db, foreignActor, { productId: other.product.id });
  const [item] = (await getBuyerCart(db, foreignActor)).items;
  await setCartItemQuantity(db, foreignActor, { skuId: item.skuId, quantity: 1 });
  await updateCartField(db, foreignActor, { field: "customerName", value: DETAILS.customerName });
  await updateCartField(db, foreignActor, { field: "customerPhone", value: DETAILS.customerPhone });
  await updateCartField(db, foreignActor, { field: "addressText", value: DETAILS.addressText });
  await setCartOtherArea(db, foreignActor, {});
  await setCartPaymentMethod(db, foreignActor, { paymentMethod: "cod" });
  const foreignQuote = await prepareCheckoutQuote(db, foreignActor);
  expect(foreignQuote).toMatchObject({ storeId: other.storeId, shippingFeeMinor: 9_000 });
  await expect(setCartZone(db, foreignActor, { zoneId: setup.zone.id }))
    .rejects.toMatchObject({ code: "zone_unavailable" });
});

test("B: the other-area fee setting is validated, idempotent and store-scoped", async () => {
  const setup = await setupStore();
  const { merchant, storeId } = setup;

  await expect(setOtherAreaShippingFee(db, merchant, {
    storeId, feeMinor: -1, operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(setOtherAreaShippingFee(db, merchant, {
    storeId, feeMinor: 1.5, operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "invalid_input" });

  const first = await setOtherAreaShippingFee(db, merchant, {
    storeId, feeMinor: 4_000, operationKey: randomUUID(),
  });
  expect(first).toEqual({ feeMinor: 4_000, replayed: false });

  // Replaying the same operation key never double-applies.
  const replayKey = randomUUID();
  const applied = await setOtherAreaShippingFee(db, merchant, {
    storeId, feeMinor: 5_000, operationKey: replayKey,
  });
  const replayed = await setOtherAreaShippingFee(db, merchant, {
    storeId, feeMinor: 9_000, operationKey: replayKey,
  });
  expect(applied).toEqual({ feeMinor: 5_000, replayed: false });
  expect(replayed).toEqual({ feeMinor: 5_000, replayed: true });
  const { settings } = await getStoreSettings(db, merchant, storeId);
  expect(settings.otherAreaShippingFeeMinor).toBe(5_000);

  // Clearing the fee removes coverage.
  await setOtherAreaShippingFee(db, merchant, {
    storeId, feeMinor: null, operationKey: randomUUID(),
  });
  expect((await getStoreSettings(db, merchant, storeId)).settings.otherAreaShippingFeeMinor).toBeNull();

  // Another store's owner cannot write this store's setting.
  const other = await setupStore({ admin: setup.admin, email: `intruder-${randomUUID()}@example.com` });
  await expect(setOtherAreaShippingFee(db, other.merchant, {
    storeId, feeMinor: 1_000, operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "forbidden" });
});

test("B: selecting a real zone clears an earlier other-area selection and vice versa", async () => {
  const setup = await setupStore();
  await setOtherAreaShippingFee(db, setup.merchant, {
    storeId: setup.storeId,
    feeMinor: 4_000,
    operationKey: randomUUID(),
  });
  const actor = buyer(setup.storeId);
  await addProductToCart(db, actor, { productId: setup.product.id });

  await setCartOtherArea(db, actor, {});
  expect((await getBuyerCart(db, actor)).cart).toMatchObject({ otherAreaSelected: true, zoneId: null });

  await setCartZone(db, actor, { zoneId: setup.zone.id });
  expect((await getBuyerCart(db, actor)).cart).toMatchObject({ otherAreaSelected: false, zoneId: setup.zone.id });

  await setCartOtherArea(db, actor, { clearAddress: true });
  const cart = (await getBuyerCart(db, actor)).cart;
  expect(cart).toMatchObject({ otherAreaSelected: true, zoneId: null, addressText: null });
});
