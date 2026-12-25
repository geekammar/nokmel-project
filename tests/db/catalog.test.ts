import { randomUUID } from "node:crypto";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { Database } from "../../src/db/types";
import { categories, inventory, mediaAssets, mediaBlobs, memberships, operationKeys, products, stores } from "../../src/db/schema";
import {
  authenticateSession,
  bootstrapFirstAdmin,
  type Principal,
} from "../../src/modules/identity";
import {
  archiveProduct,
  createCategory,
  createProduct,
  getBuyerCatalog,
  getBuyerCategory,
  getCategoryEditStatus,
  getCategoryCreationReceipt,
  listBuyerCategories,
  listCategories,
  moveCategory,
  getBuyerProduct,
  getMerchantProduct,
  listMerchantProducts,
  publishProduct,
  updateCategory,
  updateProduct,
} from "../../src/modules/catalog";
import {
  lockStockForSkus,
} from "../../src/modules/inventory";
import {
  readMediaForViewer,
  uploadMedia,
} from "../../src/modules/media";
import {
  acceptInvitation,
  createDraftStore,
  createShippingZone,
  getStoreSettings,
  issueInvitation,
  listEnabledShippingZones,
  listShippingZones,
  updateShippingZone,
  updateStoreSettings,
} from "../../src/modules/stores";
import { switchPricingMode } from "./shipping-settings";
import { previewAvailability } from "../../src/app/[locale]/app/stores/[storeId]/preview/availability";
import {
  createDisposableDatabase,
  openDatabase,
  truncateIdentityTables,
  type DisposableDatabase,
} from "./support";
import { MEDIA_MAX_BYTES, PRODUCT_IMAGE_LIMIT } from "../../src/shared/media";

const PASSWORD = "correct horse battery staple";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
).toString("base64");

let disposable: DisposableDatabase;
let db: Database;
let close: () => Promise<void>;
const previousMode = process.env.MEDIA_UPLOAD_MODE;
const previousApproval = process.env.MEDIA_STAGING_APPROVED;

beforeAll(async () => {
  process.env.MEDIA_UPLOAD_MODE = "database-staging";
  process.env.MEDIA_STAGING_APPROVED = "true";
  disposable = await createDisposableDatabase("catalog");
  const connection = openDatabase(disposable.url);
  db = connection.db;
  close = connection.close;
});

afterAll(async () => {
  process.env.MEDIA_UPLOAD_MODE = previousMode;
  process.env.MEDIA_STAGING_APPROVED = previousApproval;
  await close();
  await disposable.drop();
});

beforeEach(async () => {
  await truncateIdentityTables(db);
});
afterEach(() => vi.unstubAllEnvs());

