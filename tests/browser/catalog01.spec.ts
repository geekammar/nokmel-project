import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";
const png = readFileSync("tests/fixtures/catalog-product.png");

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for catalog browser tests.");

async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector("form, .order-actions, .channel-panel");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function login(page: Page, email: string, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  const preauth = (await page.context().cookies()).find(
    (cookie) => cookie.name === PREAUTH_COOKIE,
  )?.value;
  if (!preauth) throw new Error("The login page did not issue a pre-authentication cookie.");
  const response = await page.request.post("/api/auth/login", {
    headers: {
      origin: new URL(page.url()).origin,
      [CSRF_HEADER]: preauth,
    },
    data: { email, password, locale },
  });
  expect(response.status()).toBe(200);
  await page.goto(`/${locale}/app`);
  await expect(page).toHaveURL(new RegExp(`/${locale}/app$`));
}

async function openStore(page: Page, name: RegExp, locale: "ar" | "en") {
  const link = page.locator(".store-card", { hasText: name })
    .getByRole("link", { name: locale === "ar" ? "فتح المتجر" : "Open store" });
  const href = await link.getAttribute("href");
  if (!href) throw new Error("The store card did not expose a destination.");
  await page.goto(new URL(href, page.url()).toString(), { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function openTranslation(page: Page, locale: "ar" | "en") {
  const title = locale === "ar" ? "الترجمة إلى اللغة الأخرى" : "Translation into the other language";
  const details = page.locator("details.advanced-options", { hasText: title });
  if ((await details.getAttribute("open")) === null) {
    await details.locator("summary").click();
  }
}

async function setInventoryTracking(
  page: Page,
  locale: "ar" | "en",
  storeId: string,
  enabled: boolean,
) {
  const copy = locale === "ar"
    ? {
        enabled: "تتبّع المخزون وخصمه عند التنفيذ",
        review: "راجعت الرصيد الفعلي والحجوزات النشطة وأؤكد إعادة تفعيل التتبّع",
        save: "حفظ طريقة البيع",
        saved: "حُفظت طريقة البيع",
      }
    : {
        enabled: "Track inventory and deduct it on fulfillment",
        review: "I reviewed on-hand stock and active reservations and confirm re-enabling tracking",
        save: "Save sales process",
        saved: "Sales process saved",
      };
  await page.goto(`/${locale}/app/stores/${storeId}/settings/fulfillment`);
  await waitForHydration(page);
  const tracking = page.getByRole("checkbox", { name: copy.enabled });
  await expect(tracking).toBeVisible({ timeout: 30_000 });
  if ((await tracking.isChecked()) === enabled) return;
  if (enabled) await tracking.check();
  else await tracking.uncheck();
  if (enabled) {
    await page.getByRole("checkbox", { name: copy.review }).check();
  }
  await page.getByRole("button", { name: copy.save }).click();
  await expect(page.getByText(copy.saved, { exact: false })).toBeVisible({ timeout: 30_000 });
}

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

async function setStoreStatus(storeId: string, status: "active" | "suspended") {
  await withE2eDatabase((sql) =>
    sql.unsafe("update stores set status = $1::store_status where id = $2", [status, storeId]),
  );
}

async function storeFixture(name: string): Promise<{ storeId: string; productId: string | null }> {
  return withE2eDatabase(async (sql) => {
    const [row] = await sql.unsafe(
      "select s.id as store_id, (select p.id from products p where p.store_id = s.id order by p.created_at limit 1) as product_id from stores s where s.name = $1 limit 1",
      [name],
    );
    if (!row) throw new Error(`Store fixture not found: ${name}`);
    return {
      storeId: String(row.store_id),
      productId: row.product_id ? String(row.product_id) : null,
    };
  });
}

test("CATALOG-01: no-category journey keeps the draft and returns from category creation", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-h@example.test", "ar");
  await openStore(page, /Store H|متجر ح/, "ar");
  const storeId = storeIdOf(page);

  await page.goto(`/ar/app/stores/${storeId}/products`);
  await waitForHydration(page);

  // One page title and one description: the panel no longer repeats them.
  await expect(page.getByRole("heading", { level: 1, name: "المنتجات" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "المنتجات" })).toHaveCount(0);
  await expect(page.getByText("كل منتج له صنف افتراضي واحد ومخزون واحد. أنشئ مسودة ثم راجعها وانشرها.")).toHaveCount(1);

  // A clean visit does not claim that anything was restored.
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toHaveCount(0);

  // Even a stored but empty draft object is not "restored input".
  await page.evaluate((id) => {
    window.sessionStorage.setItem(`nokmel:product-draft:${id}`, JSON.stringify({
      categoryId: "", nameAr: "", nameEn: "", slug: "", descriptionAr: "",
      descriptionEn: "", price: "", stock: "0",
    }));
  }, storeId);
  await page.reload();
  await waitForHydration(page);
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toHaveCount(0);
  await expect(page.getByLabel("اسم المنتج بالعربية")).toHaveValue("");

  await expect(page.locator(".product-create-actions").getByRole("link", { name: "إضافة قسم والمتابعة" })).toBeVisible();
  await expect(page.locator(".product-create-actions").getByRole("button", { name: "إنشاء مسودة" })).toBeDisabled();

  await page.getByLabel("اسم المنتج بالعربية").fill("شاي كتالوج");
  await page.getByLabel("اسم المنتج بالإنجليزية").fill("Catalog tea");
  await page.getByLabel("رابط المنتج").fill("catalog01-tea");
  await page.getByLabel("الوصف بالعربية").fill("وصف تجريبي لمسار القسم.");
  await page.getByLabel("الوصف بالإنجليزية").fill("Synthetic description for the category journey.");
  await page.getByLabel("السعر").fill("45.00");
  await page.getByLabel("المخزون المتاح").fill("7");
  await expectNoHorizontalScroll(page, 390);

  const addCategory = page.locator(".product-create-actions").getByRole("link", { name: "إضافة قسم والمتابعة" });
  await addCategory.scrollIntoViewIfNeeded();
  await addCategory.click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/categories\\?from=product$`));
  await expect(page.getByText("أنشئ القسم ثم عُد إلى مسودة المنتج")).toBeVisible();
  await expectNoHorizontalScroll(page, 390);
  await waitForHydration(page);

  await page.getByLabel("اسم القسم بالعربية").fill("مشروبات كتالوج");
  await page.getByLabel("اسم القسم بالإنجليزية").fill("Catalog drinks");
  await page.getByLabel("رابط القسم").fill("catalog-drinks");
  await page.getByRole("button", { name: "إضافة قسم" }).click();
  await expect(page.getByText("مشروبات كتالوج")).toBeVisible({ timeout: 30_000 });

  await page.getByRole("link", { name: "العودة إلى مسودة المنتج" }).first().click();
  await expect(page).toHaveURL(`/ar/app/stores/${storeId}/products?new=1`);
  await waitForHydration(page);

  // The message appears only for actual restored input.
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toBeVisible();
  await expect(page.getByLabel("اسم المنتج بالعربية")).toHaveValue("شاي كتالوج");
  await expect(page.getByLabel("اسم المنتج بالإنجليزية")).toHaveValue("Catalog tea");
  await expect(page.getByLabel("رابط المنتج")).toHaveValue("catalog01-tea");
  await expect(page.getByLabel("الوصف بالعربية")).toHaveValue("وصف تجريبي لمسار القسم.");
  await expect(page.getByLabel("الوصف بالإنجليزية")).toHaveValue("Synthetic description for the category journey.");
  await expect(page.getByLabel("السعر")).toHaveValue("45.00");
  await expect(page.getByLabel("المخزون المتاح")).toHaveValue("7");

  // Reauthentication returns to focused creation and keeps the session draft.
  const draftDestination = `/ar/app/stores/${storeId}/products?new=1`;
  await page.context().clearCookies();
  await page.goto(draftDestination);
  await expect(page).toHaveURL(`/ar/login?next=${encodeURIComponent(draftDestination)}`);
  await page.getByLabel("البريد الإلكتروني").fill("merchant-h@example.test");
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "تسجيل الدخول" }).click();
  await expect(page).toHaveURL(draftDestination);
  await expect(page.getByLabel("اسم المنتج بالإنجليزية")).toHaveValue("Catalog tea");

  // Editing after the restore dismisses the restore notice instead of leaving
  // it as a permanent banner.
  await page.getByLabel("اسم المنتج بالعربية").fill("شاي كتالوج ");
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toHaveCount(0);
  await page.getByLabel("اسم المنتج بالعربية").fill("شاي كتالوج");

  // Reload keeps the same non-sensitive draft and values.
  await page.reload();
  await waitForHydration(page);
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toBeVisible();
  await expect(page.getByLabel("اسم المنتج بالإنجليزية")).toHaveValue("Catalog tea");
  await expectNoHorizontalScroll(page, 390);

  // Create the draft and confirm its buyer visibility is explained.
  await page.getByRole("button", { name: "إنشاء مسودة" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/[0-9a-f-]+$`), {
    timeout: 30_000,
  });
  await waitForHydration(page);
  await expect(page.locator(".badge-draft")).toHaveText("مسودة");
  await expect(page.locator(".product-status-summary")).toContainText("مسودة: تظهر لك فقط في لوحة التاجر");
  await expect(page.locator(".product-status-summary").getByRole("link", { name: "عرض في معاينة المتجر" })).toBeVisible();

  const productName = "شاي كتالوج";
  await page.goto(`/ar/app/stores/${storeId}/preview?lang=ar`);
  await expect(page.getByRole("heading", { level: 3, name: productName })).toHaveCount(0);
  await expect(page.getByText("لا توجد منتجات منشورة بعد.")).toBeVisible();

  mkdirSync("docs/evidence/catalog01", { recursive: true });
  await page.screenshot({ path: "docs/evidence/catalog01/after-empty-preview-ar-390.png", fullPage: true });
});

