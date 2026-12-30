import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import { categories, inventory, productSkus, products, stores } from "../../src/db/schema";
import { catalogCopy } from "../../src/i18n/catalog";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { createOrderStore } from "./fixtures/merchant-order-store";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for merchant product edit tests.");

async function editor(page: Page, locale: "ar" | "en", legacy = false) {
  const storeId = await createOrderStore("active", []);
  const original = { name: "Amber parfum", description: "30 ml bottle" };
  const prior = { nameAr: "عطر عنبر", nameEn: "Amber fragrance", descriptionAr: "زجاجة", descriptionEn: "Legacy bottle" };
  const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
  let productId;
  try {
    productId = await db.transaction(async tx => {
      const [store] = await tx.select({ owner: stores.createdBy }).from(stores).where(eq(stores.id, storeId));
      const [cat] = await tx.insert(categories).values({
        storeId, slug: "edit-language", nameAr: "عطور", nameEn: "Perfumes",
      }).returning({ id: categories.id });
      const [product] = await tx.insert(products).values({
        storeId, categoryId: cat.id, createdBy: store.owner, slug: "amber-parfum",
        ...(legacy ? prior : { ...original, nameLocale: "en", descriptionLocale: "en" }),
      }).returning({ id: products.id });
      const [sku] = await tx.insert(productSkus).values({
        storeId, productId: product.id, code: "EDIT-LANGUAGE", priceMinor: 1600,
      }).returning({ id: productSkus.id });
      await tx.insert(inventory).values({ storeId, skuId: sku.id, onHand: 5 });
      return product.id;
    });
  } finally {
    await close();
  }

  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/${locale}/login`);
  const token = (await page.context().cookies()).find(cookie => cookie.name === PREAUTH_COOKIE)?.value;
  if (!token) throw new Error("Missing fixture pre-authentication cookie.");
  const signIn = await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token },
    data: { email: "merchant-d@example.test", password: process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple", locale },
  });
  expect(signIn.ok()).toBe(true);
  await page.goto(`/${locale}/app/stores/${storeId}/products/${productId}`);
  return { storeId, productId, original, prior, endpoint: `/api/stores/${storeId}/products/${productId}` };
}

for (const locale of ["ar", "en"] as const) {
  test(`product edit keeps the shared or mixed original language and configured currency (${locale})`, async ({ page }) => {
    test.setTimeout(120_000);
    const { endpoint, original, productId, storeId } = await editor(page, locale);
    const heading = page.getByRole("heading", { level: 1 }).locator("bdi");
    await expect(heading).toHaveText(original.name);
    await expect(heading).toHaveAttribute("lang", "en");
    await expect(heading).toHaveAttribute("dir", "auto");
    await page.goto(`/${locale}/app/stores/${storeId}/products`);
    const productLink = page.locator(`.product-list-item a[href*="/${productId}"]`);
    const productTitle = productLink.locator('[id^="product-title-"] bdi');
    await expect(productTitle).toHaveText(original.name);
    await expect(productTitle).toHaveAttribute("lang", "en");
    await expect(productTitle).toHaveAttribute("dir", "auto");
    await productLink.click();
    await expect(heading).toBeVisible();
    const copy = catalogCopy[locale];
    const mixed = locale === "en";
    const price = page.locator("#product-price");
    const name = page.locator("#product-name");
    const language = page.locator("#product-name-locale");
    const description = page.locator("#product-description");
    const override = page.locator("#product-description-locale");
    const details = page.locator("details").filter({ has: description }).locator(":scope > summary");
    const advancedLanguage = page.locator("#product-description-language > summary");
    const currency = new Intl.DisplayNames(locale, { type: "currency" }).of("EGP");
    await expect(price).toHaveAccessibleName(new RegExp(`^${copy.product.price} \\(\\s*${currency}\\s*\\)$`));
    await expect(name).toHaveValue(original.name);
    await expect(language).toHaveAccessibleName(copy.common.productForm.contentLocale);
    await expect(language).toHaveValue("en");
    await language.selectOption("ar");
    await details.click();
    await expect(description).toHaveValue(original.description);
    await expect(override).toBeHidden();
    if (mixed) {
      await advancedLanguage.click();
      await override.selectOption("en");
      await expect(language).toHaveAccessibleName(copy.common.productForm.nameLocale);
      await override.selectOption("ar");
      await expect(advancedLanguage).toBeFocused();
      await expect(override).toBeHidden();
      await advancedLanguage.click();
      await override.selectOption("en");
    }

    const payloads: unknown[] = [];
    await page.route(url => url.pathname === endpoint, async route => {
      if (route.request().method() !== "POST") return route.continue();
      payloads.push(route.request().postDataJSON());
      if (!mixed || payloads.length > 1) return route.continue();
      const upstream = await route.fetch({ maxRetries: 0 });
      expect(upstream.status()).toBe(200);
      expect(await upstream.json()).toMatchObject({ product: { id: productId, revision: 1, replayed: false } });
      await route.abort("failed");
    });
    await page.getByRole("button", { name: copy.product.save, exact: true }).click();
    if (mixed) {
      const retry = page.getByRole("button", { name: copy.product.retryOperation, exact: true });
      await expect(retry).toBeEnabled({ timeout: 30_000 });
      await expect(language).toBeDisabled();
      await expect(override).toBeDisabled();
      expect(payloads).toHaveLength(1);
      await retry.click();
    }
    await expect(page.getByText(copy.product.saved, { exact: true })).toBeVisible();
    expect(payloads).toHaveLength(mixed ? 2 : 1);
    expect(payloads[0]).toMatchObject({
      ...original, nameLocale: "ar", descriptionLocale: mixed ? "en" : "ar",
      expectedRevision: 0, priceMinor: 1600,
    });
    if (mixed) expect(payloads[1]).toEqual(payloads[0]);

    await page.reload();
    await expect(heading).toHaveAttribute("lang", "ar");
    await expect(name).toHaveValue(original.name);
    await expect(language).toHaveValue("ar");
    await expect(language).toHaveAccessibleName(
      mixed ? copy.common.productForm.nameLocale : copy.common.productForm.contentLocale,
    );
    await details.click();
    await expect(description).toHaveValue(original.description);
    if (mixed) await expect(override).toHaveValue("en");
    else await expect(override).toHaveValue("ar");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  });
}

test("editing price on an unresolved legacy product sends no authored text or language changes", async ({ page }) => {
  test.setTimeout(90_000);
  const { endpoint, prior } = await editor(page, "en", true);
  const copy = catalogCopy.en;
  await expect(page.getByRole("heading", { level: 1 }).locator("bdi")).not.toHaveAttribute("lang");
  await expect(page.locator("#product-name-locale")).toHaveCount(0);
  await expect(page.locator("#product-description-locale")).toHaveCount(0);
  await expect(page.locator(".product-edit p[lang=ar]").first()).toHaveText(prior.nameAr);
  await page.locator("#product-price").fill("17.00");
  const [request] = await Promise.all([
    page.waitForRequest(req => req.method() === "POST" && new URL(req.url()).pathname === endpoint),
    page.getByRole("button", { name: copy.product.save, exact: true }).click(),
  ]);
  const body = request.postDataJSON();
  expect(body.priceMinor).toBe(1700);
  for (const field of ["name", "nameLocale", "description", "descriptionLocale", "nameAr", "nameEn", "descriptionAr", "descriptionEn"]) {
    expect(body).not.toHaveProperty(field);
  }
  await expect(page.getByText(copy.product.saved, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator("#product-price")).toHaveValue("17.00");
  await expect(page.locator(".product-edit p[lang=ar]").first()).toHaveText(prior.nameAr);
});