async function adminPrincipal() {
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

async function setupStore(
  merchant: Principal,
  storeId: string,
  suffix: string,
  coverMediaId: string | null = null,
) {
  return updateStoreSettings(db, merchant, {
    storeId,
    nameAr: `متجر ${suffix}`,
    nameEn: `Store ${suffix}`,
    greetingAr: `مرحبًا من ${suffix}`,
    greetingEn: `Welcome from ${suffix}`,
    supportPhone: "+201000000001",
    defaultLocale: "ar",
    currency: "EGP",
    coverMediaId,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
}

async function categoryFor(merchant: Principal, storeId: string) {
  return createCategory(db, merchant, {
    storeId,
    slug: "tea",
    nameAr: "شاي",
    nameEn: "Tea",
    enabled: true,
    operationKey: randomUUID(),
  });
}

async function productFor(
  merchant: Principal,
  storeId: string,
  categoryId: string,
  slug = "classic-tea",
  imageMediaId: string | null = null,
) {
  return createProduct(db, merchant, {
    storeId,
    categoryId,
    slug,
    nameAr: "شاي كلاسيك",
    nameEn: "Classic tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 12500,
    onHand: 4,
    imageMediaId,
    operationKey: randomUUID(),
  });
}

async function twoTenants() {
  const admin = await adminPrincipal();
  const storeA = await createDraftStore(db, admin, { name: "A", operationKey: randomUUID() });
  const storeB = await createDraftStore(db, admin, { name: "B", operationKey: randomUUID() });
  const merchantA = await merchantFor(admin, storeA.store.id, "a@example.com");
  const merchantB = await merchantFor(admin, storeB.store.id, "b@example.com");
  await setupStore(merchantA, storeA.store.id, "A");
  await setupStore(merchantB, storeB.store.id, "B");
  const categoryA = await categoryFor(merchantA, storeA.store.id);
  const categoryB = await categoryFor(merchantB, storeB.store.id);
  return { admin, storeA: storeA.store.id, storeB: storeB.store.id, merchantA, merchantB, categoryA, categoryB };
}

test("same product slugs are scoped per store and drafts never enter the buyer projection", async () => {
  const { storeA, storeB, merchantA, merchantB, categoryA, categoryB } = await twoTenants();
  const publishedA = await productFor(merchantA, storeA, categoryA.id);
  const draftA = await productFor(merchantA, storeA, categoryA.id, "draft-tea");
  const publishedB = await productFor(merchantB, storeB, categoryB.id);

  expect(publishedA.slug).toBe(publishedB.slug);
  expect(publishedA.id).not.toBe(publishedB.id);
  await publishProduct(db, merchantA, {
    storeId: storeA,
    productId: publishedA.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await publishProduct(db, merchantB, {
    storeId: storeB,
    productId: publishedB.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });

  const catalogA = await getBuyerCatalog(db, storeA, { locale: "en" });
  const catalogB = await getBuyerCatalog(db, storeB, { locale: "ar" });
  expect(catalogA.items.map((item) => item.id)).toEqual([publishedA.id]);
  expect(catalogB.items.map((item) => item.id)).toEqual([publishedB.id]);
  expect(catalogA.items[0]?.name).toBe("Classic tea");
  expect(catalogB.items[0]?.name).toBe("شاي كلاسيك");
  expect(catalogA.items.some((item) => item.id === draftA.id)).toBe(false);
});

test("disabled categories hide published products until re-enabled", async () => {
  const { storeA, merchantA, categoryA } = await twoTenants();
  const product = await productFor(merchantA, storeA, categoryA.id);
  await publishProduct(db, merchantA, {
    storeId: storeA,
    productId: product.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  expect((await getBuyerCatalog(db, storeA, { locale: "en" })).items).toHaveLength(1);

  await updateCategory(db, merchantA, {
    storeId: storeA,
    categoryId: categoryA.id,
    slug: categoryA.slug,
    nameAr: categoryA.nameAr,
    nameEn: categoryA.nameEn,
    enabled: false,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  expect((await getBuyerCatalog(db, storeA, { locale: "en" })).items).toHaveLength(0);

  await updateCategory(db, merchantA, {
    storeId: storeA,
    categoryId: categoryA.id,
    slug: categoryA.slug,
    nameAr: categoryA.nameAr,
    nameEn: categoryA.nameEn,
    enabled: true,
    expectedRevision: 1,
    operationKey: randomUUID(),
  });
  expect((await getBuyerCatalog(db, storeA, { locale: "en" })).items).toHaveLength(1);
});

test("a sale-paused product with positive stock stays distinct from a genuine out-of-stock item in the buyer preview", async () => {
  const { storeA, merchantA, categoryA } = await twoTenants();
  const paused = await createProduct(db, merchantA, {
    storeId: storeA,
    categoryId: categoryA.id,
    slug: "paused-tea",
    nameAr: "شاي مؤقت",
    nameEn: "Paused tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 9000,
    onHand: 5,
    saleEnabled: false,
    operationKey: randomUUID(),
  });
  const exhausted = await createProduct(db, merchantA, {
    storeId: storeA,
    categoryId: categoryA.id,
    slug: "empty-tea",
    nameAr: "شاي نفد",
    nameEn: "Empty tea",
    descriptionAr: "وصف",
    descriptionEn: "Description",
    priceMinor: 9000,
    onHand: 0,
    operationKey: randomUUID(),
  });
  for (const product of [paused, exhausted]) {
    await publishProduct(db, merchantA, {
      storeId: storeA,
      productId: product.id,
      expectedRevision: 0,
      operationKey: randomUUID(),
    });
  }

  const catalog = await getBuyerCatalog(db, storeA, { locale: "en" });
  const pausedItem = catalog.items.find((item) => item.id === paused.id);
  const exhaustedItem = catalog.items.find((item) => item.id === exhausted.id);
  // The catalog projection itself is unchanged: both are unavailable to buy,
  // but a sale-paused product is not reported as out of stock by the preview.
  expect(pausedItem).toMatchObject({ saleEnabled: false, inStock: false });
  expect(exhaustedItem).toMatchObject({ saleEnabled: true, inStock: false });
  expect(previewAvailability(pausedItem!)).toBe("notForSale");
  expect(previewAvailability(exhaustedItem!)).toBe("outOfStock");
});

test("foreign stores, categories and private media are denied", async () => {
  const { storeA, storeB, merchantA, merchantB, categoryA } = await twoTenants();
  const product = await productFor(merchantA, storeA, categoryA.id);
  const media = await uploadMedia(db, merchantA, {
    storeId: storeA,
    kind: "product_image",
    contentType: "image/png",
    filename: "product.png",
    dataBase64: PNG,
    operationKey: randomUUID(),
  });

  await expect(
    updateProduct(db, merchantB, {
      storeId: storeA,
      productId: product.id,
      categoryId: categoryA.id,
      slug: product.slug,
      nameAr: product.nameAr,
      nameEn: product.nameEn,
      descriptionAr: product.descriptionAr,
      descriptionEn: product.descriptionEn,
      priceMinor: 1,
      onHand: 1,
      expectedRevision: 0,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "forbidden" });

  await expect(
    createProduct(db, merchantB, {
      storeId: storeB,
      categoryId: categoryA.id,
      slug: "foreign-category",
      nameAr: "شاي",
      nameEn: "Tea",
      priceMinor: 100,
      onHand: 1,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "invalid_input", field: "categoryId" });

  await expect(
    updateStoreSettings(db, merchantB, {
      storeId: storeA,
      nameAr: "x",
      nameEn: "x",
      greetingAr: "x",
      greetingEn: "x",
      supportPhone: "+201000000001",
      defaultLocale: "ar",
      currency: "EGP",
      expectedRevision: 1,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "forbidden" });

  await expect(readMediaForViewer(db, null, media.id)).rejects.toMatchObject({ code: "forbidden" });
  await expect(readMediaForViewer(db, merchantB, media.id)).rejects.toMatchObject({ code: "forbidden" });
});

test("stale revisions and invalid price, slug and stock are rejected", async () => {
  const { storeA, merchantA, categoryA } = await twoTenants();
  const product = await productFor(merchantA, storeA, categoryA.id);

  const updated = await updateProduct(db, merchantA, {
    storeId: storeA,
    productId: product.id,
    categoryId: categoryA.id,
    slug: product.slug,
    nameAr: "شاي محدث",
    nameEn: "Updated tea",
    descriptionAr: product.descriptionAr,
    descriptionEn: product.descriptionEn,
    priceMinor: 15000,
    onHand: 9,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  expect(updated.revision).toBe(1);
  expect(updated.priceMinor).toBe(15000);
  expect(updated.onHand).toBe(9);

  await expect(
    updateProduct(db, merchantA, {
      storeId: storeA,
      productId: product.id,
      categoryId: categoryA.id,
      slug: product.slug,
      nameAr: product.nameAr,
      nameEn: product.nameEn,
      priceMinor: 16000,
      onHand: 9,
      expectedRevision: 0,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "stale_revision" });

  for (const bad of [
    { priceMinor: -1, onHand: 1, slug: "fine-slug" },
    { priceMinor: 100, onHand: -1, slug: "fine-slug" },
    { priceMinor: 100, onHand: 1, slug: "Bad Slug" },
  ]) {
    await expect(
      updateProduct(db, merchantA, {
        storeId: storeA,
        productId: product.id,
        categoryId: categoryA.id,
        slug: bad.slug,
        nameAr: product.nameAr,
        nameEn: product.nameEn,
        priceMinor: bad.priceMinor,
        onHand: bad.onHand,
        expectedRevision: 1,
        operationKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "invalid_input" });
  }

  await expect(
    updateStoreSettings(db, merchantA, {
      storeId: storeA,
      nameAr: "متجر أ",
      nameEn: "Store A",
      greetingAr: "مرحبًا",
      greetingEn: "Welcome",
      supportPhone: "+201000000001",
      defaultLocale: "ar",
      currency: "EGP",
      expectedRevision: 0,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "stale_revision" });
});

function optInSyntheticMedia(storeId: string) {
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
  vi.stubEnv("NOKMEL_STAGING_MEDIA_STORE_ID", storeId);
}

test("protected Staging media only writes for the opted-in store and retains private access", async () => {
  const { storeA, storeB, merchantA, merchantB } = await twoTenants();
  const image = { kind: "product_image", contentType: "image/png", filename: "synthetic.png", dataBase64: PNG };
  optInSyntheticMedia(storeA);

  const saved = await uploadMedia(db, merchantA, { ...image, storeId: storeA, operationKey: randomUUID() });
  await expect(uploadMedia(db, merchantB, { ...image, storeId: storeB, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "upload_disabled" });
  await expect(uploadMedia(db, merchantB, { ...image, storeId: storeA, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "forbidden" });
  await db.insert(memberships).values({
    storeId: storeA, userId: merchantB.userId, role: "member", status: "revoked", revokedAt: new Date(),
  });
  await expect(uploadMedia(db, merchantB, { ...image, storeId: storeA, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "membership_revoked" });
  expect((await db.select().from(mediaAssets)).map(row => row.storeId)).toEqual([storeA]);
  expect((await db.select().from(mediaBlobs)).map(row => row.storeId)).toEqual([storeA]);
  expect((await readMediaForViewer(db, merchantA, saved.id)).bytes.equals(Buffer.from(PNG, "base64"))).toBe(true);
  await expect(readMediaForViewer(db, null, saved.id)).rejects.toMatchObject({ code: "forbidden" });
});

test("protected Staging media quota counts unattached assets and serializes concurrent distinct keys", async () => {
  const { storeA, storeB, merchantA, merchantB } = await twoTenants();
  const image = { kind: "store_cover" as const, contentType: "image/png", filename: "synthetic.png", dataBase64: PNG };
  optInSyntheticMedia(storeA);
  const old = await uploadMedia(db, merchantA, { ...image, storeId: storeA, operationKey: randomUUID() });
  await db.insert(mediaAssets).values(Array.from({ length: 30 }, (_, index) => ({
    storeId: storeA, ownerUserId: merchantA.userId, kind: "product_image" as const,
    contentType: "image/png", byteSize: 1, originalName: `synthetic-orphan-${index}.png`,
  })));
  const a = { ...image, storeId: storeA, operationKey: randomUUID() };
  const b = { ...image, storeId: storeA, operationKey: randomUUID() };
  const results = await Promise.allSettled([uploadMedia(db, merchantA, a), uploadMedia(db, merchantA, b)]);
  const success = results.findIndex(result => result.status === "fulfilled");
  const rejected = results.find(result => result.status === "rejected");
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(rejected).toMatchObject({ reason: { code: "media_quota_reached" } });
  expect(await uploadMedia(db, merchantA, [a, b][success])).toMatchObject({ replayed: true, storeId: storeA });
  expect(await db.select().from(mediaAssets).where(eq(mediaAssets.storeId, storeA))).toHaveLength(32);
  expect(await db.select().from(mediaBlobs).where(eq(mediaBlobs.storeId, storeA))).toHaveLength(2);
  expect(await readMediaForViewer(db, merchantA, old.id)).toMatchObject({ id: old.id });

  // Verify the independent byte ceiling using only synthetic metadata (no big blobs).
  optInSyntheticMedia(storeB);
  await db.insert(mediaAssets).values(Array.from({ length: 5 }, (_, index) => ({
    storeId: storeB, ownerUserId: merchantB.userId, kind: "product_image" as const,
    contentType: "image/png", byteSize: index === 4 ? 1_999_950 : 2_000_000,
    originalName: `synthetic-byte-budget-${index}.png`,
  })));
  await expect(uploadMedia(db, merchantB, { ...image, storeId: storeB, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "media_quota_reached" });
  expect(await db.select().from(mediaBlobs).where(eq(mediaBlobs.storeId, storeB))).toHaveLength(0);
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", undefined);
  await expect(uploadMedia(db, merchantB, { ...image, storeId: storeB, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "upload_disabled" });
  expect(await db.select().from(mediaBlobs).where(eq(mediaBlobs.storeId, storeB))).toHaveLength(0);
  vi.stubEnv("NOKMEL_STAGING_MEDIA_STORE_ID", undefined);
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", undefined);
  expect(await uploadMedia(db, merchantB, { ...image, storeId: storeB, operationKey: randomUUID() }))
    .toMatchObject({ storeId: storeB, replayed: false });
});

test("production pilot serializes the storage cap, replays receipts and preserves tenant isolation", async () => {
  const { admin, storeA, storeB, merchantA, merchantB } = await twoTenants();
  const image = { kind: "store_cover", contentType: "image/png", filename: "pilot.png", dataBase64: PNG };
  for (const [key, value] of Object.entries({
    NODE_ENV: "production",
    NOKMEL_DEPLOYMENT_ENV: "production",
    NOKMEL_STAGING_ACCESS_ENABLED: "false",
    NOKMEL_STAGING_MEDIA_STORE_ID: undefined,
    MEDIA_STAGING_APPROVED: "false",
    MEDIA_UPLOAD_MODE: "database-production-pilot",
    MEDIA_PRODUCTION_PILOT_APPROVED: "true",
    RENDER_SERVICE_ID: "srv-pilot123",
    NOKMEL_PRODUCTION_MEDIA_SERVICE_ID: "srv-pilot123",
    NOKMEL_PRODUCTION_MEDIA_STORE_IDS: storeA,
  })) vi.stubEnv(key, value);
  await expect(uploadMedia(db, merchantB, { ...image, storeId: storeB, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "upload_disabled" });
  await expect(uploadMedia(db, merchantB, { ...image, storeId: storeA, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "forbidden" });
  await db.insert(mediaAssets).values(Array.from({ length: 199 }, (_, index) => ({
    storeId: storeA, ownerUserId: merchantA.userId, kind: "product_image" as const,
    contentType: "image/png", byteSize: 1, originalName: `pilot-orphan-${index}.png`,
  })));
  const requests = [randomUUID(), randomUUID()].map(operationKey => ({ ...image, storeId: storeA, operationKey }));
  const results = await Promise.allSettled(requests.map(input => uploadMedia(db, merchantA, input)));
  const winner = results.findIndex(result => result.status === "fulfilled");
  expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
  expect(results.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "media_quota_reached" } });
  const receipt = await uploadMedia(db, merchantA, requests[winner]);
  expect(receipt).toMatchObject({ replayed: true, visibility: "private" });
  expect((await readMediaForViewer(db, merchantA, receipt.id)).bytes.equals(Buffer.from(PNG, "base64"))).toBe(true);
  await expect(readMediaForViewer(db, merchantB, receipt.id)).rejects.toMatchObject({ code: "forbidden" });
  // Rotating the allowlist cannot reset the database-wide budget. Stub only
  // metadata to test the byte quota without storing large binary fixtures.
  vi.stubEnv("NOKMEL_PRODUCTION_MEDIA_STORE_IDS", storeB);
  await db.insert(mediaAssets).values(Array.from({ length: 25 }, (_, index) => ({
    storeId: storeB, ownerUserId: merchantB.userId, kind: "product_image" as const,
    contentType: "image/png", byteSize: 2_000_000, originalName: `pilot-byte-budget-${index}.png`,
  })));
  await expect(uploadMedia(db, merchantB, { ...image, storeId: storeB, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "media_quota_reached" });
  await db.update(mediaAssets).set({ byteSize: 1 }).where(eq(mediaAssets.storeId, storeB));
  await db.update(mediaAssets).set({ byteSize: 1_000_000 }).where(eq(mediaAssets.storeId, storeA));
  await expect(uploadMedia(db, merchantB, { ...image, storeId: storeB, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "media_quota_reached" });
  // Total asset count cap (600) blocks a store well below its per-store caps.
  await db.update(mediaAssets).set({ byteSize: 1 });
  const storeC = (await createDraftStore(db, admin, { name: "C", operationKey: randomUUID() })).store.id;
  await db.insert(mediaAssets).values(Array.from({ length: 375 }, (_, index) => ({
    storeId: storeC, ownerUserId: merchantA.userId, kind: "product_image" as const,
    contentType: "image/png", byteSize: 1, originalName: `pilot-total-c-${index}.png`,
  })));
  await expect(uploadMedia(db, merchantB, { ...image, storeId: storeB, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "media_quota_reached" });
  expect(await db.select().from(mediaBlobs).where(eq(mediaBlobs.storeId, storeB))).toHaveLength(0);
});

test("product media is private before publish, public after publish and private after archive", async () => {
  const { storeA, merchantA, categoryA } = await twoTenants();
  const media = await uploadMedia(db, merchantA, {
    storeId: storeA,
    kind: "product_image",
    contentType: "image/png",
    filename: "product.png",
    dataBase64: PNG,
    operationKey: randomUUID(),
  });
  const product = await productFor(merchantA, storeA, categoryA.id, "media-tea", media.id);

  await expect(readMediaForViewer(db, null, media.id)).rejects.toMatchObject({ code: "forbidden" });
  const [beforePublish] = await db.select().from(mediaAssets).where(eq(mediaAssets.id, media.id));
  expect(beforePublish.visibility).toBe("private");

  await publishProduct(db, merchantA, {
    storeId: storeA,
    productId: product.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  await expect(readMediaForViewer(db, null, media.id)).rejects.toMatchObject({ code: "forbidden" });
  expect((await readMediaForViewer(db, merchantA, media.id)).bytes).toEqual(Buffer.from(PNG, "base64"));
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeA));
  const publishedMedia = await readMediaForViewer(db, null, media.id);
  expect(publishedMedia.visibility).toBe("public");
  expect(publishedMedia.bytes.equals(Buffer.from(PNG, "base64"))).toBe(true);

  await archiveProduct(db, merchantA, {
    storeId: storeA,
    productId: product.id,
    expectedRevision: 1,
    operationKey: randomUUID(),
  });
  await expect(readMediaForViewer(db, null, media.id)).rejects.toMatchObject({ code: "forbidden" });
  expect((await readMediaForViewer(db, merchantA, media.id)).visibility).toBe("private");

  await expect(
    uploadMedia(db, merchantA, {
      storeId: storeA,
      kind: "product_image",
      contentType: "image/jpeg",
      filename: "fake.jpg",
      dataBase64: PNG,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "media_invalid" });
});

test("gallery attachments reject overflow and foreign assets without changing the saved slots", async () => {
  const { storeA, storeB, merchantA, merchantB, categoryA } = await twoTenants();
  const image = { kind: "product_image", contentType: "image/png", filename: "product.png", dataBase64: PNG };
  const first = await uploadMedia(db, merchantA, { ...image, storeId: storeA, operationKey: randomUUID() });
  const second = await uploadMedia(db, merchantA, { ...image, storeId: storeA, operationKey: randomUUID() });
  const foreign = await uploadMedia(db, merchantB, { ...image, storeId: storeB, operationKey: randomUUID() });
  await expect(uploadMedia(db, merchantA, {
    ...image, storeId: storeA, operationKey: randomUUID(), dataBase64: Buffer.alloc(MEDIA_MAX_BYTES + 1).toString("base64"),
  })).rejects.toMatchObject({ code: "media_invalid", field: "file" });

  const product = await productFor(merchantA, storeA, categoryA.id, "gallery", first.id);
  const edit = {
    storeId: storeA, productId: product.id, expectedRevision: product.revision,
    categoryId: categoryA.id, slug: product.slug, nameAr: product.nameAr, nameEn: product.nameEn,
    priceMinor: product.priceMinor, onHand: product.onHand,
  };
  for (const imageMediaIds of [
    Array.from({ length: PRODUCT_IMAGE_LIMIT + 1 }, () => randomUUID()),
    [first.id, first.id],
    [second.id, foreign.id],
  ]) {
    await expect(updateProduct(db, merchantA, {
      ...edit, imageMediaIds, operationKey: randomUUID(),
    })).rejects.toMatchObject({ code: "invalid_input", field: "imageMediaIds" });
    expect((await getMerchantProduct(db, merchantA, storeA, product.id)).product)
      .toMatchObject({ revision: product.revision, imageMediaIds: [first.id], imageMediaId: first.id });
  }
  await updateProduct(db, merchantA, {
    ...edit, imageMediaIds: [second.id, first.id], operationKey: randomUUID(),
  });
  expect((await getMerchantProduct(db, merchantA, storeA, product.id)).product)
    .toMatchObject({ imageMediaIds: [second.id, first.id], imageMediaId: second.id });
  await publishProduct(db, merchantA, {
    storeId: storeA, productId: product.id, expectedRevision: product.revision + 1, operationKey: randomUUID(),
  });
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeA));
  expect(await getBuyerProduct(db, storeA, { locale: "en", productId: product.id }))
    .toMatchObject({ imageMediaIds: [second.id, first.id], imageMediaId: second.id });
});

test("write retries replay the same product rows", async () => {
  const { storeA, merchantA, categoryA } = await twoTenants();
  const createKey = randomUUID();
  const first = await createProduct(db, merchantA, {
    storeId: storeA,
    categoryId: categoryA.id,
    slug: "retry-tea",
    nameAr: "شاي",
    nameEn: "Tea",
    priceMinor: 1000,
    onHand: 2,
    operationKey: createKey,
  });
  const replay = await createProduct(db, merchantA, {
    storeId: storeA,
    categoryId: categoryA.id,
    slug: "retry-tea",
    nameAr: "شاي",
    nameEn: "Tea",
    priceMinor: 1000,
    onHand: 2,
    operationKey: createKey,
  });
  expect(replay.replayed).toBe(true);
  expect(replay.id).toBe(first.id);

  const publishKey = randomUUID();
  const published = await publishProduct(db, merchantA, {
    storeId: storeA,
    productId: first.id,
    expectedRevision: 0,
    operationKey: publishKey,
  });
  const publishReplay = await publishProduct(db, merchantA, {
    storeId: storeA,
    productId: first.id,
    expectedRevision: 0,
    operationKey: publishKey,
  });
  expect(publishReplay.replayed).toBe(true);
  expect(publishReplay.revision).toBe(published.revision);

  const archiveInput = {
    storeId: storeA, productId: first.id, expectedRevision: published.revision, operationKey: randomUUID(),
  };
  const archived = await archiveProduct(db, merchantA, archiveInput);
  expect(await archiveProduct(db, merchantA, archiveInput))
    .toMatchObject({ id: archived.id, status: "archived", revision: archived.revision, replayed: true });
  await expect(archiveProduct(db, merchantA, { ...archiveInput, expectedRevision: archived.revision }))
    .rejects.toMatchObject({ code: "conflict" });
  const other = await productFor(merchantA, storeA, categoryA.id);
  await expect(archiveProduct(db, merchantA, { ...archiveInput, productId: other.id }))
    .rejects.toMatchObject({ code: "conflict" });
  expect((await getMerchantProduct(db, merchantA, storeA, other.id)).product.status).toBe("draft");
});

test("inventory on_hand uses canonical stock locks", async () => {
  const { storeA, merchantA, categoryA } = await twoTenants();
  const product = await productFor(merchantA, storeA, categoryA.id);
  await updateProduct(db, merchantA, {
    storeId: storeA,
    productId: product.id,
    categoryId: categoryA.id,
    slug: product.slug,
    nameAr: product.nameAr,
    nameEn: product.nameEn,
    priceMinor: product.priceMinor,
    onHand: 7,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });

  const [row] = await db.select().from(inventory).where(eq(inventory.skuId, product.skuId));
  expect(row.onHand).toBe(7);
  await db.transaction(async (tx) => {
    const locked = await lockStockForSkus(tx, storeA, [product.skuId]);
    expect(locked[0]?.onHand).toBe(7);
  });

  await expect(
    updateProduct(db, merchantA, {
      storeId: storeA,
      productId: product.id,
      categoryId: categoryA.id,
      slug: product.slug,
      nameAr: product.nameAr,
      nameEn: product.nameEn,
      priceMinor: product.priceMinor,
      onHand: -1,
      expectedRevision: 1,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "invalid_input", field: "onHand" });
});

test("shipping zones retain AR/EN names, fees and revisions and hide when disabled", async () => {
  const { storeA, merchantB, merchantA } = await twoTenants();
  const zone = await createShippingZone(db, merchantA, {
    storeId: storeA,
    nameAr: "القاهرة",
    nameEn: "Cairo",
    feeMinor: 3500,
    operationKey: randomUUID(),
  });
  await switchPricingMode(db, merchantA, storeA, "area");
  const updated = await updateShippingZone(db, merchantA, {
    storeId: storeA,
    zoneId: zone.id,
    nameAr: "القاهرة الكبرى",
    nameEn: "Greater Cairo",
    feeMinor: 4500,
    enabled: false,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  expect(updated.feeMinor).toBe(4500);
  expect(updated.enabled).toBe(false);
  expect(await listEnabledShippingZones(db, storeA)).toHaveLength(0);
  expect(await listShippingZones(db, merchantA, storeA)).toHaveLength(1);

  await expect(
    updateShippingZone(db, merchantA, {
      storeId: storeA,
      zoneId: zone.id,
      nameAr: "x",
      nameEn: "x",
      feeMinor: 1,
      enabled: true,
      expectedRevision: 0,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "stale_revision" });

  await expect(
    updateShippingZone(db, merchantB, {
      storeId: storeA,
      zoneId: zone.id,
      nameAr: "x",
      nameEn: "x",
      feeMinor: 1,
      enabled: true,
      expectedRevision: 1,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "forbidden" });
});

test("product lists and buyer projections are bounded by cursors", async () => {
  const { storeA, merchantA, categoryA } = await twoTenants();
  const first = await productFor(merchantA, storeA, categoryA.id, "tea-one");
  await productFor(merchantA, storeA, categoryA.id, "tea-two");
  await productFor(merchantA, storeA, categoryA.id, "tea-three");

  const firstPage = await listMerchantProducts(db, merchantA, storeA, { limit: 2 });
  expect(firstPage.items).toHaveLength(2);
  expect(firstPage.nextCursor).toBeTruthy();
  const secondPage = await listMerchantProducts(db, merchantA, storeA, {
    limit: 2,
    cursor: firstPage.nextCursor,
  });
  expect(secondPage.items).toHaveLength(1);
  expect(new Set([...firstPage.items, ...secondPage.items].map((item) => item.id)).size).toBe(3);

  await publishProduct(db, merchantA, {
    storeId: storeA,
    productId: first.id,
    expectedRevision: 0,
    operationKey: randomUUID(),
  });
  const buyerPage = await getBuyerCatalog(db, storeA, { locale: "en", limit: 1 });
  expect(buyerPage.items).toHaveLength(1);
  expect(buyerPage.nextCursor).toBeNull();
});

test("store cover and presentation fields stay store-scoped", async () => {
  const { storeA, storeB, merchantA, merchantB } = await twoTenants();
  const cover = await uploadMedia(db, merchantA, {
    storeId: storeA,
    kind: "store_cover",
    contentType: "image/png",
    filename: "cover.png",
    dataBase64: PNG,
    operationKey: randomUUID(),
  });
  const updated = await updateStoreSettings(db, merchantA, {
    storeId: storeA,
    nameAr: "متجر أ",
    nameEn: "Store A",
    greetingAr: "أهلًا",
    greetingEn: "Welcome",
    supportPhone: "+201000000001",
    defaultLocale: "en",
    currency: "EGP",
    coverMediaId: cover.id,
    hiddenStorefrontEntries: ["orders", "search", "orders"],
    expectedRevision: 1,
    operationKey: randomUUID(),
  });
  expect(updated.settingsRevision).toBe(2);
  expect(updated.coverMediaId).toBe(cover.id);
  const { settings } = await getStoreSettings(db, merchantA, storeA);
  expect(settings.nameAr).toBe("متجر أ");
  expect(settings.nameEn).toBe("Store A");
  expect(settings.defaultLocale).toBe("en");
  expect(settings.currency).toBe("EGP");
  expect(settings.hiddenStorefrontEntries).toEqual(["orders", "search"]);
  expect((await getStoreSettings(db, merchantB, storeB)).settings.hiddenStorefrontEntries).toEqual([]);
  await expect(updateStoreSettings(db, merchantA, {
    ...settings,
    storeId: storeA,
    hiddenStorefrontEntries: ["cart"],
    expectedRevision: settings.settingsRevision,
    operationKey: randomUUID(),
  })).rejects.toMatchObject({ code: "invalid_input", field: "hiddenStorefrontEntries" });
  await expect(readMediaForViewer(db, null, cover.id)).rejects.toMatchObject({ code: "forbidden" });
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeA));
  expect((await readMediaForViewer(db, null, cover.id)).visibility).toBe("public");
  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeA));
  await expect(readMediaForViewer(db, null, cover.id)).rejects.toMatchObject({ code: "forbidden" });
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeA));

  const foreignCover = await uploadMedia(db, merchantB, {
    storeId: storeB,
    kind: "store_cover",
    contentType: "image/png",
    filename: "foreign-cover.png",
    dataBase64: PNG,
    operationKey: randomUUID(),
  });
  await expect(
    updateStoreSettings(db, merchantA, {
      storeId: storeA,
      nameAr: "متجر أ",
      nameEn: "Store A",
      greetingAr: "أهلًا",
      greetingEn: "Welcome",
      supportPhone: "+201000000001",
      defaultLocale: "en",
      currency: "EGP",
      coverMediaId: foreignCover.id,
      expectedRevision: 2,
      operationKey: randomUUID(),
    }),
  ).rejects.toMatchObject({ code: "invalid_input", field: "coverMediaId" });
});

test("quick add uses one original, a transactional default, stable unique URLs and independent publish replay", async () => {
  const { storeA, merchantA, categoryA, categoryB } = await twoTenants();
  await db.update(stores).set({ inventoryTrackingEnabled: false }).where(eq(stores.id, storeA));
  await db.update(categories).set({ enabled: false, slug: "general" }).where(eq(categories.id, categoryA.id));
  const input = { storeId: storeA, name: "Earl Grey", nameLocale: "en", priceMinor: 12500, operationKey: randomUUID() };
  const [first, second] = await Promise.all([createProduct(db, merchantA, input),
    createProduct(db, merchantA, { ...input, operationKey: randomUUID() })]);
  expect(first.categoryId).not.toEqual(categoryA.id);
  expect(first.categoryId).toEqual(second.categoryId);
  expect(first.slug).not.toEqual(second.slug);
  expect([first.slug, second.slug]).toContain("earl-grey");
  const [record] = await db.select().from(products).where(eq(products.id, first.id));
  expect(record).toMatchObject({ name: "Earl Grey", nameLocale: "en", nameAr: null, nameEn: null,
    description: null, descriptionLocale: null, status: "draft" });
  expect((await db.select().from(categories).where(eq(categories.storeId, storeA))).filter(c => c.enabled)).toHaveLength(1);
  expect(first.onHand).toBe(0);
  await expect(createProduct(db, merchantA, { ...input, priceMinor: 15000 })).rejects.toMatchObject({ code: "conflict" });
  await expect(createProduct(db, merchantA, { ...input, categoryId: categoryB.id, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "invalid_input", field: "categoryId" });
  const createReplay = await createProduct(db, merchantA, input);
  expect(createReplay).toMatchObject({ id: first.id, replayed: true });
  const legacyReceiptKey = randomUUID();
  await db.insert(operationKeys).values({ actorUserId: merchantA.userId, key: legacyReceiptKey,
    operation: `catalog.product.create:${storeA}`, result: { storeId: storeA, productId: second.id } });
  await expect(createProduct(db, merchantA, { ...input, operationKey: legacyReceiptKey }))
    .rejects.toMatchObject({ code: "conflict" });
  const command = { storeId: storeA, productId: first.id, expectedRevision: 0, operationKey: randomUUID() };
  await expect(publishProduct(db, merchantA, { ...command, expectedRevision: 1 }))
    .rejects.toMatchObject({ code: "stale_revision" });
  expect(await publishProduct(db, merchantA, command)).toMatchObject({ id: first.id, status: "published" });
  expect(await publishProduct(db, merchantA, command)).toMatchObject({ id: first.id, replayed: true });
  await expect(publishProduct(db, merchantA, { ...command, productId: second.id }))
    .rejects.toMatchObject({ code: "conflict" });
  const renamed = await updateProduct(db, merchantA, { storeId: storeA, productId: first.id, categoryId: first.categoryId,
    slug: first.slug, name: "شاي", nameLocale: "ar", description: "Original", descriptionLocale: "en",
    priceMinor: 15000, expectedRevision: 1, operationKey: randomUUID() });
  expect(renamed.slug).toBe(first.slug);
  const [changed] = await db.select().from(products).where(eq(products.id, first.id));
  expect(changed).toMatchObject({ name: "شاي", nameLocale: "ar", nameAr: null, nameEn: null,
    description: "Original", descriptionLocale: "en" });
});

test("pre-fingerprint bilingual create receipts only replay the original commercial defaults", async () => {
  const { storeA, merchantA, categoryA } = await twoTenants();
  const command = {
    storeId: storeA, categoryId: categoryA.id, slug: "legacy-default-sale",
    nameAr: "شاي", nameEn: "Tea", descriptionAr: "", descriptionEn: "",
    priceMinor: 1250, onHand: 4, operationKey: randomUUID(),
  };
  const product = await createProduct(db, merchantA, command);
  await db.update(operationKeys).set({ result: { storeId: storeA, productId: product.id } })
    .where(eq(operationKeys.key, command.operationKey));
  for (const defaults of [{}, { saleEnabled: true, featuredOffer: false }]) {
    await expect(createProduct(db, merchantA, { ...command, ...defaults }))
      .resolves.toMatchObject({ id: product.id, replayed: true, saleEnabled: true, featuredOffer: false });
  }
  for (const options of [{ saleEnabled: false }, { featuredOffer: true }, { saleEnabled: false, featuredOffer: true }]) {
    await expect(createProduct(db, merchantA, { ...command, ...options }))
      .rejects.toMatchObject({ code: "conflict" });
  }
  const rows = await db.select({ id: products.id, revision: products.revision, saleEnabled: products.saleEnabled, featuredOffer: products.featuredOffer })
    .from(products).where(eq(products.storeId, storeA));
  expect(rows).toEqual([{ id: product.id, revision: 0, saleEnabled: true, featuredOffer: false }]);
});

test("quick writes respect tracked stock and do not resolve or overwrite historical bilingual products", async () => {
  const { storeA, merchantA, categoryA } = await twoTenants();
  const basic = { storeId: storeA, name: "جديد", nameLocale: "ar", priceMinor: 1000, operationKey: randomUUID() };
  await expect(createProduct(db, merchantA, basic)).rejects.toMatchObject({ code: "invalid_input", field: "onHand" });
  const canon = await createProduct(db, merchantA, { ...basic, onHand: 3 });
  expect(canon.slug).toMatch(/^product-[a-f0-9]{32}$/);
  expect(canon.onHand).toBe(3);
  const old = await productFor(merchantA, storeA, categoryA.id, "old-tea");
  const edit = { storeId: storeA, productId: old.id, categoryId: old.categoryId, slug: old.slug, onHand: 4,
    priceMinor: 12000, expectedRevision: 0, operationKey: randomUUID() };
  await expect(updateProduct(db, merchantA, { ...edit, name: "destroy original", nameLocale: "en" }))
    .rejects.toMatchObject({ code: "conflict" });
  await expect(updateProduct(db, merchantA, { ...edit, productId: canon.id, nameEn: "E", nameAr: "ا" }))
    .rejects.toMatchObject({ code: "conflict" });
  await db.update(stores).set({ inventoryTrackingEnabled: false }).where(eq(stores.id, storeA));
  await expect(updateProduct(db, merchantA, edit)).rejects.toMatchObject({ code: "invalid_input", field: "onHand" });
  const updated = await updateProduct(db, merchantA, { ...edit, onHand: undefined });
  expect(updated).toMatchObject({ nameAr: old.nameAr, nameEn: old.nameEn, onHand: 4, priceMinor: 12000, revision: 1 });
  const [retained] = await db.select().from(products).where(eq(products.id, old.id));
  expect(retained).toMatchObject({ name: null, nameLocale: null, descriptionAr: old.descriptionAr, descriptionEn: old.descriptionEn });
});

test("canonical search and product detail expose per-field languages without leaking archived text or stores", async () => {
  const { storeA, storeB, merchantA, categoryA } = await twoTenants();
  const old = await productFor(merchantA, storeA, categoryA.id, "stable-link");
  await publishProduct(db, merchantA, { storeId: storeA, productId: old.id, expectedRevision: 0, operationKey: randomUUID() });
  // Simulate an independently reconciled name; the different old description
  // remains unresolved. No migration/guesses are being run on real data.
  await db.update(products).set({ name: "أريج الزهور", nameLocale: "ar" }).where(eq(products.id, old.id));
  const match = await getBuyerCatalog(db, storeA, { locale: "en", query: "الزهور" });
  expect(match.items).toHaveLength(1);
  expect(match.items[0]).toMatchObject({ id: old.id, name: "أريج الزهور", nameLocale: "ar", description: "Description" });
  expect(match.items[0]).not.toHaveProperty("descriptionLocale");
  expect((await getBuyerCatalog(db, storeA, {locale:"en", query:"Classic tea"})).items).toHaveLength(0);
  expect((await getBuyerCatalog(db, storeB, {locale:"en", query:"الزهور"})).items).toHaveLength(0);
  expect((await listMerchantProducts(db, merchantA, storeA, {search:"الزهور"})).items).toMatchObject([
    { id: old.id, nameAr: "أريج الزهور", nameEn: "أريج الزهور", nameLocale: "ar" },
  ]);
  expect((await listMerchantProducts(db, merchantA, storeA, {search:"Classic tea"})).items).toHaveLength(0);
  await db.update(products).set({ description: "Floral", descriptionLocale: "en" }).where(eq(products.id, old.id));
  const detail = await getBuyerProduct(db, storeA, {locale:"ar", productId:old.id});
  expect(detail).toMatchObject({name:"أريج الزهور", nameLocale:"ar", description:"Floral", descriptionLocale:"en", slug:"stable-link"});
  expect((await getBuyerCatalog(db, storeA, {locale:"ar",query:"Floral"})).items).toHaveLength(1);
  expect((await getBuyerCatalog(db, storeA, {locale:"ar",query:"وصف"})).items).toHaveLength(0);
});

test("legacy spread edits accept absent canonical content but reject mixed authoring", async () => {
  const { storeA, merchantA, categoryA } = await twoTenants();
  const old = await productFor(merchantA, storeA, categoryA.id, "legacy-projection");
  const [expanded] = await db.select().from(products).where(eq(products.id, old.id));
  expect(expanded).toMatchObject({ name: null, nameLocale: null, description: null, descriptionLocale: null });
  const edit = { ...old, ...expanded, productId: old.id, expectedRevision: old.revision,
    priceMinor: 13000, operationKey: randomUUID() };
  for (const mixed of [
    { name: "new content" }, { nameLocale: "ar" },
    { description: "" }, { descriptionLocale: "en" },
  ]) {
    await expect(updateProduct(db, merchantA, { ...edit, ...mixed }))
      .rejects.toMatchObject({ code: "invalid_input", field: "name" });
  }
  expect(await updateProduct(db, merchantA, edit)).toMatchObject({
    revision: old.revision + 1, priceMinor: 13000, nameAr: old.nameAr, nameEn: old.nameEn,
  });
  const [retained] = await db.select().from(products).where(eq(products.id, old.id));
  expect(retained).toMatchObject({ name: null, nameLocale: null, description: null, descriptionLocale: null });
});

test("categories permit one name and fall back without losing independently written translations", async () => {
  const { storeA, storeB, merchantA, merchantB } = await twoTenants();
  const draft = { storeId: storeA, slug: "one-language", nameAr: "قهوة", operationKey: randomUUID() };
  const category = await createCategory(db, merchantA, draft);
  expect(category).toMatchObject({ nameAr: "قهوة", nameEn: "" });
  expect(await createCategory(db, merchantA, draft)).toMatchObject({ id: category.id, replayed: true });
  await expect(createCategory(db, merchantA, { ...draft, nameAr: "أخرى" })).rejects.toMatchObject({ code: "conflict" });
  await expect(createCategory(db, merchantA, { ...draft, nameAr: " ", operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "invalid_input", field: "name" });
  const stock = await productFor(merchantA, storeA, category.id, "one-language-category-test");
  await publishProduct(db, merchantA, { storeId: storeA, productId: stock.id,
    expectedRevision: stock.revision, operationKey: randomUUID() });
  await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeA));
  expect(await getBuyerCategory(db, storeA, { locale: "en", categoryId: category.id })).toMatchObject({ name: "قهوة" });
  expect(await listBuyerCategories(db, storeA, { locale: "en" })).toContainEqual(expect.objectContaining({ id: category.id, name: "قهوة" }));
  expect((await getBuyerProduct(db, storeA, { locale: "en", productId: stock.id }))?.category.name).toBe("قهوة");
  expect(await getBuyerCategory(db, storeB, { locale: "en", categoryId: category.id })).toBeNull();
  const edit = { storeId: storeA, categoryId: category.id, slug: category.slug, enabled: true, expectedRevision: 0 };
  await expect(updateCategory(db, merchantB, { ...edit, nameEn: "Coffee", operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "forbidden" });
  await expect(updateCategory(db, merchantA, { ...edit, nameAr: "", operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "invalid_input", field: "name" });
  expect(await updateCategory(db, merchantA, { ...edit, nameEn: "Coffee", operationKey: randomUUID() }))
    .toMatchObject({ nameAr: "قهوة", nameEn: "Coffee", revision: 1 });
  const hide = await updateCategory(db, merchantA, { ...edit, enabled: false, expectedRevision: 1, operationKey: randomUUID() });
  expect(hide).toMatchObject({ enabled: false, nameAr: "قهوة", nameEn: "Coffee", revision: 2 });
  expect(await getBuyerCategory(db, storeA, { locale: "en", categoryId: category.id })).toBeNull();
  expect(await updateCategory(db, merchantA, { ...edit, nameAr: "", expectedRevision: 2, operationKey: randomUUID() }))
    .toMatchObject({ enabled: true, nameAr: "", nameEn: "Coffee", revision: 3 });
  expect(await getBuyerCategory(db, storeA, { locale: "ar", categoryId: category.id })).toMatchObject({ name: "Coffee" });
});

test("category edit status is scoped and legacy edits cannot confirm an unbound command", async () => {
  const { storeA, storeB, merchantA, merchantB, categoryA, categoryB } = await twoTenants();
  const command = {
    storeId: storeA, categoryId: categoryA.id, slug: categoryA.slug, enabled: false,
    expectedRevision: 0, operationKey: randomUUID(),
  };
  expect(await getCategoryEditStatus(db, merchantA, storeA, categoryA.id))
    .toEqual({ id: categoryA.id, storeId: storeA, revision: 0 });
  await expect(getCategoryEditStatus(db, merchantA, storeA, categoryB.id)).rejects.toMatchObject({ code: "not_found" });
  await expect(getCategoryEditStatus(db, merchantA, storeA, randomUUID())).rejects.toMatchObject({ code: "not_found" });
  await expect(getCategoryEditStatus(db, merchantA, storeB, categoryB.id)).rejects.toMatchObject({ code: "forbidden" });
  await expect(getCategoryEditStatus(db, merchantB, storeA, categoryA.id)).rejects.toMatchObject({ code: "forbidden" });
  const first = await updateCategory(db, merchantA, command);
  expect(first).toMatchObject({ id: categoryA.id, revision: 1, replayed: false });
  expect(await updateCategory(db, merchantA, command)).toMatchObject({ id: categoryA.id, revision: 1, replayed: true });
  await expect(updateCategory(db, merchantA, { ...command, enabled: true })).rejects.toMatchObject({ code: "conflict" });
  const legacyKey = randomUUID();
  await db.insert(operationKeys).values({
    actorUserId: merchantA.userId, operation: "catalog.category.update:" + storeA, key: legacyKey,
    result: { categoryId: categoryA.id, storeId: storeA, revision: 1 },
  });
  await expect(updateCategory(db, merchantA, { ...command, operationKey: legacyKey })).rejects.toMatchObject({ code: "conflict" });

  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeA));
  await expect(getCategoryEditStatus(db, merchantA, storeA, categoryA.id)).rejects.toMatchObject({ code: "store_suspended" });
});

test("category creation receipt lookup is strictly actor/store-scoped, and missing reads never register an operation", async () => {
  const { storeA, storeB, merchantA, merchantB, categoryB } = await twoTenants();
  const operationKey = randomUUID();
  const command = { storeId: storeA, nameEn: "Synthetic receipt category", operationKey };
  const operation = "catalog.category.create:" + storeA;
  const count = () => db.select({ key: operationKeys.key }).from(operationKeys).where(eq(operationKeys.operation, operation));
  const before = await count();
  expect(await getCategoryCreationReceipt(db, merchantA, storeA, operationKey)).toBeNull();
  expect(await count()).toEqual(before);
  const created = await createCategory(db, merchantA, command);
  const receipt = await getCategoryCreationReceipt(db, merchantA, storeA, operationKey);
  expect(receipt).toEqual({ ...created, automaticLink: true, replayed: true });
  await expect(createCategory(db, merchantA, { ...command, slug: created.slug })).rejects.toMatchObject({ code: "conflict" });
  await expect(getCategoryCreationReceipt(db, merchantA, storeA, operationKey, "0".repeat(64))).rejects.toMatchObject({ code: "conflict" });
  await expect(getCategoryCreationReceipt(db, merchantB, storeA, operationKey)).rejects.toMatchObject({ code: "forbidden" });
  await expect(getCategoryCreationReceipt(db, merchantA, storeB, operationKey)).rejects.toMatchObject({ code: "forbidden" });
  expect(await getCategoryCreationReceipt(db, merchantA, storeA, randomUUID())).toBeNull();
  expect((await count()).length).toBe(before.length + 1);
  await expect(createCategory(db, merchantA, { ...command, nameEn: "Different intent" })).rejects.toMatchObject({ code: "conflict" });

  const invalid = randomUUID();
  await db.insert(operationKeys).values({
    actorUserId: merchantA.userId, key: invalid, operation,
    result: { categoryId: categoryB.id, storeId: storeA },
  });
  await expect(getCategoryCreationReceipt(db, merchantA, storeA, invalid)).rejects.toMatchObject({ code: "conflict" });

  const legacy = randomUUID();
  await db.insert(operationKeys).values({
    actorUserId: merchantA.userId, key: legacy, operation,
    result: { categoryId: created.id, storeId: storeA },
  });
  await expect(getCategoryCreationReceipt(db, merchantA, storeA, legacy)).rejects.toMatchObject({ code: "conflict" });
  await expect(createCategory(db, merchantA, { ...command, slug: created.slug, operationKey: legacy }))
    .rejects.toMatchObject({ code: "conflict" });
  await updateCategory(db, merchantA, {
    storeId: storeA, categoryId: created.id, nameEn: "Renamed later",
    slug: created.slug, enabled: true, expectedRevision: 0, operationKey: randomUUID(),
  });
  await expect(getCategoryCreationReceipt(db, merchantA, storeA, operationKey)).rejects.toMatchObject({ code: "conflict" });
  await expect(createCategory(db, merchantA, command)).rejects.toMatchObject({ code: "conflict" });
  await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeA));
  await expect(getCategoryCreationReceipt(db, merchantA, storeA, operationKey)).rejects.toMatchObject({ code: "store_suspended" });
});

test("category links are generated for single-language names; explicit links, rename and retries stay stable", async () => {
  const { storeA: storeId, merchantA: merchant } = await twoTenants();
  const input = { storeId, nameAr: "عطور", operationKey: randomUUID() };
  const arabic = await createCategory(db, merchant, input);
  expect(arabic.slug).toMatch(/^category-[a-f0-9]{32}$/);
  expect(await createCategory(db, merchant, input)).toMatchObject({ id: arabic.id, slug: arabic.slug, replayed: true });
  const a = await createCategory(db, merchant, { storeId, nameEn: "Perfume", operationKey: randomUUID() });
  const b = await createCategory(db, merchant, { storeId, nameEn: "Perfume", operationKey: randomUUID() });
  expect(a.slug).toBe("perfume");
  expect(b.slug).toMatch(/^perfume-[a-f0-9]{32}$/);
  await expect(createCategory(db, merchant, { storeId, nameEn: "Other", slug: a.slug, operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "slug_taken" });
  await expect(createCategory(db, merchant, { storeId, nameEn: "Other", slug: "bad/link", operationKey: randomUUID() }))
    .rejects.toMatchObject({ code: "invalid_input", field: "slug" });
  expect(await updateCategory(db, merchant, { storeId, categoryId: arabic.id, nameAr: "عطور جديدة",
    slug: arabic.slug, enabled: true, expectedRevision: 0, operationKey: randomUUID() })).toMatchObject({ id: arabic.id, slug: arabic.slug });
});

test("moving a category orders both lists, preserving IDs, default order and store boundaries", async () => {
  const { storeA, storeB, merchantA, merchantB, categoryA, categoryB } = await twoTenants();
  const add = (slug: string) => createCategory(db, merchantA, {
    storeId: storeA, slug, nameEn: slug, operationKey: randomUUID(),
  });
  const [coffee, milk] = [await add("coffee"), await add("milk")];
  for (const item of [categoryA, coffee, milk]) {
    const product = await productFor(merchantA, storeA, item.id, "item-" + item.slug);
    await publishProduct(db, merchantA, { storeId: storeA, productId: product.id, expectedRevision: 0, operationKey: randomUUID() });
  }
  const merchantIds = async () => (await listCategories(db, merchantA, storeA)).map(c => c.id);
  const buyerIds = async () => (await listBuyerCategories(db, storeA, { locale: "ar" })).map(c => c.id);
  const initial = [categoryA.id, coffee.id, milk.id];
  expect(await merchantIds()).toEqual(initial);
  expect(await buyerIds()).toEqual(initial);
  const snapshot = await db.select({ id: categories.id, createdAt: categories.createdAt, slug: categories.slug, revision: categories.revision })
    .from(categories).where(eq(categories.storeId, storeA));
  const move = { storeId: storeA, categoryId: milk.id, neighborId: coffee.id, direction: "up", operationKey: randomUUID() };
  expect(await moveCategory(db, merchantA, move)).toEqual({ replayed: false });
  expect(await moveCategory(db, merchantA, move)).toEqual({ replayed: true });
  expect(await merchantIds()).toEqual([categoryA.id, milk.id, coffee.id]);
  expect(await buyerIds()).toEqual(await merchantIds());
  await expect(moveCategory(db, merchantA, { ...move, operationKey: randomUUID() })).rejects.toMatchObject({ code: "stale_revision" });
  await expect(moveCategory(db, merchantA, { ...move, neighborId: categoryB.id, operationKey: randomUUID() })).rejects.toMatchObject({ code: "stale_revision" });
  await expect(moveCategory(db, merchantB, move)).rejects.toMatchObject({ code: "forbidden" });
  await expect(moveCategory(db, merchantA, { ...move, direction: "down" })).rejects.toMatchObject({ code: "conflict" });
  expect((await listCategories(db, merchantB, storeB)).map(c => c.id)).toEqual([categoryB.id]);
  const snapAfter = await db.select({ id: categories.id, createdAt: categories.createdAt, slug: categories.slug, revision: categories.revision })
    .from(categories).where(eq(categories.storeId, storeA));
  expect(snapAfter).toEqual(expect.arrayContaining(snapshot));
  expect((await db.select({ id:products.categoryId }).from(products).where(eq(products.storeId, storeA))).map(p=>p.id).sort())
    .toEqual([...initial].sort());
  const later = await add("later");
  expect(await merchantIds()).toEqual([categoryA.id, milk.id, coffee.id, later.id]);
  await moveCategory(db, merchantA, { ...move, direction: "down", operationKey: randomUUID() });
  expect(await merchantIds()).toEqual([...initial, later.id]);
});
