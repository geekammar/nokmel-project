import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { createDatabase } from "../src/db/create-database";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../src/modules/identity";
import {
  createCategory,
  createProduct,
  publishProduct,
} from "../src/modules/catalog";
import { uploadMedia } from "../src/modules/media";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  issueInvitation,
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

const connection = createDatabase(url);
const db = connection.db;

async function main() {
  const existing = await db.execute<{ count: number }>(sql`select count(*)::int as count from users`);
  if (Number(existing[0]?.count ?? 0) !== 0) {
    throw new Error("The E2E database must be empty before seeding.");
  }

  const adminUser = await bootstrapFirstAdmin(db, { email: "admin@example.test", password });
  const admin: Principal = {
    userId: adminUser.id,
    email: adminUser.email,
    isPlatformAdmin: true,
    sessionId: randomUUID(),
    csrfTokenHash: "0".repeat(64),
    sessionExpiresAt: new Date(Date.now() + 60_000),
  };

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

  process.stdout.write(
    JSON.stringify({
      stores: { a: storeA.store.id, b: storeB.store.id },
      categories: { a: categoryA.id, b: categoryB.id },
      orders: { a: seededOrder.order.id, wallet: seededWalletOrder.order.id },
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
  const accepted = await acceptInvitation(db, { token: invitation.token, password });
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
