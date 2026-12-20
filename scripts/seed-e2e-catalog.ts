import { SETTINGS_FIXTURE_OWNER_EMAIL } from "../tests/browser/fixtures/merchant-order-store";
import { randomUUID } from "node:crypto";
import { requireLocalFixtureDatabase, seedVerifiedFounder } from "../tests/fixtures/founder-mfa";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { users } from "../src/db/schema";
import { createDatabase } from "../src/db/create-database";
import type { Database } from "../src/db/types";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  hashPassword,
  type Principal,
} from "../src/modules/identity";
import {
  createCategory,
  createProduct,
  publishProduct,
} from "../src/modules/catalog";
import { uploadMedia } from "../src/modules/media";
import { executeOrderCommand } from "../src/modules/orders";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  getShippingFulfillmentSettings,
  issueInvitation,
  updateShippingFulfillmentSettings,
  updateStoreSettings,
} from "../src/modules/stores";
import {
  addProductToCart,
  confirmCheckout,
  prepareCheckoutQuote,
  setCartPaymentMethod,
  setCartZone,
  updateCartField,
} from "../src/modules/checkout";
import {
  recordPaymentSenderPhone,
  submitManualPaymentEvidence,
  updateManualWalletSettings,
} from "../src/modules/payments";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";
const coverPng = readFileSync("tests/fixtures/catalog-cover.png").toString("base64");
const productPng = readFileSync("tests/fixtures/catalog-product.png").toString("base64");

const url = process.env.E2E_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("E2E_DATABASE_URL or DATABASE_URL is required.");
requireLocalFixtureDatabase(url);

/** Seeds buyer-selection area pricing so fixture orders can pick groups. */
async function enableAreaShipping(
  db: Database,
  merchant: Principal,
  storeId: string,
) {
  const current = await getShippingFulfillmentSettings(db, merchant, storeId);
  await updateShippingFulfillmentSettings(db, merchant, {
    storeId,
    fulfillmentMethod: current.fulfillmentMethod,
    pickupInstructionsAr: current.pickupInstructionsAr,
    pickupInstructionsEn: current.pickupInstructionsEn,
    pickupCustomerNameRequirement: current.pickupCustomerNameRequirement,
    pickupCustomerPhoneRequirement: current.pickupCustomerPhoneRequirement,
    pricingMode: "area",
    otherAreaPolicy: { kind: "inquiry" },
    expectedRevision: current.settingsRevision,
    operationKey: randomUUID(),
  });
}

const connection = createDatabase(url);
const db = connection.db;