test("CATALOG-01: upload and offline failures keep inputs, then published edits stay published", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-a@example.test", "en");
  await openStore(page, /Store A/, "en");
  const storeId = storeIdOf(page);

  await page.goto(`/en/app/stores/${storeId}/products`);
  await waitForHydration(page);
  await page.getByLabel("Product name in Arabic").fill("شاي محرر كتالوج");
  await page.getByLabel("Product name in English").fill("Catalog editor tea");
  await page.getByLabel("Product link").fill(`catalog01-editor-${Date.now()}`);
  await page.getByLabel("Description in Arabic").fill("وصف عربي تجريبي.");
  await page.getByLabel("Description in English").fill("Synthetic English description.");
  await page.getByLabel("Price").fill("60.00");
  await page.getByLabel("On-hand stock").fill("5");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(new RegExp(`/en/app/stores/${storeId}/products/[0-9a-f-]+$`));
  await waitForHydration(page);

  await expect(page.locator(".badge-draft")).toHaveText("Draft");
  await expect(page.locator(".product-status-summary")).toContainText("Draft: only you can see it");
  await expect(page.locator(".product-status-summary").getByRole("link", { name: "View in store preview" })).toBeVisible();
  await expectNoHorizontalScroll(page, 390);

  // A failed image slot can be retried without losing the other product fields.
  const gallery = page.getByRole("region", { name: "Product images" });
  await page.route("**/api/stores/*/media", (route) => route.abort());
  await gallery.locator('input[multiple]').setInputFiles({
    name: "catalog-editor.png",
    mimeType: "image/png",
    buffer: png,
  });
  await gallery.getByRole("button", { name: "Product image 1, Upload failed" }).click();
  await expect(gallery.getByRole("alert")).toContainText("Couldn't reach the server");
  await expect(page.getByLabel("Product name in English")).toHaveValue("Catalog editor tea");
  await expect(page.getByLabel("Price")).toHaveValue("60.00");
  await page.unroute("**/api/stores/*/media");

  await gallery.getByRole("button", { name: "Retry upload" }).click();
  await expect(page.locator(".media-preview")).toBeVisible();

  // Saving while offline keeps the new value and explains the failure; the
  // retry succeeds after reconnecting.
  await openTranslation(page, "en");
  await page.getByLabel("Product name in English").fill("Catalog editor tea offline");
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.locator(".form-error")).toContainText("Couldn't reach the server");
  await expect(page.getByLabel("Product name in English")).toHaveValue("Catalog editor tea offline");
  await page.context().setOffline(false);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Product saved.")).toBeVisible();

  // Publish, then edit the published product through another failed save.
  await page.getByRole("button", { name: "Publish product" }).click();
  await expect(page.locator(".badge-published")).toHaveText("Published");
  await expect(page.locator(".product-status-summary")).toContainText("Published: it now appears in the store preview");
  await expect(page.locator(".product-status-summary-published")).toBeVisible();

  await page.getByLabel("Product name in Arabic").fill("شاي محرر كتالوج محدّث");
  await openTranslation(page, "en");
  await page.getByLabel("Description in English").fill("Updated after publishing.");
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.locator(".form-error")).toContainText("Couldn't reach the server");
  await expect(page.getByLabel("Product name in Arabic")).toHaveValue("شاي محرر كتالوج محدّث");
  await expect(page.getByLabel("Description in English")).toHaveValue("Updated after publishing.");
  await page.context().setOffline(false);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Product saved.")).toBeVisible();
  await expect(page.locator(".badge-published")).toHaveText("Published");

  // The published edit reaches the buyer projection and the localized price.
  await page.goto(`/en/app/stores/${storeId}/preview?lang=en`);
  await expect(page.getByRole("heading", { level: 3, name: "Catalog editor tea offline" })).toBeVisible();
  await expect(page.getByText("Updated after publishing.")).toBeVisible();
  await expect(page.getByText("Egyptian pound (EGP)")).toBeVisible();
  await expectNoHorizontalScroll(page, 390);
  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalScroll(page, 320);
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoHorizontalScroll(page, 360);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expectNoHorizontalScroll(page, 1280);
});

