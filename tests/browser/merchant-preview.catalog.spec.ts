import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import { categories, inventory, productSkus, products, stores } from "../../src/db/schema";
import { createOrderStore } from "./fixtures/merchant-order-store";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for the merchant preview.");

test("Store Preview preserves per-field authored language and direction when the preview locale changes", async ({ page }) => {
  test.setTimeout(90_000);
  const storeId = await createOrderStore("active", [], "merchant-b@example.test");
  const name = "عطر No. 7";
  const description = "A rose and amber blend (30 ml)";
  const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
  try {
    await db.transaction(async tx => {
      const [store] = await tx.select({ owner: stores.createdBy }).from(stores).where(eq(stores.id, storeId));
      const [category] = await tx.insert(categories).values({
        storeId, slug: "preview-language", nameAr: "عطور", nameEn: "Perfumes",
      }).returning({ id: categories.id });
      const [product] = await tx.insert(products).values({
        storeId, categoryId: category.id, createdBy: store.owner, slug: "rose-amber",
        status: "published", name, nameLocale: "ar", description, descriptionLocale: "en",
      }).returning({ id: products.id });
      const [sku] = await tx.insert(productSkus).values({
        storeId, productId: product.id, code: "PREVIEW-LANGUAGE", priceMinor: 12300,
      }).returning({ id: productSkus.id });
      await tx.insert(inventory).values({ storeId, skuId: sku.id, onHand: 1 });
      const [pausedProduct] = await tx.insert(products).values({
        storeId, categoryId: category.id, createdBy: store.owner, slug: "paused-rose",
        status: "published", name: "Paused rose", nameLocale: "en", saleEnabled: false,
      }).returning({ id: products.id });
      const [pausedSku] = await tx.insert(productSkus).values({
        storeId, productId: pausedProduct.id, code: "PREVIEW-PAUSED", priceMinor: 9800,
      }).returning({ id: productSkus.id });
      await tx.insert(inventory).values({ storeId, skuId: pausedSku.id, onHand: 2 });
    });
  } finally {
    await close();
  }

  await page.setViewportSize({ width: 360, height: 800 });
  const previewPath = `/en/app/stores/${storeId}/preview`;
  await page.goto(`${previewPath}?lang=en`);
  const submit = page.getByRole("button", { name: "Sign in", exact: true });
  await expect(submit).toBeEnabled();
  await page.getByLabel("Email", { exact: true }).fill("merchant-b@example.test");
  await page.getByLabel("Password", { exact: true }).fill(process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple");
  await submit.click();
  await expect(page).toHaveURL(`${previewPath}?lang=en`);

  const card = page.locator(".storefront-card-body", { hasText: name });
  const title = card.getByRole("heading", { level: 3 });
  const detail = card.locator("p.muted");
  const originalName = title.locator('bdi[lang="ar"][dir="auto"]');
  const originalDescription = detail.locator('bdi[lang="en"][dir="auto"]');
  const pausedCard = page.locator(".storefront-card-body", { hasText: "Paused rose" });
  await expect(card.locator(".storefront-price-row .badge")).toHaveText("In stock");
  await expect(pausedCard.locator(".storefront-price-row .badge")).toHaveText("Not for sale");
  await expect(page.locator(".storefront")).toHaveAttribute("dir", "ltr");
  await expect(originalName).toHaveText(name);
  await expect(originalDescription).toHaveText(description);
  await expect(title.locator('bdi[lang="en"][dir="ltr"]')).toHaveText("(Arabic)");
  await expect(detail.locator('bdi[lang="en"][dir="ltr"]')).toHaveCount(0);

  await page.locator('.preview-locale-controls a[hreflang="ar"]').click();
  await expect(page).toHaveURL(`${previewPath}?lang=ar`);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator(".storefront")).toHaveAttribute("dir", "rtl");
  await expect(card.locator(".storefront-price-row .badge")).toHaveText("متوفر");
  await expect(pausedCard.locator(".storefront-price-row .badge")).toHaveText("البيع متوقف");
  await expect(originalName).toHaveText(name);
  await expect(originalDescription).toHaveText(description);
  await expect(title.locator('bdi[lang="ar"][dir="rtl"]')).toHaveCount(0);
  await expect(detail.locator('bdi[lang="ar"][dir="rtl"]')).toHaveText("(بالإنجليزية)");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});