async function main() {
  const existing = await db.execute<{ count: number }>(sql`select count(*)::int as count from users`);
  if (Number(existing[0]?.count ?? 0) !== 0) {
    throw new Error("The E2E database must be empty before seeding.");
  }

  const adminUser = await bootstrapFirstAdmin(db, { email: "admin@example.test", password });
  const { principal: admin } = await seedVerifiedFounder(db, adminUser);
  // The settings specs create their own stores for this loopback-only test account.
  await db.insert(users).values({
    email: SETTINGS_FIXTURE_OWNER_EMAIL,
    passwordHash: await hashPassword(password),
  });

  const storeA = await createDraftStore(db, admin, { name: "Store A", operationKey: randomUUID() });
  const storeB = await createDraftStore(db, admin, { name: "Store B", operationKey: randomUUID() });

  const merchantA = await acceptMerchant(admin, storeA.store.id, "merchant-a@example.test");
  const merchantB = await acceptMerchant(admin, storeB.store.id, "merchant-b@example.test");

  const coverA = await uploadMedia(db, merchantA, {
    storeId: storeA.store.id,
    kind: "store_cover",
    contentType: "image/png",
    filename: "store-a.png",
    dataBase64: coverPng,
    operationKey: randomUUID(),
  });
  const coverB = await uploadMedia(db, merchantB, {
    storeId: storeB.store.id,
    kind: "store_cover",
    contentType: "image/png",
    filename: "store-b.png",
    dataBase64: coverPng,
    operationKey: randomUUID(),
  });

  await updateStoreSettings(db, merchantA, {
    storeId: storeA.store.id,
    nameAr: "متجر أ",
    nameEn: "Store A",
    greetingAr: "أهلًا بك في متجر أ",
    greetingEn: "Welcome to Store A",
    supportPhone: "+201000000001",
    defaultLocale: "ar",
    currency: "EGP",
    coverMediaId: coverA.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await updateStoreSettings(db, merchantB, {
    storeId: storeB.store.id,
    nameAr: "متجر ب",
    nameEn: "Store B",
    greetingAr: "أهلًا بك في متجر ب",
    greetingEn: "Welcome to Store B",
    supportPhone: "+201000000002",
    defaultLocale: "ar",
    currency: "EGP",
    coverMediaId: coverB.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });

  const categoryA = await createCategory(db, merchantA, {
    storeId: storeA.store.id,
    slug: "tea",
    nameAr: "شاي",
    nameEn: "Tea",
    operationKey: randomUUID(),
  });
  const categoryB = await createCategory(db, merchantB, {
    storeId: storeB.store.id,
    slug: "tea",
    nameAr: "شاي",
    nameEn: "Tea",
    operationKey: randomUUID(),
  });

  const zoneA = await createShippingZone(db, merchantA, {
    storeId: storeA.store.id,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 3500,
    operationKey: randomUUID(),
  });
  await createShippingZone(db, merchantB, {
    storeId: storeB.store.id,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 3500,
    operationKey: randomUUID(),
  });
  // The seeded buyer fixtures select delivery groups, so Store A uses
  // area-based pricing rather than the new-store free-shipping default.
  await enableAreaShipping(db, merchantA, storeA.store.id);

  const orderProduct = await createProduct(db, merchantA, {
    storeId: storeA.store.id,
    categoryId: categoryA.id,
    slug: "order-fixture-tea",
    nameAr: "شاي طلب تجريبي",
    nameEn: "Order fixture tea",
    descriptionAr: "منتج لاختبار الطلبات",
    descriptionEn: "Product for order acceptance",
    priceMinor: 10000,
    onHand: 10,
    operationKey: randomUUID(),
  });
  await publishProduct(db, merchantA, {
    storeId: storeA.store.id,
    productId: orderProduct.id,
    expectedRevision: orderProduct.revision,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set status = 'active' where id = ${storeA.store.id}`);

  const buyer = { buyerId: randomUUID(), storeId: storeA.store.id };
  await addProductToCart(db, buyer, { productId: orderProduct.id });
  await updateCartField(db, buyer, { field: "customerName", value: "Order Buyer" });
  await updateCartField(db, buyer, { field: "customerPhone", value: "+201000000003" });
  await updateCartField(db, buyer, {
    field: "addressText",
    value: "10 Nile Street, Cairo",
  });
  await setCartZone(db, buyer, { zoneId: zoneA.id });
  const quote = await prepareCheckoutQuote(db, buyer);
  const seededOrder = await confirmCheckout(db, buyer, {
    checkoutKey: quote.checkoutKey,
    expectedVersion: quote.version,
  });

  await updateManualWalletSettings(db, merchantA, {
    storeId: storeA.store.id,
    enabled: true,
    recipientName: "Nokmel Wallet",
    recipientPhone: "01000000000",
    instructionsAr: "حوّل المبلغ ثم أرسل رقم العملية أو صورة التحويل هنا.",
    instructionsEn: "Transfer the amount, then send the reference or a screenshot here.",
    expiryHours: 24,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  const walletBuyer = { buyerId: randomUUID(), storeId: storeA.store.id };
  await addProductToCart(db, walletBuyer, { productId: orderProduct.id });
  await updateCartField(db, walletBuyer, { field: "customerName", value: "Wallet Buyer" });
  await updateCartField(db, walletBuyer, { field: "customerPhone", value: "+201000000004" });
  await updateCartField(db, walletBuyer, {
    field: "addressText",
    value: "20 Nile Street, Cairo",
  });
  await setCartZone(db, walletBuyer, { zoneId: zoneA.id });
  await setCartPaymentMethod(db, walletBuyer, { paymentMethod: "manual_wallet" });
  const walletQuote = await prepareCheckoutQuote(db, walletBuyer);
  const seededWalletOrder = await confirmCheckout(db, walletBuyer, {
    checkoutKey: walletQuote.checkoutKey,
    expectedVersion: walletQuote.version,
  });
  await recordPaymentSenderPhone(db, walletBuyer, {
    orderId: seededWalletOrder.order.id,
    senderPhone: "01100000009",
  });
  await submitManualPaymentEvidence(db, walletBuyer, {
    orderId: seededWalletOrder.order.id,
    submissionKey: `seed:${seededWalletOrder.order.id}`,
    evidence: { kind: "reference", reference: "VF-SEED-0001" },
  });

  const productMedia = await uploadMedia(db, merchantB, {
    storeId: storeB.store.id,
    kind: "product_image",
    contentType: "image/png",
    filename: "b-tea.png",
    dataBase64: productPng,
    operationKey: randomUUID(),
  });
  const productB = await createProduct(db, merchantB, {
    storeId: storeB.store.id,
    categoryId: categoryB.id,
    slug: "b-tea",
    nameAr: "شاي المتجر ب",
    nameEn: "Store B Tea",
    descriptionAr: "منتج من المتجر ب",
    descriptionEn: "A product from Store B",
    priceMinor: 9500,
    onHand: 6,
    imageMediaId: productMedia.id,
    operationKey: randomUUID(),
  });
  await publishProduct(db, merchantB, {
    storeId: storeB.store.id,
    productId: productB.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });

  // Store C — a brand-new draft store with no catalog, no bots and no orders.
  // The home shows the setup path starting with the identity step.
  const storeC = await createDraftStore(db, admin, { name: "Store C", operationKey: randomUUID() });
  await acceptMerchant(admin, storeC.store.id, "merchant-c@example.test");

  // Store D — active, with one COD order and one wallet transfer awaiting
  // review. The home shows the attention cards with real counts.
  const storeD = await createDraftStore(db, admin, { name: "Store D", operationKey: randomUUID() });
  const merchantD = await acceptMerchant(admin, storeD.store.id, "merchant-d@example.test");
  await updateStoreSettings(db, merchantD, {
    storeId: storeD.store.id,
    nameAr: "متجر د",
    nameEn: "Store D",
    greetingAr: "أهلًا بك في متجر د",
    greetingEn: "Welcome to Store D",
    supportPhone: "+201000000005",
    defaultLocale: "ar",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  const categoryD = await createCategory(db, merchantD, {
    storeId: storeD.store.id,
    slug: "d-tea",
    nameAr: "شاي",
    nameEn: "Tea",
    operationKey: randomUUID(),
  });
  const zoneD = await createShippingZone(db, merchantD, {
    storeId: storeD.store.id,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 3500,
    operationKey: randomUUID(),
  });
  await enableAreaShipping(db, merchantD, storeD.store.id);
  const productD = await createProduct(db, merchantD, {
    storeId: storeD.store.id,
    categoryId: categoryD.id,
    slug: "d-tea",
    nameAr: "شاي المتجر د",
    nameEn: "Store D Tea",
    descriptionAr: "منتج لاختبار الطلبات",
    descriptionEn: "Product for order acceptance",
    priceMinor: 10000,
    onHand: 10,
    operationKey: randomUUID(),
  });
  await publishProduct(db, merchantD, {
    storeId: storeD.store.id,
    productId: productD.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set status = 'active' where id = ${storeD.store.id}`);
  await updateManualWalletSettings(db, merchantD, {
    storeId: storeD.store.id,
    enabled: true,
    recipientName: "Nokmel Wallet D",
    recipientPhone: "01000000001",
    instructionsAr: "حوّل المبلغ ثم أرسل رقم العملية أو صورة التحويل هنا.",
    instructionsEn: "Transfer the amount, then send the reference or a screenshot here.",
    expiryHours: 24,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });

  const dCodBuyer = { buyerId: randomUUID(), storeId: storeD.store.id };
  await addProductToCart(db, dCodBuyer, { productId: productD.id });
  await updateCartField(db, dCodBuyer, { field: "customerName", value: "Store D COD Buyer" });
  await updateCartField(db, dCodBuyer, { field: "customerPhone", value: "+201000000006" });
  await updateCartField(db, dCodBuyer, {
    field: "addressText",
    value: "5 Nile Street, Cairo",
  });
  await setCartZone(db, dCodBuyer, { zoneId: zoneD.id });
  await setCartPaymentMethod(db, dCodBuyer, { paymentMethod: "cod" });
  const dCodQuote = await prepareCheckoutQuote(db, dCodBuyer);
  const seededDCodOrder = await confirmCheckout(db, dCodBuyer, {
    checkoutKey: dCodQuote.checkoutKey,
    expectedVersion: dCodQuote.version,
  });

  const dWalletBuyer = { buyerId: randomUUID(), storeId: storeD.store.id };
  await addProductToCart(db, dWalletBuyer, { productId: productD.id });
  await updateCartField(db, dWalletBuyer, { field: "customerName", value: "Store D Wallet Buyer" });
  await updateCartField(db, dWalletBuyer, { field: "customerPhone", value: "+201000000007" });
  await updateCartField(db, dWalletBuyer, {
    field: "addressText",
    value: "6 Nile Street, Cairo",
  });
  await setCartZone(db, dWalletBuyer, { zoneId: zoneD.id });
  await setCartPaymentMethod(db, dWalletBuyer, { paymentMethod: "manual_wallet" });
  const dWalletQuote = await prepareCheckoutQuote(db, dWalletBuyer);
  const seededDWalletOrder = await confirmCheckout(db, dWalletBuyer, {
    checkoutKey: dWalletQuote.checkoutKey,
    expectedVersion: dWalletQuote.version,
  });
  await recordPaymentSenderPhone(db, dWalletBuyer, {
    orderId: seededDWalletOrder.order.id,
    senderPhone: "01100000008",
  });
  await submitManualPaymentEvidence(db, dWalletBuyer, {
    orderId: seededDWalletOrder.order.id,
    submissionKey: `seed:${seededDWalletOrder.order.id}`,
    evidence: { kind: "reference", reference: "VF-SEED-0002" },
  });

  // Store E — active with no catalog and no orders. The home shows the
  // nearest action instead of zero panels.
  const storeE = await createDraftStore(db, admin, { name: "Store E", operationKey: randomUUID() });
  const merchantE = await acceptMerchant(admin, storeE.store.id, "merchant-e@example.test");
  await updateStoreSettings(db, merchantE, {
    storeId: storeE.store.id,
    nameAr: "متجر هـ",
    nameEn: "Store E",
    greetingAr: "أهلًا بك في متجر هـ",
    greetingEn: "Welcome to Store E",
    supportPhone: "+201000000008",
    defaultLocale: "ar",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set status = 'active' where id = ${storeE.store.id}`);

  // Store F — active with one COD order taken through collection and nothing
  // waiting on the merchant. The home shows the calm state, not onboarding.
  const storeF = await createDraftStore(db, admin, { name: "Store F", operationKey: randomUUID() });
  const merchantF = await acceptMerchant(admin, storeF.store.id, "merchant-f@example.test");
  await updateStoreSettings(db, merchantF, {
    storeId: storeF.store.id,
    nameAr: "متجر و",
    nameEn: "Store F",
    greetingAr: "أهلًا بك في متجر و",
    greetingEn: "Welcome to Store F",
    supportPhone: "+201000000009",
    defaultLocale: "ar",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  const categoryF = await createCategory(db, merchantF, {
    storeId: storeF.store.id,
    slug: "f-tea",
    nameAr: "شاي",
    nameEn: "Tea",
    operationKey: randomUUID(),
  });
  const zoneF = await createShippingZone(db, merchantF, {
    storeId: storeF.store.id,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 3500,
    operationKey: randomUUID(),
  });
  await enableAreaShipping(db, merchantF, storeF.store.id);
  const productF = await createProduct(db, merchantF, {
    storeId: storeF.store.id,
    categoryId: categoryF.id,
    slug: "f-tea",
    nameAr: "شاي المتجر و",
    nameEn: "Store F Tea",
    descriptionAr: "منتج لاختبار الطلبات المكتملة",
    descriptionEn: "Product for completed orders",
    priceMinor: 10000,
    onHand: 10,
    operationKey: randomUUID(),
  });
  await publishProduct(db, merchantF, {
    storeId: storeF.store.id,
    productId: productF.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set status = 'active' where id = ${storeF.store.id}`);
  const fBuyer = { buyerId: randomUUID(), storeId: storeF.store.id };
  await addProductToCart(db, fBuyer, { productId: productF.id });
  await updateCartField(db, fBuyer, { field: "customerName", value: "Store F Buyer" });
  await updateCartField(db, fBuyer, { field: "customerPhone", value: "+201000000010" });
  await updateCartField(db, fBuyer, { field: "addressText", value: "7 Nile Street, Cairo" });
  await setCartZone(db, fBuyer, { zoneId: zoneF.id });
  await setCartPaymentMethod(db, fBuyer, { paymentMethod: "cod" });
  const fQuote = await prepareCheckoutQuote(db, fBuyer);
  const fOrder = await confirmCheckout(db, fBuyer, {
    checkoutKey: fQuote.checkoutKey,
    expectedVersion: fQuote.version,
  });
  let fRevision = fOrder.order.revision;
  for (const command of ["accept", "prepare", "ship", "deliver", "collect"] as const) {
    const result = await executeOrderCommand(db, merchantF, {
      storeId: storeF.store.id,
      orderId: fOrder.order.id,
      source: "merchant_dashboard",
      operationKey: randomUUID(),
      expectedVersion: fRevision,
      command,
      ...(command === "ship" ? { carrier: "Synthetic Courier", trackingNumber: "TRK-F-0001" } : {}),
    });
    fRevision = result.order.revision;
  }

  // Store G — draft store with a storefront language and no cover, no support
  // phone and no catalog. CATALOG-01 uses it for the empty preview and the
  // hidden support row; the empty phone is synthetic legacy data, not a state
  // the settings form allows a merchant to save.
  const storeG = await createDraftStore(db, admin, { name: "Store G", operationKey: randomUUID() });
  const merchantG = await acceptMerchant(admin, storeG.store.id, "merchant-g@example.test");
  await updateStoreSettings(db, merchantG, {
    storeId: storeG.store.id,
    nameAr: "متجر ز",
    nameEn: "Store G",
    greetingAr: "أهلًا بك في متجر ز",
    greetingEn: "Welcome to Store G",
    supportPhone: "+201000000011",
    defaultLocale: "en",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set support_phone = '' where id = ${storeG.store.id}`);

  // Store H — active with identity but no categories or products. CATALOG-01
  // uses it for the full add-category → return-to-draft journey without
  // touching stores used by the shell and settings suites.
  const storeH = await createDraftStore(db, admin, { name: "Store H", operationKey: randomUUID() });
  const merchantH = await acceptMerchant(admin, storeH.store.id, "merchant-h@example.test");
  await updateStoreSettings(db, merchantH, {
    storeId: storeH.store.id,
    nameAr: "متجر ح",
    nameEn: "Store H",
    greetingAr: "أهلًا بك في متجر ح",
    greetingEn: "Welcome to Store H",
    supportPhone: "+201000000012",
    defaultLocale: "ar",
    currency: "EGP",
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await db.execute(sql`update stores set status = 'active' where id = ${storeH.store.id}`);

  process.stdout.write(
    JSON.stringify({
      stores: { a: storeA.store.id, b: storeB.store.id, c: storeC.store.id, d: storeD.store.id, e: storeE.store.id, f: storeF.store.id, g: storeG.store.id, h: storeH.store.id },
      categories: { a: categoryA.id, b: categoryB.id, d: categoryD.id },
      orders: {
        a: seededOrder.order.id,
        wallet: seededWalletOrder.order.id,
        dCod: seededDCodOrder.order.id,
        dWallet: seededDWalletOrder.order.id,
      },
      seeded: true,
    }) + "\n",
  );
}

async function acceptMerchant(admin: Principal, storeId: string, email: string): Promise<Principal> {
  const invitation = await issueInvitation(db, admin, {
    storeId,
    email,
    role: "owner",
    ttlHours: 72,
    operationKey: randomUUID(),
  });
  if (!invitation.token) throw new Error("Expected a fresh invitation token.");
  const { token, verificationCode } = invitation;
  const accepted = await acceptInvitation(db, { token, verificationCode, password });
  const principal = await authenticateSession(db, accepted.session.sessionToken);
  if (!principal) throw new Error("Expected an authenticated merchant.");
  return principal;
}

main()
  .catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "seed failed"}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await connection.close();
  });