test("WP-B: create a category without leaving or losing the product draft", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-h@example.test", "ar");
  await openStore(page, /Store H|متجر ح/, "ar");
  const storeId = storeIdOf(page);
  const suffix = Date.now();
  const productName = `شمعة ياسمين ${suffix}`;
  const categoryName = `شموع وهدايا ${suffix}`;
  const destination = `/ar/app/stores/${storeId}/products?new=1`;
  await page.goto(destination);
  await waitForHydration(page);
  await page.getByLabel("اسم المنتج بالعربية").fill(productName);
  await page.getByLabel("اسم المنتج بالإنجليزية").fill(`Jasmine candle ${suffix}`);
  await page.getByLabel("رابط المنتج").fill(`wp-b-candle-${suffix}`);
  await page.getByLabel("السعر").fill("250.00");

  const trigger = page.getByRole("button", { name: "أضف قسمًا هنا" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "قسم جديد" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.getByLabel("اسم المنتج بالعربية")).toHaveValue(productName);

  await trigger.click();
  await dialog.getByRole("button", { name: "إضافة قسم", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("اسم القسم بالعربية").fill(categoryName);
  await dialog.getByLabel("اسم القسم بالإنجليزية").fill(`Candles and gifts ${suffix}`);
  await dialog.getByLabel("رابط القسم").fill(`wp-b-gifts-${suffix}`);
  await dialog.getByRole("button", { name: "إضافة قسم", exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(destination);
  await expect(page.getByText("تمت إضافة القسم واختياره لهذا المنتج.")).toBeVisible();
  await expect(page.locator("#new-product-category option:checked")).toHaveText(categoryName);
  await expect(page.getByLabel("اسم المنتج بالعربية")).toHaveValue(productName);
  await expect(page.getByLabel("السعر")).toHaveValue("250.00");
  await expectNoHorizontalScroll(page, 360);
  await page.getByRole("button", { name: "إنشاء مسودة" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/[0-9a-f-]+import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";
const png = readFileSync("tests/fixtures/catalog-product.png");

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for catalog browser tests.");

async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector("form, .order-actions, .channel-panel");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function login(page: Page, email: string, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  const preauth = (await page.context().cookies()).find(
    (cookie) => cookie.name === PREAUTH_COOKIE,
  )?.value;
  if (!preauth) throw new Error("The login page did not issue a pre-authentication cookie.");
  const response = await page.request.post("/api/auth/login", {
    headers: {
      origin: new URL(page.url()).origin,
      [CSRF_HEADER]: preauth,
    },
    data: { email, password, locale },
  });
  expect(response.status()).toBe(200);
  await page.goto(`/${locale}/app`);
  await expect(page).toHaveURL(new RegExp(`/${locale}/app$`));
}

async function openStore(page: Page, name: RegExp, locale: "ar" | "en") {
  const link = page.locator(".store-card", { hasText: name })
    .getByRole("link", { name: locale === "ar" ? "فتح المتجر" : "Open store" });
  const href = await link.getAttribute("href");
  if (!href) throw new Error("The store card did not expose a destination.");
  await page.goto(new URL(href, page.url()).toString(), { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function openTranslation(page: Page, locale: "ar" | "en") {
  const title = locale === "ar" ? "الترجمة إلى اللغة الأخرى" : "Translation into the other language";
  const details = page.locator("details.advanced-options", { hasText: title });
  if ((await details.getAttribute("open")) === null) {
    await details.locator("summary").click();
  }
}

async function setInventoryTracking(
  page: Page,
  locale: "ar" | "en",
  storeId: string,
  enabled: boolean,
) {
  const copy = locale === "ar"
    ? {
        enabled: "تتبّع المخزون وخصمه عند التنفيذ",
        review: "راجعت الرصيد الفعلي والحجوزات النشطة وأؤكد إعادة تفعيل التتبّع",
        save: "حفظ طريقة البيع",
        saved: "حُفظت طريقة البيع",
      }
    : {
        enabled: "Track inventory and deduct it on fulfillment",
        review: "I reviewed on-hand stock and active reservations and confirm re-enabling tracking",
        save: "Save sales process",
        saved: "Sales process saved",
      };
  await page.goto(`/${locale}/app/stores/${storeId}/settings/fulfillment`);
  await waitForHydration(page);
  const tracking = page.getByRole("checkbox", { name: copy.enabled });
  await expect(tracking).toBeVisible({ timeout: 30_000 });
  if ((await tracking.isChecked()) === enabled) return;
  if (enabled) await tracking.check();
  else await tracking.uncheck();
  if (enabled) {
    await page.getByRole("checkbox", { name: copy.review }).check();
  }
  await page.getByRole("button", { name: copy.save }).click();
  await expect(page.getByText(copy.saved, { exact: false })).toBeVisible({ timeout: 30_000 });
}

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

async function setStoreStatus(storeId: string, status: "active" | "suspended") {
  await withE2eDatabase((sql) =>
    sql.unsafe("update stores set status = $1::store_status where id = $2", [status, storeId]),
  );
}

async function storeFixture(name: string): Promise<{ storeId: string; productId: string | null }> {
  return withE2eDatabase(async (sql) => {
    const [row] = await sql.unsafe(
      "select s.id as store_id, (select p.id from products p where p.store_id = s.id order by p.created_at limit 1) as product_id from stores s where s.name = $1 limit 1",
      [name],
    );
    if (!row) throw new Error(`Store fixture not found: ${name}`);
    return {
      storeId: String(row.store_id),
      productId: row.product_id ? String(row.product_id) : null,
    };
  });
}

test("CATALOG-01: no-category journey keeps the draft and returns from category creation", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-h@example.test", "ar");
  await openStore(page, /Store H|متجر ح/, "ar");
  const storeId = storeIdOf(page);

  await page.goto(`/ar/app/stores/${storeId}/products`);
  await waitForHydration(page);

  // One page title and one description: the panel no longer repeats them.
  await expect(page.getByRole("heading", { level: 1, name: "المنتجات" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "المنتجات" })).toHaveCount(0);
  await expect(page.getByText("كل منتج له صنف افتراضي واحد ومخزون واحد. أنشئ مسودة ثم راجعها وانشرها.")).toHaveCount(1);

  // A clean visit does not claim that anything was restored.
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toHaveCount(0);

  // Even a stored but empty draft object is not "restored input".
  await page.evaluate((id) => {
    window.sessionStorage.setItem(`nokmel:product-draft:${id}`, JSON.stringify({
      categoryId: "", nameAr: "", nameEn: "", slug: "", descriptionAr: "",
      descriptionEn: "", price: "", stock: "0",
    }));
  }, storeId);
  await page.reload();
  await waitForHydration(page);
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toHaveCount(0);
  await expect(page.getByLabel("اسم المنتج بالعربية")).toHaveValue("");

  await expect(page.locator(".product-create-actions").getByRole("link", { name: "إضافة قسم والمتابعة" })).toBeVisible();
  await expect(page.locator(".product-create-actions").getByRole("button", { name: "إنشاء مسودة" })).toBeDisabled();

  await page.getByLabel("اسم المنتج بالعربية").fill("شاي كتالوج");
  await page.getByLabel("اسم المنتج بالإنجليزية").fill("Catalog tea");
  await page.getByLabel("رابط المنتج").fill("catalog01-tea");
  await page.getByLabel("الوصف بالعربية").fill("وصف تجريبي لمسار القسم.");
  await page.getByLabel("الوصف بالإنجليزية").fill("Synthetic description for the category journey.");
  await page.getByLabel("السعر").fill("45.00");
  await page.getByLabel("المخزون المتاح").fill("7");
  await expectNoHorizontalScroll(page, 390);

  const addCategory = page.locator(".product-create-actions").getByRole("link", { name: "إضافة قسم والمتابعة" });
  await addCategory.scrollIntoViewIfNeeded();
  await addCategory.click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/categories\\?from=product$`));
  await expect(page.getByText("أنشئ القسم ثم عُد إلى مسودة المنتج")).toBeVisible();
  await expectNoHorizontalScroll(page, 390);
  await waitForHydration(page);

  await page.getByLabel("اسم القسم بالعربية").fill("مشروبات كتالوج");
  await page.getByLabel("اسم القسم بالإنجليزية").fill("Catalog drinks");
  await page.getByLabel("رابط القسم").fill("catalog-drinks");
  await page.getByRole("button", { name: "إضافة قسم" }).click();
  await expect(page.getByText("مشروبات كتالوج")).toBeVisible({ timeout: 30_000 });

  await page.getByRole("link", { name: "العودة إلى مسودة المنتج" }).first().click();
  await expect(page).toHaveURL(`/ar/app/stores/${storeId}/products?new=1`);
  await waitForHydration(page);

  // The message appears only for actual restored input.
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toBeVisible();
  await expect(page.getByLabel("اسم المنتج بالعربية")).toHaveValue("شاي كتالوج");
  await expect(page.getByLabel("اسم المنتج بالإنجليزية")).toHaveValue("Catalog tea");
  await expect(page.getByLabel("رابط المنتج")).toHaveValue("catalog01-tea");
  await expect(page.getByLabel("الوصف بالعربية")).toHaveValue("وصف تجريبي لمسار القسم.");
  await expect(page.getByLabel("الوصف بالإنجليزية")).toHaveValue("Synthetic description for the category journey.");
  await expect(page.getByLabel("السعر")).toHaveValue("45.00");
  await expect(page.getByLabel("المخزون المتاح")).toHaveValue("7");

  // Reauthentication returns to focused creation and keeps the session draft.
  const draftDestination = `/ar/app/stores/${storeId}/products?new=1`;
  await page.context().clearCookies();
  await page.goto(draftDestination);
  await expect(page).toHaveURL(`/ar/login?next=${encodeURIComponent(draftDestination)}`);
  await page.getByLabel("البريد الإلكتروني").fill("merchant-h@example.test");
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "تسجيل الدخول" }).click();
  await expect(page).toHaveURL(draftDestination);
  await expect(page.getByLabel("اسم المنتج بالإنجليزية")).toHaveValue("Catalog tea");

  // Editing after the restore dismisses the restore notice instead of leaving
  // it as a permanent banner.
  await page.getByLabel("اسم المنتج بالعربية").fill("شاي كتالوج ");
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toHaveCount(0);
  await page.getByLabel("اسم المنتج بالعربية").fill("شاي كتالوج");

  // Reload keeps the same non-sensitive draft and values.
  await page.reload();
  await waitForHydration(page);
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toBeVisible();
  await expect(page.getByLabel("اسم المنتج بالإنجليزية")).toHaveValue("Catalog tea");
  await expectNoHorizontalScroll(page, 390);

  // Create the draft and confirm its buyer visibility is explained.
  await page.getByRole("button", { name: "إنشاء مسودة" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/[0-9a-f-]+$`), {
    timeout: 30_000,
  });
  await waitForHydration(page);
  await expect(page.locator(".badge-draft")).toHaveText("مسودة");
  await expect(page.locator(".product-status-summary")).toContainText("مسودة: تظهر لك فقط في لوحة التاجر");
  await expect(page.locator(".product-status-summary").getByRole("link", { name: "عرض في معاينة المتجر" })).toBeVisible();

  const productName = "شاي كتالوج";
  await page.goto(`/ar/app/stores/${storeId}/preview?lang=ar`);
  await expect(page.getByRole("heading", { level: 3, name: productName })).toHaveCount(0);
  await expect(page.getByText("لا توجد منتجات منشورة بعد.")).toBeVisible();

  mkdirSync("docs/evidence/catalog01", { recursive: true });
  await page.screenshot({ path: "docs/evidence/catalog01/after-empty-preview-ar-390.png", fullPage: true });
});

test("CATALOG-01: upload and offline failures keep inputs, then published edits stay published", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-a@example.test", "en");
  await openStore(page, /Store A/, "en");
  const storeId = storeIdOf(page);

  await page.goto(`/en/app/stores/${storeId}/products`);
  await waitForHydration(page);
  await page.getByLabel("Product name in Arabic").fill("شاي محرر كتالوج");
  await page.getByLabel("Product name in English").fill("Catalog editor tea");
  await page.getByLabel("Product link").fill(`catalog01-editor-${Date.now()}`);
  await page.getByLabel("Description in Arabic").fill("وصف عربي تجريبي.");
  await page.getByLabel("Description in English").fill("Synthetic English description.");
  await page.getByLabel("Price").fill("60.00");
  await page.getByLabel("On-hand stock").fill("5");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(new RegExp(`/en/app/stores/${storeId}/products/[0-9a-f-]+$`));
  await waitForHydration(page);

  await expect(page.locator(".badge-draft")).toHaveText("Draft");
  await expect(page.locator(".product-status-summary")).toContainText("Draft: only you can see it");
  await expect(page.locator(".product-status-summary").getByRole("link", { name: "View in store preview" })).toBeVisible();
  await expectNoHorizontalScroll(page, 390);

  // A failed image slot can be retried without losing the other product fields.
  const gallery = page.getByRole("region", { name: "Product images" });
  await page.route("**/api/stores/*/media", (route) => route.abort());
  await gallery.locator('input[multiple]').setInputFiles({
    name: "catalog-editor.png",
    mimeType: "image/png",
    buffer: png,
  });
  await gallery.getByRole("button", { name: "Product image 1, Upload failed" }).click();
  await expect(gallery.getByRole("alert")).toContainText("Couldn't reach the server");
  await expect(page.getByLabel("Product name in English")).toHaveValue("Catalog editor tea");
  await expect(page.getByLabel("Price")).toHaveValue("60.00");
  await page.unroute("**/api/stores/*/media");

  await gallery.getByRole("button", { name: "Retry upload" }).click();
  await expect(page.locator(".media-preview")).toBeVisible();

  // Saving while offline keeps the new value and explains the failure; the
  // retry succeeds after reconnecting.
  await openTranslation(page, "en");
  await page.getByLabel("Product name in English").fill("Catalog editor tea offline");
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.locator(".form-error")).toContainText("Couldn't reach the server");
  await expect(page.getByLabel("Product name in English")).toHaveValue("Catalog editor tea offline");
  await page.context().setOffline(false);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Product saved.")).toBeVisible();

  // Publish, then edit the published product through another failed save.
  await page.getByRole("button", { name: "Publish product" }).click();
  await expect(page.locator(".badge-published")).toHaveText("Published");
  await expect(page.locator(".product-status-summary")).toContainText("Published: it now appears in the store preview");
  await expect(page.locator(".product-status-summary-published")).toBeVisible();

  await page.getByLabel("Product name in Arabic").fill("شاي محرر كتالوج محدّث");
  await openTranslation(page, "en");
  await page.getByLabel("Description in English").fill("Updated after publishing.");
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.locator(".form-error")).toContainText("Couldn't reach the server");
  await expect(page.getByLabel("Product name in Arabic")).toHaveValue("شاي محرر كتالوج محدّث");
  await expect(page.getByLabel("Description in English")).toHaveValue("Updated after publishing.");
  await page.context().setOffline(false);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Product saved.")).toBeVisible();
  await expect(page.locator(".badge-published")).toHaveText("Published");

  // The published edit reaches the buyer projection and the localized price.
  await page.goto(`/en/app/stores/${storeId}/preview?lang=en`);
  await expect(page.getByRole("heading", { level: 3, name: "Catalog editor tea offline" })).toBeVisible();
  await expect(page.getByText("Updated after publishing.")).toBeVisible();
  await expect(page.getByText("Egyptian pound (EGP)")).toBeVisible();
  await expectNoHorizontalScroll(page, 390);
  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalScroll(page, 320);
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoHorizontalScroll(page, 360);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expectNoHorizontalScroll(page, 1280);
});

));
  await expect(page.locator(".badge-draft")).toBeVisible();
});

test("CATALOG-01: compact list separates publication from availability and respects tracking", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 320, height: 800 });
  await login(page, "merchant-h@example.test", "ar");
  await openStore(page, /Store H|متجر ح/, "ar");
  const storeId = storeIdOf(page);
  const run = Date.now();
  const longName = `منتج القائمة المضغوطة ذو الاسم الطويل جدًا للتحقق من الالتفاف ${run}`;
  const longNameEn = `Compact catalog product with a long name ${run}`;
  const publishedSlug = `mx-d-published-${run}`;
  const draftName = `منتج مسودة بدون صورة ${run}`;
  const draftNameEn = `Draft product without an image ${run}`;
  const draftSlug = `mx-d-draft-${run}`;

  await setInventoryTracking(page, "ar", storeId, true);
  await page.goto(`/ar/app/stores/${storeId}/products`);
  await waitForHydration(page);

  if ((await page.locator("#new-product-category").count()) === 0) {
    await page.goto(`/ar/app/stores/${storeId}/products/categories?from=product`);
    await waitForHydration(page);
    await page.getByLabel("اسم القسم بالعربية").fill(`أقسام القائمة ${run}`);
    await page.getByLabel("اسم القسم بالإنجليزية").fill(`List categories ${run}`);
    await page.getByLabel("رابط القسم").fill(`mx-d-category-${run}`);
    await page.getByRole("button", { name: "إضافة قسم" }).click();
    await expect(page.getByText(`أقسام القائمة ${run}`)).toBeVisible({ timeout: 30_000 });
    await page.getByRole("link", { name: "العودة إلى مسودة المنتج" }).first().click();
    await expect(page).toHaveURL(`/ar/app/stores/${storeId}/products?new=1`);
    await waitForHydration(page);
  }

  await page.getByLabel("اسم المنتج بالعربية").fill(longName);
  await openTranslation(page, "ar");
  await page.getByLabel("اسم المنتج بالإنجليزية").fill(longNameEn);
  await page.getByLabel("الوصف بالعربية").fill("وصف تجريبي لمنتج طويل الاسم بدون صورة.");
  await page.getByLabel("الوصف بالإنجليزية").fill("Synthetic long-name product without an image.");
  await page.getByLabel("رابط المنتج").fill(publishedSlug);
  await page.getByLabel("السعر").fill("123.45");
  await page.getByLabel("المخزون المتاح").fill("0");
  const requiredTranslation = page.getByLabel("اسم المنتج بالإنجليزية");
  const createTranslation = page.locator("details.advanced-options", {
    hasText: "الترجمة إلى اللغة الأخرى",
  });
  await requiredTranslation.clear();
  await createTranslation.locator("summary").click();
  await expect(requiredTranslation).toBeHidden();
  await page.getByRole("button", { name: "إنشاء مسودة" }).click();
  await expect(requiredTranslation).toBeFocused();
  await requiredTranslation.fill(longNameEn);
  await page.getByRole("button", { name: "إنشاء مسودة" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/[0-9a-f-]+$`), {
    timeout: 30_000,
  });
  await waitForHydration(page);
  await expect(page.getByRole("heading", { level: 1, name: longName })).toBeVisible();

  const translation = page.locator("details.advanced-options", {
    hasText: "الترجمة إلى اللغة الأخرى",
  });
  await expect(translation.locator("summary")).toBeVisible();
  await expect(page.getByLabel("اسم المنتج بالإنجليزية")).toBeVisible();
  await translation.locator("summary").click();
  await expect(translation).not.toHaveAttribute("open");
  await openTranslation(page, "ar");
  await expect(page.getByLabel("اسم المنتج بالإنجليزية")).toHaveValue(longNameEn);
  await expect(page.getByLabel("الوصف بالإنجليزية")).toHaveValue(
    "Synthetic long-name product without an image.",
  );
  await expect(page.getByRole("button", { name: "حفظ التغييرات" })).toBeVisible();
  await page.getByRole("button", { name: "نشر المنتج" }).click();
  await expect(page.locator(".badge-published")).toHaveText("منشور", { timeout: 30_000 });

  await page.goto(`/ar/app/stores/${storeId}/products`);
  await waitForHydration(page);
  await page.getByLabel("اسم المنتج بالعربية").fill(draftName);
  await openTranslation(page, "ar");
  await page.getByLabel("اسم المنتج بالإنجليزية").fill(draftNameEn);
  await page.getByLabel("رابط المنتج").fill(draftSlug);
  await page.getByLabel("السعر").fill("10.00");
  await page.getByLabel("المخزون المتاح").fill("0");
  await page.getByRole("button", { name: "إنشاء مسودة" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/[0-9a-f-]+$`), {
    timeout: 30_000,
  });
  await page.goto(`/ar/app/stores/${storeId}/products`);
  await waitForHydration(page);

  const publishedRow = page.getByRole("listitem").filter({ hasText: longName });
  const draftRow = page.getByRole("listitem").filter({ hasText: draftName });
  await expect(publishedRow).toContainText("منشور");
  await expect(publishedRow).toContainText("نفد المخزون");
  await expect(publishedRow).toContainText("المخزون على الرف");
  await expect(publishedRow).toContainText("ج.م");
  await expect(publishedRow.getByRole("img", { name: "لا توجد صورة" })).toBeVisible();
  await expect(publishedRow).not.toContainText(publishedSlug);
  await expect(page.getByText(publishedSlug)).toHaveCount(0);
  await expect(page.getByText(draftSlug)).toHaveCount(0);
  await expect(draftRow).toContainText("مسودة");
  await expect(draftRow).toContainText("غير منشور بعد");
  await expectNoHorizontalScroll(page, 320);

  await page.goto(`/en/app/stores/${storeId}/products`);
  await waitForHydration(page);
  const enPublishedRow = page.getByRole("listitem").filter({ hasText: longNameEn });
  await expect(enPublishedRow).toContainText("Published");
  await expect(enPublishedRow).toContainText("Out of stock");
  await expect(enPublishedRow).toContainText("On-hand stock");
  await expect(enPublishedRow).toContainText("EGP");
  await expectNoHorizontalScroll(page, 320);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expectNoHorizontalScroll(page, 1280);

  let trackingDisabled = false;
  try {
    await setInventoryTracking(page, "ar", storeId, false);
    trackingDisabled = true;
    await page.goto(`/ar/app/stores/${storeId}/products`);
    await waitForHydration(page);
    const untrackedRow = page.getByRole("listitem").filter({ hasText: longName });
    await expect(untrackedRow).toContainText("ظاهر للبيع", { timeout: 30_000 });
    await expect(untrackedRow).toContainText("المخزون غير متتبّع");
    await expect(untrackedRow).not.toContainText("نفد المخزون");
    await expect(untrackedRow).not.toContainText("المخزون على الرف");
    await expect(page.getByRole("listitem").filter({ hasText: draftName })).toContainText(
      "غير منشور بعد",
    );
    await page.setViewportSize({ width: 320, height: 800 });
    await expectNoHorizontalScroll(page, 320);

    await page.goto(`/en/app/stores/${storeId}/products`);
    await waitForHydration(page);
    const enUntrackedRow = page.getByRole("listitem").filter({ hasText: longNameEn });
    await expect(enUntrackedRow).toContainText("Listed for sale", { timeout: 30_000 });
    await expect(enUntrackedRow).toContainText("Stock not tracked");
    await expect(enUntrackedRow).not.toContainText("Out of stock");
    await expectNoHorizontalScroll(page, 320);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expectNoHorizontalScroll(page, 1280);
  } finally {
    if (trackingDisabled) await setInventoryTracking(page, "ar", storeId, true);
  }
});

