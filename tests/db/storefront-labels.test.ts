import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Database } from "../../src/db/types";
import { stores } from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import { createCategory, createProduct, publishProduct } from "../../src/modules/catalog";
import {
  addProductToCart,
  getBuyerCart,
  getQuoteForBuyer,
  prepareCheckoutQuote,
  setCartZone,
  updateCartField,
} from "../../src/modules/checkout";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  getPublicStorefront,
  getStoreSettings,
  issueInvitation,
  updateStoreSettings,
} from "../../src/modules/stores";
import { resolveStorefrontLabels } from "../../src/shared/storefront-labels";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";

const PASSWORD = "correct horse battery staple";

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;

beforeAll(async () => {
  disposable = await createDisposableDatabase("storefront_labels");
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

async function tenant(admin: Principal, suffix: string) {
  const store = await createDraftStore(db, admin, { name: suffix, operationKey: randomUUID() });
  const invitation = await issueInvitation(db, admin, {
    storeId: store.store.id,
    email: `${suffix}@example.com`,
    role: "owner",
    ttlHours: 72,
    operationKey: randomUUID(),
  });
  if (!invitation.token) throw new Error("Expected a fresh invitation.");
  const accepted = await acceptInvitation(db, { token: invitation.token, password: PASSWORD });
  const merchant = await authenticateSession(db, accepted.session.sessionToken);
  if (!merchant) throw new Error("Expected an authenticated merchant.");
  const settings = await updateStoreSettings(db, merchant, {
    storeId: store.store.id,
    nameAr: `متجر ${suffix}`,
    nameEn: `Store ${suffix}`,
    greetingAr: `مرحبًا من ${suffix}`,
    greetingEn: `Welcome from ${suffix}`,
    supportPhone: "+201000000001",
    defaultLocale: "ar",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  return { storeId: store.store.id, merchant, settings };
}

async function saveLabels(
  merchant: Principal,
  storeId: string,
  overrides: unknown,
) {
  const { settings } = await getStoreSettings(db, merchant, storeId);
  return updateStoreSettings(db, merchant, {
    storeId,
    nameAr: settings.nameAr,
    nameEn: settings.nameEn,
    greetingAr: settings.greetingAr,
    greetingEn: settings.greetingEn,
    supportPhone: settings.supportPhone,
    defaultLocale: settings.defaultLocale,
    currency: settings.currency,
    storefrontLabelOverrides: overrides,
    expectedRevision: settings.settingsRevision,
    operationKey: randomUUID(),
  });
}

test("two stores keep independent Arabic and English overrides and blank values inherit defaults", async () => {
  const admin = await adminPrincipal();
  const first = await tenant(admin, "north");
  const second = await tenant(admin, "south");

  const savedFirst = await saveLabels(first.merchant, first.storeId, {
    ar: { cart: "الحقيبة", checkoutStart: "ابدأ الطلب", offers: "   " },
    en: { cart: "Bag", browse: "Shop everything" },
  });
  expect(savedFirst.storefrontLabelOverrides).toEqual({
    ar: { cart: "الحقيبة", checkoutStart: "ابدأ الطلب" },
    en: { cart: "Bag", browse: "Shop everything" },
  });
  const savedSecond = await saveLabels(second.merchant, second.storeId, {
    ar: { orders: "مشترياتي" },
    en: { orders: "Purchases", checkoutStart: "Continue to checkout" },
  });
  expect(savedSecond.storefrontLabelOverrides).toEqual({
    ar: { orders: "مشترياتي" },
    en: { orders: "Purchases" },
  });

  const firstPublic = await getPublicStorefront(db, first.storeId);
  const secondPublic = await getPublicStorefront(db, second.storeId);
  const firstArabic = resolveStorefrontLabels(firstPublic.storefrontLabelOverrides, "ar");
  const firstEnglish = resolveStorefrontLabels(firstPublic.storefrontLabelOverrides, "en");
  const secondArabic = resolveStorefrontLabels(secondPublic.storefrontLabelOverrides, "ar");
  const secondEnglish = resolveStorefrontLabels(secondPublic.storefrontLabelOverrides, "en");
  expect(firstArabic).toMatchObject({
    cart: "الحقيبة",
    checkoutStart: "ابدأ الطلب",
    offers: "العروض",
    orders: "طلباتي",
  });
  expect(firstEnglish).toMatchObject({ cart: "Bag", browse: "Shop everything", orders: "My orders" });
  expect(secondArabic).toMatchObject({ orders: "مشترياتي", cart: "السلة" });
  expect(secondEnglish).toMatchObject({ orders: "Purchases", checkoutStart: "Continue to checkout" });

  const resetCart = await saveLabels(first.merchant, first.storeId, {
    ar: { cart: "   ", checkoutStart: "ابدأ الطلب" },
    en: { cart: "" },
  });
  expect(resetCart.storefrontLabelOverrides).toEqual({ ar: { checkoutStart: "ابدأ الطلب" } });
  const afterReset = await getPublicStorefront(db, first.storeId);
  expect(resolveStorefrontLabels(afterReset.storefrontLabelOverrides, "ar").cart).toBe("السلة");
  expect(resolveStorefrontLabels(afterReset.storefrontLabelOverrides, "en").cart).toBe("Cart");
  expect((await getPublicStorefront(db, second.storeId)).storefrontLabelOverrides).toEqual({
    ar: { orders: "مشترياتي" },
    en: { orders: "Purchases" },
  });

  const resetAll = await saveLabels(first.merchant, first.storeId, {});
  expect(resetAll.storefrontLabelOverrides).toEqual({});
});

test("label saves require store write access and the current settings revision", async () => {
  const admin = await adminPrincipal();
  const first = await tenant(admin, "north");
  const second = await tenant(admin, "south");

  await expect(saveLabels(second.merchant, first.storeId, { ar: { cart: "الحقيبة" } }))
    .rejects.toMatchObject({ code: "forbidden" });
  await expect(updateStoreSettings(db, first.merchant, {
    storeId: first.storeId,
    nameAr: first.settings.nameAr,
    nameEn: first.settings.nameEn,
    greetingAr: first.settings.greetingAr,
    greetingEn: first.settings.greetingEn,
    supportPhone: first.settings.supportPhone,
    defaultLocale: first.settings.defaultLocale,
    currency: first.settings.currency,
    storefrontLabelOverrides: { ar: { cart: "الحقيبة" } },
    expectedRevision: 0,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "stale_revision" });

  await expect(saveLabels(first.merchant, first.storeId, { ar: { unknown: "x" } }))
    .rejects.toMatchObject({
      code: "invalid_input",
      field: "storefrontLabelOverrides.ar.unknown",
    });
  await expect(saveLabels(first.merchant, first.storeId, {
    ar: { cart: "س".repeat(41) },
  })).rejects.toMatchObject({
    code: "invalid_input",
    field: "storefrontLabelOverrides.ar.cart",
  });
  await expect(saveLabels(first.merchant, first.storeId, {
    ar: { checkoutStart: "تم الدفع — اطلب الآن" },
  })).rejects.toMatchObject({
    code: "invalid_input",
    field: "storefrontLabelOverrides.ar.checkoutStart",
  });
  await expect(saveLabels(first.merchant, first.storeId, {
    en: { cart: "Cart\u202Eevil" },
  })).rejects.toMatchObject({
    code: "invalid_input",
    field: "storefrontLabelOverrides.en.cart",
  });

  const unchanged = await getPublicStorefront(db, first.storeId);
  expect(unchanged.storefrontLabelOverrides).toEqual({});
});

test("changing labels during checkout keeps cart items, quote totals and payment state intact", async () => {
  const admin = await adminPrincipal();
  const first = await tenant(admin, "checkout");
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, first.storeId));
  const category = await createCategory(db, first.merchant, {
    storeId: first.storeId,
    slug: "tea",
    nameAr: "شاي",
    nameEn: "Tea",
    enabled: true,
    operationKey: randomUUID(),
  });
  const product = await createProduct(db, first.merchant, {
    storeId: first.storeId,
    categoryId: category.id,
    slug: "classic-tea",
    nameAr: "شاي كلاسيك",
    nameEn: "Classic tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 12_500,
    onHand: 5,
    operationKey: randomUUID(),
  });
  await publishProduct(db, first.merchant, {
    storeId: first.storeId,
    productId: product.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  const zone = await createShippingZone(db, first.merchant, {
    storeId: first.storeId,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 2_500,
    enabled: true,
    operationKey: randomUUID(),
  });

  const actor = { buyerId: randomUUID(), storeId: first.storeId };
  await addProductToCart(db, actor, { productId: product.id });
  await updateCartField(db, actor, { field: "customerName", value: "Test buyer" });
  await updateCartField(db, actor, { field: "customerPhone", value: "01000000000" });
  await updateCartField(db, actor, { field: "addressText", value: "Cairo, street 1, building 2" });
  await setCartZone(db, actor, { zoneId: zone.id });
  const beforeCart = await getBuyerCart(db, actor);
  const quote = await prepareCheckoutQuote(db, actor);
  expect(quote).toMatchObject({ totalMinor: 15_000, paymentMethod: "cod" });
  const beforeQuote = await getQuoteForBuyer(db, actor, quote.id);
  if (!beforeQuote) throw new Error("Expected a checkout quote.");

  const labels = await saveLabels(first.merchant, first.storeId, {
    ar: { cart: "الحقيبة", checkoutStart: "ابدأ الطلب" },
    en: { cart: "Bag", checkoutStart: "Start checkout" },
  });
  expect(labels.storefrontLabelOverrides).toMatchObject({
    ar: { cart: "الحقيبة" },
    en: { cart: "Bag" },
  });

  const afterCart = await getBuyerCart(db, actor);
  const afterQuote = await getQuoteForBuyer(db, actor, quote.id);
  expect(afterCart).toEqual(beforeCart);
  expect(afterCart.cart?.revision).toBe(beforeCart.cart?.revision);
  expect(afterQuote).toEqual(beforeQuote);
  expect(afterQuote?.totalMinor).toBe(15_000);
  expect(afterQuote?.status).toBe("pending");
  const publicStore = await getPublicStorefront(db, first.storeId);
  expect(resolveStorefrontLabels(publicStore.storefrontLabelOverrides, "en").checkoutStart)
    .toBe("Start checkout");
  expect(publicStore.storefrontLabelOverrides).toEqual({
    ar: { cart: "الحقيبة", checkoutStart: "ابدأ الطلب" },
    en: { cart: "Bag", checkoutStart: "Start checkout" },
  });
});
