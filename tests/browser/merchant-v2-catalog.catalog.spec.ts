import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import postgres from "postgres";
import { merchantLanding, openMerchantStore } from "./fixtures/merchant-landing";
import { createOrderStore } from "./fixtures/merchant-order-store";
import { measureContrast, settleMerchantTheme, type ContrastMeasurement } from "./fixtures/merchant-v2-visual";

async function withE2eDatabase<T>(run: (sql: ReturnType<typeof postgres>) => Promise<T>) {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error("E2E_DATABASE_URL is required.");
  const sql = postgres(url, { max: 1, prepare: false, ssl: false });
  try {
    return await run(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for catalog browser tests.");
test.describe.configure({ timeout: 420_000 });

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";
const viewports = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
] as const;

async function signIn(page: Page, locale: "ar" | "en", email = "merchant-a@example.test") {
  await page.goto(`/${locale}/login`);
  await page.getByLabel(locale === "ar" ? "البريد الإلكتروني" : "Email").fill(email);
  await page.getByLabel(locale === "ar" ? "كلمة المرور" : "Password").fill(password);
  await page.getByRole("button", { name: locale === "ar" ? "تسجيل الدخول" : "Sign in" }).click();
  await expect(page).toHaveURL(merchantLanding(locale));
}

async function openStore(page: Page, name: string, locale: "ar" | "en") {
  await openMerchantStore(page, name);
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
  return new URL(page.url()).pathname.split("/").at(-1)!;
}

async function expectNoOverflow(page: Page, width: number) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
}

async function expectTouchTargets(page: Page, selector: string) {
  const boxes = await page.locator(selector).evaluateAll((elements) =>
    elements
      .filter((el) => {
        const style = getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden" && el.getBoundingClientRect().width > 0;
      })
      .map((el) => {
        const rect = el.getBoundingClientRect();
        return { text: el.textContent?.trim().slice(0, 32) ?? "", w: rect.width, h: rect.height };
      }),
  );
  for (const box of boxes) {
    expect(box.w, `width of "${box.text}"`).toBeGreaterThanOrEqual(43.5);
    expect(box.h, `height of "${box.text}"`).toBeGreaterThanOrEqual(43.5);
  }
}

async function sample(
  page: Page,
  list: ContrastMeasurement[],
  selector: string,
  meta: Omit<ContrastMeasurement, "foreground" | "background" | "ratio" | "pass">,
  property: "color" | "borderColor" = "color",
) {
  const res = await measureContrast(page, selector, meta, property);
  expect(res, `${meta.label} (${meta.locale} ${meta.theme})`).not.toBeNull();
  if (res) {
    list.push(res);
    expect(res.pass, `${meta.label} ratio=${res.ratio} < ${res.required} (${meta.locale} ${meta.theme})`).toBe(true);
  }
}

async function captureScreen(
  page: Page,
  info: TestInfo,
  name: string,
  locale: "ar" | "en",
  theme: "light" | "dark",
  width: number,
  height: number,
) {
  await page.setViewportSize({ width, height });
  await settleMerchantTheme(page, theme);
  await expectNoOverflow(page, width);
  await page.screenshot({
    path: info.outputPath(`${name}-${locale}-${width}x${height}-${theme}.png`),
    animations: "disabled",
  });
}

test("captures M17–M26 catalog screens, contrast matrix, touch targets and interactive M25/M26 flows", async ({ page }, info) => {
  const contrastResults: ContrastMeasurement[] = [];
  const emptyStoreId = randomUUID();
  const suffix = randomUUID().slice(0, 6);

  const [owner] = await withE2eDatabase((sql) =>
    sql`select id from users where email = 'merchant-a@example.test' limit 1`,
  );

  // Isolated empty store for M18 (0 products).
  await withE2eDatabase(async (sql) => {
    await sql`
      insert into stores (id, name, name_ar, name_en, status, default_locale, currency, order_intake_enabled, created_by)
      values (${emptyStoreId}, ${`Empty Catalog ${suffix}`}, 'متجر فارغ', 'Empty Catalog Store', 'draft', 'ar', 'EGP', false, ${owner.id})
    `;
    await sql`
      insert into memberships (store_id, user_id, role, status)
      values (${emptyStoreId}, ${owner.id}, 'owner', 'active')
    `;
  });

  // Active store with real synthetic order for fully-reserved stock verification.
  const reservedStoreId = await createOrderStore(
    "active",
    [{ orderNumber: `RSV-${suffix}`, paymentMethod: "cod", paymentStatus: "cod_pending", fulfillmentMethod: "delivery", customerName: "Test" }],
    "merchant-a@example.test",
  );

  try {
    await signIn(page, "ar");
    const storeId = await openStore(page, "متجر أ", "ar");

    for (const locale of ["ar", "en"] as const) {
      const productsBase = `/${locale}/app/stores/${storeId}/products`;
      const emptyProductsBase = `/${locale}/app/stores/${emptyStoreId}/products`;

      // M17: Products list
      await page.goto(productsBase);
      await expect(page.locator('[data-merchant-v2="m17-products-list"], [data-merchant-v2="m18-empty-catalog"]')).toBeVisible();
      await expectTouchTargets(page, '[data-merchant-v2="add-product-cta"], nav[aria-label] a');
      for (const vp of viewports) {
        for (const theme of ["light", "dark"] as const) {
          if (vp.width === 390 || vp.width === 360 || (vp.width === 1440 && theme === "dark")) {
            await captureScreen(page, info, "m17-products", locale, theme, vp.width, vp.height);
          }
          if (vp.width === 390) {
            await sample(page, contrastResults, "h1", { label: "m17 heading", theme, locale, viewport: "390x844", required: 4.5 });
            await sample(page, contrastResults, '[data-merchant-v2="add-product-cta"]', { label: "m17 add product cta", theme, locale, viewport: "390x844", required: 4.5 });
          }
        }
      }

      // M18: Empty catalog & empty search
      await page.goto(emptyProductsBase);
      await expect(page.locator('[data-merchant-v2="m18-empty-catalog"]')).toBeVisible();
      await captureScreen(page, info, "m18-empty-catalog", locale, "light", 390, 844);
      await captureScreen(page, info, "m18-empty-catalog", locale, "dark", 390, 844);

      await page.goto(`${productsBase}?q=zzz-no-match-${suffix}`);
      await expect(page.locator('[data-merchant-v2="m18-empty-catalog"]')).toBeVisible();
      await captureScreen(page, info, "m18-empty-search", locale, "light", 390, 844);

      // M19: Quick product creation + contrast + 360/390/412 touch targets
      await page.goto(`${productsBase}?new=1`);
      await expect(page.locator('[data-merchant-v2="m19-product-create"]')).toBeVisible();
      for (const width of [360, 390, 412] as const) {
        await page.setViewportSize({ width, height: 844 });
        await expectNoOverflow(page, width);
        await expectTouchTargets(page, '[data-merchant-v2="product-create-actions"] button, [data-merchant-v2="open-m22-category"]');
      }
      for (const theme of ["light", "dark"] as const) {
        await captureScreen(page, info, "m19-create", locale, theme, 390, 844);
        await sample(page, contrastResults, 'label[for="new-product-name"]', { label: "m19 label", theme, locale, viewport: "390x844", required: 4.5 });
        await sample(page, contrastResults, "#new-product-name", { label: "m19 input border", theme, locale, viewport: "390x844", required: 3.0 }, "borderColor");
        await sample(page, contrastResults, '[data-merchant-v2="product-create-actions"] button[value="publish"]', { label: "m19 add&publish btn", theme, locale, viewport: "390x844", required: 4.5 });
        await sample(page, contrastResults, '[data-merchant-v2="product-create-actions"] button[value="draft"]', { label: "m19 save draft btn", theme, locale, viewport: "390x844", required: 4.5 });
      }
      await captureScreen(page, info, "m19-create", locale, "dark", 360, 640);

      // M22: Inline category picker/create sheet + contrast
      await page.locator('[data-merchant-v2="open-m22-category"]').click();
      const catSheet = page.locator('[data-merchant-v2="m22-category-sheet"]');
      await expect(catSheet).toBeVisible();
      for (const theme of ["light", "dark"] as const) {
        await settleMerchantTheme(page, theme);
        await sample(page, contrastResults, '[data-merchant-v2="m22-category-sheet"] button[type="submit"]', { label: "m22 add category btn", theme, locale, viewport: "390x844", required: 4.5 });
      }
      await captureScreen(page, info, "m22-category-sheet", locale, locale === "ar" ? "dark" : "light", 390, 844);
      await page.keyboard.press("Escape");
      await expect(catSheet).toBeHidden();

      // M23: Categories management (post alignment polish) + contrast
      await page.goto(`${productsBase}/categories`);
      await expect(page.locator('[data-merchant-v2="m23-categories"]')).toBeVisible();
      await expectTouchTargets(page, '[data-merchant-v2="m23-categories"] button');
      for (const theme of ["light", "dark"] as const) {
        await captureScreen(page, info, "m23-categories", locale, theme, 390, 844);
        await sample(page, contrastResults, '[data-merchant-v2="m23-categories"] .entity-title', { label: "m23 category title", theme, locale, viewport: "390x844", required: 4.5 });
        await sample(page, contrastResults, '[data-merchant-v2="m23-categories"] button[type="submit"]', { label: "m23 add category submit", theme, locale, viewport: "390x844", required: 4.5 });
      }
      await captureScreen(page, info, "m23-categories", locale, "light", 360, 640);
    }

    // --- Interactive AR M20 / M25 / M26 + Publish Failure/Recovery + Republish from Archived ---
    const productsBase = `/ar/app/stores/${storeId}/products`;
    await page.goto(`${productsBase}/categories`);
    const editBtn = page.locator('[data-merchant-v2="m23-categories"] button').filter({ hasText: "تعديل" }).first();
    await expect(editBtn).toBeVisible({ timeout: 15_000 });
    await editBtn.click();
    await expect(page.locator('[data-merchant-v2="m24-category-edit-form"]')).toBeVisible();
    for (const theme of ["light", "dark"] as const) {
      await captureScreen(page, info, "m24-category-edit", "ar", theme, 390, 844);
      await sample(page, contrastResults, '[data-merchant-v2="m24-category-edit-form"] button[type="submit"]', { label: "m24 save category btn", theme, locale: "ar", viewport: "390x844", required: 4.5 });
    }

    // Create a clean draft product to test M20, M25 publish failure/recovery, M26 archive, and republish
    await page.goto(`${productsBase}?new=1`);
    await page.locator("#new-product-name").fill(`منتج اختبار النشر ${suffix}`);
    await page.locator("#new-product-price").fill("85.00");
    if (await page.locator("#new-product-stock").count()) await page.locator("#new-product-stock").fill("5");
    await page.locator('[data-merchant-v2="product-create-actions"] button[value="draft"]').click();
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+$/);
    const createdPath = new URL(page.url()).pathname;
    const createdId = createdPath.split("/").at(-1)!;

    // Capture M20 draft (clean isolated card)
    await captureScreen(page, info, "m20-edit-draft", "ar", "light", 390, 844);
    await captureScreen(page, info, "m20-edit-draft", "ar", "dark", 390, 844);
    await sample(page, contrastResults, '[data-merchant-v2="m20-publish-button"]', { label: "m20 publish btn", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
    await sample(page, contrastResults, '[data-merchant-v2="open-m26-archive"]', { label: "m20 archive btn", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });

    // Interactive M25 Publish Failure -> stays open -> Retry with SAME operationKey -> succeeds!
    const publishKeys: string[] = [];
    const publishEndpoint = `/api/stores/${storeId}/products/${createdId}/publish`;
    await page.route((u) => u.pathname === publishEndpoint, async (route) => {
      const body = route.request().postDataJSON() as { operationKey: string };
      publishKeys.push(body.operationKey);
      if (publishKeys.length === 1) {
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    await page.locator('[data-merchant-v2="open-m25-preview"]').click();
    const previewSheet = page.locator('[data-merchant-v2="m25-preview-sheet"]');
    await expect(previewSheet).toBeVisible();
    await captureScreen(page, info, "m25-preview-draft", "ar", "light", 390, 844);
    await captureScreen(page, info, "m25-preview-draft", "ar", "dark", 390, 844);
    await sample(page, contrastResults, '[data-merchant-v2="preview-publish-button"]', { label: "m25 publish btn", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });

    await page.locator('[data-merchant-v2="preview-publish-button"]').click();
    await expect(previewSheet).toBeVisible();
    await expect(page.locator('[data-merchant-v2="preview-recovery-notice"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-merchant-v2="preview-retry-button"]')).toBeVisible();
    await captureScreen(page, info, "m25-publish-recovery", "ar", "dark", 390, 844);
    await sample(page, contrastResults, '[data-merchant-v2="preview-retry-button"]', { label: "m25 retry btn", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });

    await page.locator('[data-merchant-v2="preview-retry-button"]').click();
    await expect(previewSheet).toBeHidden({ timeout: 20_000 });
    await expect(page.locator(".badge-published")).toBeVisible();
    expect(publishKeys).toHaveLength(2);
    expect(publishKeys[1]).toBe(publishKeys[0]);
    await page.unroute((u) => u.pathname === publishEndpoint);

    // M20 Clean Published state
    await captureScreen(page, info, "m20-clean-published", "ar", "light", 390, 844);
    await captureScreen(page, info, "m20-clean-published", "ar", "dark", 390, 844);

    // Dirty Preview on Published product (invalid price + renamed, NEVER falls back to 85.00!)
    await page.locator("#product-name").fill(`تعديل غير محفوظ ${suffix}`);
    await page.locator("#product-price").fill("invalid-price");
    await page.locator('[data-merchant-v2="open-m25-preview"]').click();
    await expect(previewSheet).toBeVisible();
    await expect(page.locator('[data-merchant-v2="preview-dirty-notice"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="preview-invalid-price"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="preview-saved-facts"]')).toContainText("منشور");
    await captureScreen(page, info, "m25-dirty-preview", "ar", "dark", 390, 844);
    await captureScreen(page, info, "m25-dirty-preview", "ar", "light", 390, 844);
    await page.keyboard.press("Escape");

    // Reset dirty edits so we can test M26 Archive + M25 Republish from Archived
    await page.reload();
    await expect(page.locator(".badge-published")).toBeVisible();
    await page.locator('[data-merchant-v2="open-m26-archive"]').click();
    const archiveSheet = page.locator('[data-merchant-v2="m26-archive-sheet"]');
    await expect(archiveSheet).toBeVisible();
    await captureScreen(page, info, "m26-archive-sheet", "ar", "light", 390, 844);
    await captureScreen(page, info, "m26-archive-sheet", "ar", "dark", 390, 844);
    await sample(page, contrastResults, '[data-merchant-v2="confirm-archive-button"]', { label: "m26 confirm archive btn", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
    await page.locator('[data-merchant-v2="confirm-archive-button"]').click();
    await expect(page.locator(".badge-archived")).toBeVisible({ timeout: 20_000 });

    // M25 Republish from Archived
    await page.locator('[data-merchant-v2="open-m25-preview"]').click();
    await expect(previewSheet).toBeVisible();
    await expect(page.locator('[data-merchant-v2="preview-publish-button"]')).toBeEnabled();
    await expect(page.locator('[data-merchant-v2="preview-publish-button"]')).toContainText("إعادة نشر");
    await captureScreen(page, info, "m25-republish-archived", "ar", "light", 390, 844);
    await page.keyboard.press("Escape");

    // --- Real DB fully-reserved published product (onHand=5, reserved=5, available=0) ---
    await page.goto(`/ar/app/stores/${reservedStoreId}/products?new=1`);
    await page.locator("#new-product-name").fill(`منتج محجوز بالكامل ${suffix}`);
    await page.locator("#new-product-price").fill("150.00");
    if (await page.locator("#new-product-stock").count()) await page.locator("#new-product-stock").fill("5");
    await page.locator('[data-merchant-v2="product-create-actions"] button[value="publish"]').click();
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+$/);
    const reservedProductId = new URL(page.url()).pathname.split("/").at(-1)!;

    await withE2eDatabase(async (sql) => {
      const [sku] = await sql`select id from product_skus where store_id = ${reservedStoreId} and product_id = ${reservedProductId} limit 1`;
      const [ord] = await sql`select id from orders where store_id = ${reservedStoreId} limit 1`;
      await sql`update stores set inventory_tracking_enabled = true where id = ${reservedStoreId}`;
      await sql`update inventory set on_hand = 5 where store_id = ${reservedStoreId} and sku_id = ${sku.id}`;
      await sql`
        insert into inventory_reservations (store_id, order_id, sku_id, quantity, status)
        values (${reservedStoreId}, ${ord.id}, ${sku.id}, 5, 'active')
      `;
    });

    await page.reload();
    await expect(page.locator('[data-merchant-v2="m20-stock-breakdown"]')).toContainText("5");
    await expect(page.locator('[data-merchant-v2="m20-stock-breakdown"]')).toContainText("0");
    await page.locator('[data-merchant-v2="open-m25-preview"]').click();
    await expect(page.locator('[data-merchant-v2="preview-available-stock"]')).toContainText("محجوز بالكامل");
    await expect(page.locator('[data-merchant-v2="preview-buyer-readiness"]')).toContainText("غير متاح للطلب الآن");
    await captureScreen(page, info, "m25-fully-reserved", "ar", "dark", 390, 844);
    await captureScreen(page, info, "m25-fully-reserved", "ar", "light", 390, 844);
    await page.goto(`/en/app/stores/${reservedStoreId}/products/${reservedProductId}`);
    await page.locator('[data-merchant-v2="open-m25-preview"]').click();
    await expect(page.locator('[data-merchant-v2="preview-available-stock"]')).toContainText("Fully reserved");
    await expect(page.locator('[data-merchant-v2="preview-buyer-readiness"]')).toContainText("Not available to order right now");
    await captureScreen(page, info, "m25-fully-reserved", "en", "dark", 390, 844);

    // --- Unavailable publish action (disabled category on draft product) ---
    await page.goto(`/ar/app/stores/${reservedStoreId}/products?new=1`);
    await page.locator("#new-product-name").fill(`منتج قسم معطل ${suffix}`);
    await page.locator("#new-product-price").fill("45.00");
    if (await page.locator("#new-product-stock").count()) await page.locator("#new-product-stock").fill("2");
    await page.locator('[data-merchant-v2="product-create-actions"] button[value="draft"]').click();
    await expect(page).toHaveURL(/\/products\/[0-9a-f-]+$/);
    const disabledCatProductId = new URL(page.url()).pathname.split("/").at(-1)!;
    const disabledCatId = randomUUID();
    await withE2eDatabase(async (sql) => {
      await sql`
        insert into categories (id, store_id, slug, name_ar, name_en, enabled, display_position)
        values (${disabledCatId}, ${reservedStoreId}, ${`off-${suffix}`}, 'قسم معطل', 'Disabled Cat', false, 99)
      `;
      await sql`
        update products set category_id = ${disabledCatId} where store_id = ${reservedStoreId} and id = ${disabledCatProductId}
      `;
    });
    await page.reload();
    await page.locator('[data-merchant-v2="open-m25-preview"]').click();
    await expect(page.locator('[data-merchant-v2="preview-publish-button"]')).toBeDisabled();
    await expect(page.locator('[data-merchant-v2="preview-disabled-reason"]')).toBeVisible();
    await captureScreen(page, info, "m25-publish-unavailable", "ar", "light", 390, 844);

    // --- Carry-over 3.1: Verify M20 #product-stock uses honest "On-hand stock" / "المخزون الكلي" label ---
    await page.goto(`/ar/app/stores/${reservedStoreId}/products/${reservedProductId}`);
    await expect(page.getByLabel("المخزون الكلي", { exact: true })).toBeVisible();
    await expect(page.getByLabel("المخزون المتاح")).toHaveCount(0);
    await page.goto(`/en/app/stores/${reservedStoreId}/products/${reservedProductId}`);
    await expect(page.getByLabel("On-hand stock", { exact: true })).toBeVisible();
    await expect(page.locator('[data-merchant-v2="m20-stock-breakdown"]')).toContainText("On-hand stock");
    await expect(page.locator('[data-merchant-v2="m20-stock-breakdown"]')).toContainText("Available for new orders");

    // --- Carry-over 3.2: Live M21 Gallery Contrast (Light & Dark, AR) ---
    // Mandatory: never guard with `if (isEnabled())` — fail loudly if gallery or upload is unavailable!
    const galleryMandatory: ContrastMeasurement[] = [];
    const galleryInformational: ContrastMeasurement[] = [];
    const sampleMandatory = async (
      selector: string,
      meta: Omit<ContrastMeasurement, "foreground" | "background" | "ratio" | "pass">,
      property: "color" | "borderColor" = "color",
    ) => {
      const res = await measureContrast(page, selector, meta, property);
      expect(res, `${meta.label} (${meta.locale} ${meta.theme})`).not.toBeNull();
      if (res) {
        contrastResults.push(res);
        galleryMandatory.push(res);
        expect(res.pass, `${meta.label} ratio=${res.ratio} < ${res.required} (${meta.locale} ${meta.theme})`).toBe(true);
      }
    };

    const productPng = readFileSync("tests/fixtures/catalog-product.png");
    const coverPng = readFileSync("tests/fixtures/catalog-cover.png");
    await page.goto(`${productsBase}?new=1`);
    // Explicitly wait for React hydration before interacting with the gallery file input.
    await page.waitForFunction(() => {
      const el = document.querySelector("#new-product-name");
      return Boolean(el && Object.keys(el).some((key) => key.startsWith("__reactProps$")));
    });
    const gallery = page.locator('[data-merchant-v2="m21-gallery"]');
    await expect(gallery).toBeVisible({ timeout: 15_000 });
    const galleryInput = gallery.locator('input[multiple]');
    await expect(galleryInput).toBeAttached({ timeout: 15_000 });
    await expect(galleryInput).toBeEnabled({ timeout: 15_000 });

    const holdUpload = Promise.withResolvers<void>();
    let firstAttempt = true;
    await page.route(/\/api\/stores\/[^/]+\/media$/, async (route) => {
      const body = route.request().postDataJSON() as { filename?: string };
      if (body.filename === "contrast-pending.png") {
        await holdUpload.promise;
        await route.abort("failed");
        return;
      }
      if (body.filename === "contrast-fail.png" && firstAttempt) {
        firstAttempt = false;
        await route.abort("failed");
        return;
      }
      await route.continue();
    });

    // Upload 2 valid images so reorder/make-primary/remove are active
    await galleryInput.setInputFiles([
      { name: "contrast-one.png", mimeType: "image/png", buffer: productPng },
      { name: "contrast-two.png", mimeType: "image/png", buffer: coverPng },
    ]);
    await expect.poll(() => gallery.locator("img.media-preview").count(), { timeout: 20_000 }).toBe(2);
    // Select second image so make-primary, move-earlier, move-later, remove are all rendered
    await gallery.locator('button[id$="-1"], li:nth-child(2) button').first().click();
    await expect(page.locator('[data-merchant-v2="gallery-preview-sheet"]')).toBeVisible();
    for (const theme of ["light", "dark"] as const) {
      await captureScreen(page, info, "m21-gallery-controls", "ar", theme, 390, 844);
      await sampleMandatory('[data-merchant-v2="gallery-add-button"]', { label: "m21 add button", theme, locale: "ar", viewport: "390x844", required: 4.5 });
      await sampleMandatory('[data-merchant-v2="gallery-preview-heading"]', { label: "m21 preview heading", theme, locale: "ar", viewport: "390x844", required: 4.5 });
      await sampleMandatory('[data-merchant-v2="gallery-preview-close"]', { label: "m21 close preview", theme, locale: "ar", viewport: "390x844", required: 4.5 });
      await sampleMandatory('[data-merchant-v2="gallery-make-primary"]', { label: "m21 make primary", theme, locale: "ar", viewport: "390x844", required: 4.5 });
      await sampleMandatory('[data-merchant-v2="gallery-move-earlier"]', { label: "m21 move earlier (enabled)", theme, locale: "ar", viewport: "390x844", required: 4.5 });
      await sampleMandatory('[data-merchant-v2="gallery-remove-button"]', { label: "m21 remove button", theme, locale: "ar", viewport: "390x844", required: 4.5 });
    }
    // Separate informational disabled-control audit (WCAG 1.4.3 exempts inactive UI controls)
    for (const theme of ["light", "dark"] as const) {
      await settleMerchantTheme(page, theme);
      const disabledInfo = await measureContrast(page, '[data-merchant-v2="gallery-move-later"]', {
        label: "m21 move later (disabled info)", theme, locale: "ar", viewport: "390x844", required: 1.0,
      });
      expect(disabledInfo, `disabled info (${theme})`).not.toBeNull();
      if (disabledInfo) galleryInformational.push(disabledInfo);
    }

    // Upload a held image to measure active upload status text contrast
    await galleryInput.setInputFiles([
      { name: "contrast-pending.png", mimeType: "image/png", buffer: productPng },
    ]);
    await gallery.locator("li:nth-child(3) button").click();
    await expect(page.locator('[data-merchant-v2="gallery-status-text"]')).toBeVisible({ timeout: 10_000 });
    for (const theme of ["light", "dark"] as const) {
      await settleMerchantTheme(page, theme);
      await sampleMandatory('[data-merchant-v2="gallery-status-text"]', { label: "m21 upload status text", theme, locale: "ar", viewport: "390x844", required: 4.5 });
    }
    holdUpload.resolve();
    await expect(page.locator('[data-merchant-v2="gallery-error-notice"]')).toBeVisible({ timeout: 10_000 });
    for (const theme of ["light", "dark"] as const) {
      await captureScreen(page, info, "m21-gallery-error", "ar", theme, 390, 844);
      await sampleMandatory('[data-merchant-v2="gallery-failed-badge"]', { label: "m21 failed badge", theme, locale: "ar", viewport: "390x844", required: 4.5 });
      await sampleMandatory('[data-merchant-v2="gallery-error-notice"]', { label: "m21 error notice", theme, locale: "ar", viewport: "390x844", required: 4.5 });
      await sampleMandatory('[data-merchant-v2="gallery-retry-button"]', { label: "m21 retry button", theme, locale: "ar", viewport: "390x844", required: 4.5 });
    }
    await page.unroute(/\/api\/stores\/[^/]+\/media$/);

    // Hard acceptance assertions — fail CI if any required measurement is missing or empty!
    expect(galleryMandatory.length, "M21 mandatory WCAG contrast measurements").toBe(20);
    expect(galleryInformational.length, "M21 informational disabled measurements").toBe(2);
    expect(galleryMandatory.every((m) => m.pass)).toBe(true);
    const requiredM21Labels = [
      "m21 add button",
      "m21 preview heading",
      "m21 close preview",
      "m21 make primary",
      "m21 move earlier (enabled)",
      "m21 remove button",
      "m21 upload status text",
      "m21 failed badge",
      "m21 error notice",
      "m21 retry button",
    ];
    for (const label of requiredM21Labels) {
      for (const theme of ["light", "dark"] as const) {
        expect(
          galleryMandatory.some((m) => m.label === label && m.theme === theme && m.pass),
          `Missing M21 measurement: ${label} (${theme})`,
        ).toBe(true);
      }
    }

    writeFileSync(
      info.outputPath("m21-gallery-contrast.json"),
      JSON.stringify(
        {
          summary: {
            mandatoryCount: galleryMandatory.length,
            mandatoryPassed: galleryMandatory.filter((m) => m.pass).length,
            mandatoryFailed: galleryMandatory.filter((m) => !m.pass).length,
            informationalCount: galleryInformational.length,
            totalCount: galleryMandatory.length + galleryInformational.length,
          },
          mandatory: galleryMandatory,
          informational: galleryInformational,
        },
        null,
        2,
      ),
    );

    writeFileSync(info.outputPath("merchant-v2-catalog-contrast.json"), JSON.stringify(contrastResults, null, 2));
  } finally {
    await withE2eDatabase(async (sql) => {
      await sql`delete from inventory_reservations where store_id = ${reservedStoreId}`;
      await sql`delete from orders where store_id = ${reservedStoreId}`;
      await sql`delete from checkout_quotes where store_id = ${reservedStoreId}`;
      await sql`delete from checkout_carts where store_id = ${reservedStoreId}`;
      await sql`delete from inventory where store_id = ${reservedStoreId}`;
      await sql`delete from product_skus where store_id = ${reservedStoreId}`;
      await sql`delete from products where store_id = ${reservedStoreId}`;
      await sql`delete from categories where store_id = ${reservedStoreId}`;
      await sql`delete from memberships where store_id in (${emptyStoreId}, ${reservedStoreId})`;
      await sql`delete from stores where id in (${emptyStoreId}, ${reservedStoreId})`;
    });
  }
});