test("CATALOG-01: suspended stores keep the catalog review-only", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 800 });
  await login(page, "merchant-h@example.test", "ar");
  await openStore(page, /Store H|متجر ح/, "ar");
  const storeId = storeIdOf(page);
  const fixture = await storeFixture("Store H");

  await setStoreStatus(storeId, "suspended");
  try {
    await page.goto(`/ar/app/stores/${storeId}/products`);
    await waitForHydration(page);
    await expect(page.getByRole("link", { name: "إضافة منتج" })).toHaveCount(0);
    await expect(page.getByLabel("اسم المنتج بالعربية")).toBeDisabled();
    await expect(page.getByLabel("رابط المنتج")).toBeDisabled();
    await expect(page.getByRole("button", { name: "إنشاء مسودة" })).toBeDisabled();
    await expectNoHorizontalScroll(page, 320);

    if (fixture.productId) {
      await page.goto(
        `/ar/app/stores/${storeId}/products/${fixture.productId}`,
      );
      await waitForHydration(page);
      await expect(page.getByLabel("اسم المنتج بالعربية")).toBeDisabled();
      await expect(page.getByRole("button", { name: "حفظ التغييرات" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "نشر المنتج" })).toHaveCount(0);
      await expect(page.getByRole("button", { name: "أرشفة المنتج" })).toHaveCount(0);
      await expectNoHorizontalScroll(page, 320);
    }
  } finally {
    await setStoreStatus(storeId, "active");
  }
});

test("CATALOG-01: catalog routes stay store-scoped for another merchant", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page, "merchant-a@example.test", "en");
  const fixture = await storeFixture("Store H");

  const listResponse = await page.request.get(`/en/app/stores/${fixture.storeId}/products`);
  expect(listResponse.status()).toBe(404);
  await page.goto(`/en/app/stores/${fixture.storeId}/products`).catch(() => undefined);
  await expect(page.getByRole("heading", { name: "Products" })).toHaveCount(0);

  if (fixture.productId) {
    const editResponse = await page.request.get(
      `/en/app/stores/${fixture.storeId}/products/${fixture.productId}`,
    );
    expect(editResponse.status()).toBe(404);
    await page.goto(
      `/en/app/stores/${fixture.storeId}/products/${fixture.productId}`,
    ).catch(() => undefined);
    await expect(page.getByRole("heading", { name: "Edit product" })).toHaveCount(0);
  }
});

test("CATALOG-01: preview is private, language-independent and hides an empty support row", async ({ browser }) => {
  test.setTimeout(120_000);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await login(page, "merchant-g@example.test", "ar");
  await openStore(page, /Store G|متجر ز/, "ar");
  const storeId = storeIdOf(page);

  await page.goto(`/ar/app/stores/${storeId}/preview`);
  await expect(page.getByRole("link", { name: "العودة إلى إعداد المتجر" })).toBeVisible();
  await expect(page.getByText("لغة المعاينة: English")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Store G" })).toBeVisible();
  await expect(page.locator(".storefront")).toHaveAttribute("dir", "ltr");
  await expect(page.getByText("Support", { exact: true })).toHaveCount(0);
  await expect(page.getByText("الدعم", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Currency", { exact: true })).toBeVisible();
  await expect(page.getByText("Egyptian pound (EGP)")).toBeVisible();

  // The language switch changes only the customer view; the dashboard stays
  // Arabic and the store default stays English.
  await page.getByRole("link", { name: "معاينة بالعربية" }).click();
  await expect(page).toHaveURL(/\?lang=ar$/);
  await expect(page.getByRole("link", { name: "العودة إلى إعداد المتجر" })).toBeVisible();
  await expect(page.getByText("لغة المعاينة: العربية")).toBeVisible();
  await expect(page.getByText("لغة المتجر الافتراضية: English")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "متجر ز" })).toBeVisible();
  await expect(page.locator(".storefront")).toHaveAttribute("dir", "rtl");
  await expect(page.getByText("الجنيه المصري (EGP)")).toBeVisible();

  // The alternate cover keeps the 16:9 box at phone and desktop widths.
  for (const width of [320, 360, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expectNoHorizontalScroll(page, width);
    const box = await page.locator(".storefront-cover-empty").boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.02);
      expect(box.width).toBeLessThanOrEqual(width);
    }
  }

  await page.emulateMedia({ colorScheme: "dark" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(page, 390);
  await page.screenshot({ path: "docs/evidence/catalog01/after-empty-preview-ar-390-dark.png", fullPage: true });
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await context.close();

  // A signed-out visitor cannot open the merchant preview or a tenant's data.
  const anonymous = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const anonymousPage = await anonymous.newPage();
  const previewPath = `/ar/app/stores/${storeId}/preview?lang=ar`;
  await anonymousPage.goto(previewPath);
  await expect(anonymousPage).toHaveURL(/\/ar\/login\?next=/);
  expect(new URL(anonymousPage.url()).searchParams.get("next")).toBe(previewPath);
  const signIn = anonymousPage.getByRole("button", { name: "تسجيل الدخول" });
  await expect(signIn).toBeEnabled();
  await anonymousPage.getByLabel("البريد الإلكتروني").fill("merchant-g@example.test");
  await anonymousPage.getByLabel("كلمة المرور").fill(password);
  await signIn.click();
  await expect(anonymousPage).toHaveURL(previewPath);
  await expect(anonymousPage.locator(".storefront")).toHaveAttribute("lang", "ar");
  await anonymous.close();
});
