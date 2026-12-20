import { randomUUID } from "node:crypto";
import { reconnectMerchant } from "./fixtures/merchant-offline";
import { createOrderStore } from "./fixtures/merchant-order-store";
import { openProductDetails } from "./fixtures/product-details";
import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";
import { CSRF_COOKIE, CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";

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

test("CATALOG-01: automatic category is optional and visiting category management retains the draft", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-h@example.test", "ar");
  await openStore(page, /Store H|متجر ح/, "ar");
  const storeId = storeIdOf(page);

  await page.goto(`/ar/app/stores/${storeId}/products`);
  await waitForHydration(page);

  // Browse is a list with one create entry, not a second editor.
  await expect(page.getByRole("heading", { level: 1, name: "المنتجات" })).toBeVisible();
  await expect(page.getByLabel("اسم المنتج", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("search")).toBeVisible();
  const add = page.getByRole("link", { name: "إضافة منتج", exact: true });
  await expect(add).toHaveCount(1);
  await add.click();
  await expect(page).toHaveURL(`/ar/app/stores/${storeId}/products?new=1`);
  await expect(page.getByRole("search")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "إضافة المنتج ونشره" })).toBeVisible();

  // A clean visit does not claim that anything was restored.
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toHaveCount(0);

  // Discover this signed-in merchant/store’s draft key through actual form input.
  await page.locator("#new-product-name").fill("temporary");
  const draftKey = await page.waitForFunction((id) =>
    Object.keys(sessionStorage).find(key => key.startsWith("nokmel:quick-product:") && key.endsWith(`:${id}`)), storeId,
  ).then(handle => handle.jsonValue());
  // Even a stored but empty draft is not restored merchant input.
  await page.evaluate((key) => {
    if (!key) throw new Error("Missing merchant-scoped draft");
    sessionStorage.setItem(key, JSON.stringify({
      categoryId: "", name: "", slug: "", description: "", price: "", stock: "",
    }));
  }, draftKey);
  await page.reload();
  await waitForHydration(page);
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toHaveCount(0);
  await expect(page.getByLabel("اسم المنتج", { exact: true })).toHaveValue("");

  await expect(page.getByRole("button", { name: "حفظ كمسودة" })).toBeEnabled();
  await openProductDetails(page);
  await expect(page.locator("#new-product-category")).toHaveValue("");

  await page.getByLabel("اسم المنتج", { exact: true }).fill("شاي كتالوج");
  await page.getByLabel("رابط المنتج").fill("catalog01-tea");
  await page.locator("#new-product-description").fill("وصف تجريبي لمسار القسم.");
  await page.getByLabel("السعر").fill("45.00");
  await page.getByLabel("المخزون المتاح").fill("7");
  await expectNoHorizontalScroll(page, 390);

  const addCategory = page.locator('a[href$="/products/categories?from=product"]');
  await addCategory.scrollIntoViewIfNeeded();
  await addCategory.click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/categories\\?from=product$`));
  await expect(page.getByText("أنشئ القسم ثم عُد إلى مسودة المنتج")).toBeVisible();
  await expectNoHorizontalScroll(page, 390);
  await waitForHydration(page);

  await page.getByLabel("اسم القسم بالعربية").fill("مشروبات كتالوج");
  await page.getByText("الترجمة (اختيارية)", { exact: true }).click();
  await page.getByLabel("اسم القسم بالإنجليزية").fill("Catalog drinks");
  await page.getByLabel("رابط القسم").fill("catalog-drinks");
  await page.getByRole("button", { name: "إضافة قسم" }).click();
  await expect(page.getByText("مشروبات كتالوج")).toBeVisible({ timeout: 30_000 });

  await page.getByRole("link", { name: "العودة إلى مسودة المنتج" }).first().click();
  await expect(page).toHaveURL(`/ar/app/stores/${storeId}/products?new=1`);
  await waitForHydration(page);

  // The message appears only for actual restored input.
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.")).toBeVisible();
  await expect(page.getByLabel("اسم المنتج", { exact: true })).toHaveValue("شاي كتالوج");
  await openProductDetails(page);
  await expect(page.locator("#new-product-slug")).toHaveValue("catalog01-tea");
  await expect(page.locator("#new-product-description")).toHaveValue("وصف تجريبي لمسار القسم.");
  await expect(page.getByLabel("السعر")).toHaveValue("45.00");
  await expect(page.getByLabel("المخزون المتاح")).toHaveValue("7");

  // Editing after a same-session restore dismisses the notice.
  const name = page.getByLabel("اسم المنتج", { exact: true });
  const draftName = "شاي كتالوج";
  const restoredNotice = page.getByText("استعدنا مسودة المنتج غير المحفوظة. أكمل الإدخال.");
  await name.fill(draftName + " ");
  await expect(restoredNotice).toHaveCount(0);
  await name.fill(draftName);

  // A same-session reload preserves the inputs.
  await page.reload();
  await waitForHydration(page);
  await expect(restoredNotice).toBeVisible();
  await expect(name).toHaveValue(draftName);
  await expectNoHorizontalScroll(page, 390);

  // Reauthentication returns to this form, but starts a new security
  // session. Old tab data must not restore, even for the same merchant.
  const draftDestination = `/ar/app/stores/${storeId}/products?new=1`;
  await page.context().clearCookies();
  await page.goto(draftDestination);
  await expect(page).toHaveURL(`/ar/login?next=${encodeURIComponent(draftDestination)}`);
  await page.getByLabel("البريد الإلكتروني").fill("merchant-h@example.test");
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "تسجيل الدخول" }).click();
  await expect(page).toHaveURL(draftDestination);
  await expect(page.getByRole("button", { name: "حفظ كمسودة" })).toBeEnabled();
  await expect(restoredNotice).toHaveCount(0);
  for (const id of ["new-product-name", "new-product-price", "new-product-stock"]) {
    await expect(page.locator(`#${id}`)).toHaveValue("");
  }
  expect(await page.evaluate(key => sessionStorage.getItem(key), draftKey!)).toBeNull();

  // A fresh draft remains usable after reauthentication.
  await name.fill(draftName);
  await page.locator("#new-product-price").fill("45.00");
  await page.locator("#new-product-stock").fill("7");

  // Create the draft and confirm its buyer visibility is explained.
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/[0-9a-f-]+$`), {
    timeout: 30_000,
  });
  await waitForHydration(page);
  await expect(page.locator(".badge-draft")).toHaveText("مسودة");
  await expect(page.locator(".product-status-summary")).toContainText("مسودة: تظهر لك فقط في لوحة التاجر");
  await expect(page.locator(".product-status-summary").getByRole("link", { name: "عرض في معاينة المتجر" })).toBeVisible();

  const productName = draftName;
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

  await page.goto(`/en/app/stores/${storeId}/products?new=1`);
  await waitForHydration(page);
  await page.getByLabel("Product name", { exact: true }).fill("Catalog editor tea");
  await openProductDetails(page);
  await page.getByLabel("Product link").fill(`catalog01-editor-${Date.now()}`);
  await page.locator("#new-product-description").fill("Synthetic English description.");
  await page.getByLabel("Price").fill("60.00");
  await page.getByLabel("On-hand stock").fill("5");
  await page.getByRole("button", { name: "Save as draft" }).click();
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
  await expect(page.getByLabel("Product name", { exact: true })).toHaveValue("Catalog editor tea");
  await expect(page.getByLabel("Price")).toHaveValue("60.00");
  await page.unroute("**/api/stores/*/media");

  await gallery.getByRole("button", { name: "Retry upload" }).click();
  await expect(page.locator(".media-preview")).toBeVisible();

  // Known offline is not a failed server write: saving is disabled, while
  // inputs remain editable. Resume must never submit either edit for the user.
  const productPath = new URL(page.url()).pathname.replace("/en/app", "/api");
  const productWrites: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === productPath) {
      productWrites.push(request.url());
    }
  });
  const save = page.getByRole("button", { name: "Save changes" });
  const name = page.getByLabel("Product name", { exact: true });
  const offline = page.getByRole("status").filter({ hasText: "You’re offline" });
  await page.context().setOffline(true);
  await expect(offline).toBeVisible();
  await expect(save).toBeDisabled();
  await name.fill("Catalog editor tea offline");
  await expect(name).toHaveValue("Catalog editor tea offline");
  await expect(page.locator(".form-error")).toHaveCount(0);
  expect(productWrites).toHaveLength(0);
  await reconnectMerchant(page, storeId);
  await expect(save).toBeEnabled();
  expect(productWrites).toHaveLength(0);
  await save.click();
  await expect(page.getByText("Product saved.")).toBeVisible();
  expect(productWrites).toHaveLength(1);

  // Publish, then check that the next edit stays unsent when disconnected and
  // preserves both the public listing state and private inputs when saved.
  await page.getByRole("button", { name: "Publish product" }).click();
  await expect(page.locator(".badge-published")).toHaveText("Published");
  await expect(page.locator(".product-status-summary")).toContainText("Published: it now appears in the store preview");
  await expect(page.locator(".product-status-summary-published")).toBeVisible();

  await name.fill("شاي محرر كتالوج محدّث");
  await openProductDetails(page, "edit");
  await page.locator("#product-name-locale").selectOption("ar");
  const descriptionLanguage = page.locator("#product-description-locale");
  await expect(descriptionLanguage).toBeHidden();
  await page.locator("#product-description-language").getByText("Description in a different language?", { exact: true }).click();
  await expect(descriptionLanguage).toBeVisible();
  await descriptionLanguage.selectOption("en");
  await page.context().setOffline(true);
  await expect(offline).toBeVisible();
  await expect(save).toBeDisabled();
  await page.locator("#product-description").fill("Updated after publishing.");
  await expect(name).toHaveValue("شاي محرر كتالوج محدّث");
  await expect(page.locator("#product-description")).toHaveValue("Updated after publishing.");
  expect(productWrites).toHaveLength(1);
  await reconnectMerchant(page, storeId);
  await expect(save).toBeEnabled();
  expect(productWrites).toHaveLength(1);
  await save.click();
  await expect(page.getByText("Product saved.")).toBeVisible();
  expect(productWrites).toHaveLength(2);
  await expect(page.locator(".badge-published")).toHaveText("Published");

  // The published edit reaches the buyer projection and the localized price.
  await page.goto(`/en/app/stores/${storeId}/preview?lang=en`);
  await expect(page.getByRole("heading", { level: 3, name: "شاي محرر كتالوج محدّث" })).toBeVisible();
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

test("WP-B: create and edit product categories without leaving the form, then filter the catalog", async ({ page }) => {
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
  await page.getByLabel("اسم المنتج", { exact: true }).fill(productName);
  await openProductDetails(page);
  await page.getByLabel("رابط المنتج").fill(`wp-b-candle-${suffix}`);
  await page.getByLabel("السعر").fill("250.00");
  await page.locator("#new-product-stock").fill("3");

  const trigger = page.getByRole("button", { name: "أضف قسمًا هنا" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "قسم جديد" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.getByLabel("اسم المنتج", { exact: true })).toHaveValue(productName);

  await trigger.click();
  await dialog.getByRole("button", { name: "إضافة قسم", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByLabel("اسم القسم بالعربية").fill(categoryName);
  await expect(dialog.getByLabel("اسم القسم بالإنجليزية")).toBeHidden();
  await expect(dialog.getByLabel("رابط القسم")).toBeHidden();
  await dialog.getByRole("button", { name: "إضافة قسم", exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(destination);
  await expect(page.getByText("تمت إضافة القسم واختياره لهذا المنتج.")).toBeVisible();
  await expect(page.locator("#new-product-category option:checked")).toHaveText(categoryName);
  await expect(page.getByLabel("اسم المنتج", { exact: true })).toHaveValue(productName);
  await expect(page.getByLabel("السعر")).toHaveValue("250.00");
  await expectNoHorizontalScroll(page, 360);
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/[0-9a-f-]+$`));
  await expect(page.locator(".badge-draft")).toBeVisible();

  const editorUrl = page.url();
  const updatedCategoryName = `شموع معطرة ${suffix}`;
  await waitForHydration(page);
  await page.locator("#product-price").fill("275.00");
  await openProductDetails(page, "edit");
  await page.getByRole("button", { name: "أضف قسمًا هنا" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("اسم القسم بالعربية").fill(updatedCategoryName);
  await dialog.getByText("الترجمة (اختيارية)", { exact: true }).click();
  await dialog.getByLabel("اسم القسم بالإنجليزية").fill(`Scented candles ${suffix}`);
  await dialog.getByText("تخصيص رابط القسم (اختياري)", { exact: true }).click();
  await dialog.getByLabel("رابط القسم").fill(`wp-b-edit-${suffix}`);
  await dialog.getByRole("button", { name: "إضافة قسم", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(editorUrl);
  await expect(page.locator("#product-category option:checked")).toHaveText(updatedCategoryName);
  await expect(page.locator("#product-price")).toHaveValue("275.00");
  await page.getByRole("button", { name: "حفظ التغييرات", exact: true }).click();
  await expect(page.getByText("تم حفظ المنتج.")).toBeVisible();
  await page.reload();
  await expect(page.locator("#product-category option:checked")).toHaveText(updatedCategoryName);
  await expect(page.locator("#product-price")).toHaveValue("275.00");
  await expect(page.locator(".badge-draft")).toBeVisible();

  await page.goto(`/ar/app/stores/${storeId}/products`);
  const search = page.getByRole("search", { name: "البحث في المنتجات" });
  const query = search.getByLabel("البحث في المنتجات");
  const status = search.getByLabel("حالة النشر");
  await query.fill(productName);
  await status.selectOption("draft");
  const filterBox = await status.boundingBox();
  const submitBox = await search.getByRole("button", { name: "بحث", exact: true }).boundingBox();
  // AR places the submit control on the left, beside (not touching) the status filter.
  expect(filterBox!.x - (submitBox!.x + submitBox!.width)).toBeGreaterThanOrEqual(8);
  expect(Math.abs(filterBox!.y + filterBox!.height - submitBox!.y - submitBox!.height)).toBeLessThan(2);
  await search.getByRole("button", { name: "بحث", exact: true }).click();
  await expect(page).toHaveURL(/status=draft/);
  const results = page.locator(".product-list-item");
  await expect(results).toHaveCount(1);
  await expect(results.first()).toContainText(productName);
  await expect(results.first().getByRole("link")).toHaveCount(1);
  await expect(results.first()).toContainText(updatedCategoryName);
  await expectNoHorizontalScroll(page, 360);

  await status.selectOption("published");
  await search.getByRole("button", { name: "بحث", exact: true }).click();
  await expect(page).toHaveURL(/status=published/);
  await expect(page.getByText("لا توجد منتجات تطابق البحث أو حالة النشر.")).toBeVisible();
  await search.getByRole("link", { name: "مسح الفلاتر" }).click();
  await expect(query).toHaveValue("");
  await expect(status).toHaveValue("");
});

test("Catalog back links restore only same-store search, status and pagination", async ({ page, context }) => {
  test.setTimeout(90_000);
  const store = await createOrderStore("active", [], "merchant-b@example.test");
  const stamp = randomUUID().slice(0, 8);
  const term = `Catalog + & ${stamp}`;
  // More than one page of matching products in an isolated store, plus one
  // publication mismatch. Seed exact updated_at ordering for the next link.
  await withE2eDatabase((sql) => sql`
    with category as (
      insert into categories (store_id, slug, name_ar, name_en)
      values (${store}, 'navigation-fixture', 'قسم الاختبار', 'Navigation fixture')
      returning id
    ), seeded_products as (
      insert into products (store_id, category_id, slug, name, name_locale, status, created_by, updated_at)
      select s.id, category.id, ${"nav-" + stamp + "-"} || i, ${term} || ' ' || i, 'en',
        case when i = 22 then 'published'::product_status else 'draft'::product_status end,
        s.created_by, timestamptz '2026-01-01 00:00:00+00' + i * interval '1 second'
      from stores s cross join category cross join generate_series(1, 22) as i
      where s.id = ${store}
      returning store_id, id, slug
    ), seeded_skus as (
      insert into product_skus (store_id, product_id, code, price_minor)
      select store_id, id, slug, 10000 from seeded_products
      returning store_id, id
    )
    insert into inventory (store_id, sku_id, on_hand)
    select store_id, id, 1 from seeded_skus
  `);

  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-b@example.test", "en");
  for (const locale of ["en", "ar"] as const) {
    const ar = locale === "ar";
    const listPath = `/${locale}/app/stores/${store}/products`;
    await page.goto(listPath);
    const filters = page.getByRole("search");
    const search = filters.getByRole("searchbox");
    const status = filters.getByRole("combobox");
    await search.fill(term);
    await status.selectOption("draft");
    await filters.getByRole("button", { name: ar ? "بحث" : "Search", exact: true }).click();
    await expect(page).toHaveURL(/status=draft/);
    await expect(page.locator(".product-list-item")).toHaveCount(20);
    await page.locator("a[rel=next]").click();
    await expect(page).toHaveURL(url => url.pathname === listPath && url.searchParams.has("productCursor"));
    const currentUrl = new URL(page.url());
    const cursor = currentUrl.searchParams.get("productCursor");
    expect(cursor).toBeTruthy();
    expect(currentUrl.searchParams.get("q")).toBe(term);
    expect(currentUrl.searchParams.get("status")).toBe("draft");
    const destination = currentUrl.pathname + currentUrl.search;
    const rows = page.locator(".product-list-item");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(term + " 1");

    await rows.first().getByRole("link").click();
    await expect(page).toHaveURL(url => url.pathname.startsWith(listPath + "/") && url.search === currentUrl.search);
    const editor = new URL(page.url());
    await page.reload();
    const back = page.locator("a.workspace-back");
    await expect(back).toHaveAttribute("href", destination);
    await back.click();
    await expect(page).toHaveURL(destination);
    await expect(search).toHaveValue(term);
    await expect(status).toHaveValue("draft");
    await expect(rows).toHaveCount(1);

    await page.getByRole("link", { name: ar ? "الأقسام" : "Categories", exact: true }).click();
    await expect(page).toHaveURL(`${listPath}/categories${currentUrl.search}`);
    await expect(back).toHaveAttribute("href", destination);
    await back.click();
    await expect(page).toHaveURL(destination);
    await expect(rows).toHaveCount(1);

    // Forged routes and duplicate controls cannot influence the destination;
    // a malformed but alphabetically valid keyset cursor is also discarded.
    const bad = "?q=first&q=second&status=featured&productCursor=not-a-cursor" +
      "&next=https%3A%2F%2Fexample.test&storeId=foreign&new=1#destination";
    await page.goto(editor.pathname + bad);
    await expect(back).toHaveAttribute("href", listPath);
    await page.goto(`${listPath}/categories${bad}`);
    await expect(back).toHaveAttribute("href", listPath);
    await back.click();
    await expect(page).toHaveURL(listPath);

    // The add CTA, draft category detour, and cancel preserve page two, not
    // just the filter labels. Reapplying a new filter still resets the cursor.
    await page.goto(destination);
    const createHref = `${listPath}?new=1&${currentUrl.searchParams}`;
    const createLink = page.getByRole("link", { name: ar ? "إضافة منتج" : "Add product", exact: true });
    await expect(createLink).toHaveAttribute("href", createHref);
    await createLink.click();
    await expect(page).toHaveURL(createHref);
    await expect(back).toHaveAttribute("href", destination);
    await openProductDetails(page);
    const categoryHref = `${listPath}/categories?from=product&${currentUrl.searchParams}`;
    await page.locator(`a[href="${categoryHref}"]`).click();
    await expect(page).toHaveURL(categoryHref);
    await back.click();
    await expect(page).toHaveURL(createHref);

    if (ar) {
      await context.clearCookies();
      await page.goto(editor.href);
      expect(new URL(page.url()).searchParams.get("next")).toBe(editor.pathname + editor.search);
      await page.goto(createHref);
      await expect(page).toHaveURL(`/ar/login?next=${encodeURIComponent(createHref)}`);
      await page.getByLabel("البريد الإلكتروني").fill("merchant-b@example.test");
      await page.getByLabel("كلمة المرور").fill(password);
      await page.getByRole("button", { name: "تسجيل الدخول" }).click();
      await expect(page).toHaveURL(createHref);
      await expect(page.locator("#new-product-name")).toHaveValue("");
    }
    await back.click();
    await expect(page).toHaveURL(destination);
    await expect(rows).toHaveCount(1);
    await search.fill(term + " 1");
    await filters.getByRole("button", { name: ar ? "بحث" : "Search", exact: true }).click();
    await expect(page).toHaveURL(url => url.pathname === listPath && url.searchParams.get("q") === term + " 1"
      && !url.searchParams.has("productCursor") && !url.searchParams.has("new"));

  }
});

test("CATALOG-01: compact list separates publication from availability and respects tracking", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 320, height: 800 });
  await login(page, "merchant-h@example.test", "ar");
  await openStore(page, /Store H|متجر ح/, "ar");
  const storeId = storeIdOf(page);
  const run = Date.now();
  const longName = `منتج القائمة المضغوطة ذو الاسم الطويل جدًا للتحقق من الالتفاف ${run}`;
  const publishedSlug = `mx-d-published-${run}`;
  const draftName = `منتج مسودة بدون صورة ${run}`;
  const draftSlug = `mx-d-draft-${run}`;

  await setInventoryTracking(page, "ar", storeId, true);
  await page.goto(`/ar/app/stores/${storeId}/products?new=1`);
  await waitForHydration(page);

  await openProductDetails(page);
  await expect(page.locator("#new-product-category")).toHaveValue("");
  await page.getByLabel("اسم المنتج", { exact: true }).fill(longName);
  await page.locator("#new-product-description").fill("وصف تجريبي لمنتج طويل الاسم بدون صورة.");
  await page.getByLabel("رابط المنتج").fill(publishedSlug);
  await page.getByLabel("السعر").fill("123.45");
  await page.getByLabel("المخزون المتاح").fill("0");
  await expect(page.getByLabel("اسم المنتج بالإنجليزية")).toHaveCount(0);
  await page.getByRole("button", { name: "إضافة المنتج ونشره" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/[0-9a-f-]+$`), {
    timeout: 30_000,
  });
  await waitForHydration(page);
  await expect(page.getByRole("heading", { level: 1, name: longName })).toBeVisible();

  await openProductDetails(page, "edit");
  await expect(page.locator("#product-description")).toHaveValue("وصف تجريبي لمنتج طويل الاسم بدون صورة.");
  await expect(page.locator("#product-slug")).toHaveValue(publishedSlug);
  await expect(page.getByRole("button", { name: "حفظ التغييرات" })).toBeVisible();
  await expect(page.locator(".badge-published")).toHaveText("منشور", { timeout: 30_000 });

  await page.goto(`/ar/app/stores/${storeId}/products?new=1`);
  await waitForHydration(page);
  await page.getByLabel("اسم المنتج", { exact: true }).fill(draftName);
  await openProductDetails(page);
  await page.getByLabel("رابط المنتج").fill(draftSlug);
  await page.getByLabel("السعر").fill("10.00");
  await page.getByLabel("المخزون المتاح").fill("0");
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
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
  const enPublishedRow = page.getByRole("listitem").filter({ hasText: longName });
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
    await expect(page.locator("#new-product-name")).toHaveCount(0);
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
    const enUntrackedRow = page.getByRole("listitem").filter({ hasText: longName });
    await expect(enUntrackedRow).toContainText("Listed for sale", { timeout: 30_000 });
    await expect(enUntrackedRow).toContainText("Stock not tracked");
    await expect(enUntrackedRow).not.toContainText("Out of stock");
    await expectNoHorizontalScroll(page, 320);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expectNoHorizontalScroll(page, 1280);

    // Tracking is still a composer capability; checking a field absent from the list would be vacuous.
    await page.getByRole("link", { name: "Add product", exact: true }).click();
    await expect(page.locator("#new-product-name")).toBeVisible();
    await expect(page.locator("#new-product-stock")).toHaveCount(0);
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
    await expect(page.getByLabel("اسم المنتج", { exact: true })).toHaveCount(0);
    // An old direct link to the composer is still read-only.
    await page.goto(`/ar/app/stores/${storeId}/products?new=1`);
    await expect(page.getByLabel("اسم المنتج", { exact: true })).toBeDisabled();
    await openProductDetails(page);
    await expect(page.locator("#new-product-slug")).toBeDisabled();
    await expect(page.getByRole("button", { name: "إضافة المنتج ونشره" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "حفظ كمسودة" })).toBeDisabled();
    await expectNoHorizontalScroll(page, 320);

    if (fixture.productId) {
      await page.goto(
        `/ar/app/stores/${storeId}/products/${fixture.productId}`,
      );
      await waitForHydration(page);
      // Reconciled products disable the name; unresolved historical records
      // render read-only names instead. Neither exposes an enabled editor.
      await expect(page.locator("#product-name:enabled")).toHaveCount(0);
      await expect(page.locator("#product-price")).toBeDisabled();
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
  // App Router metadata can be duplicated during a client transition. Do not
  // pick the first tag: require at least one and verify every published directive.
  await expect.poll(() => page.locator('meta[name="robots"]').evaluateAll(tags =>
    tags.length > 0 && tags.every(tag => {
      const directives = (tag.getAttribute("content") ?? "").toLowerCase().split(",").map(part => part.trim());
      return directives.includes("noindex") && !directives.includes("index");
    }),
  )).toBe(true);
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

test("merchant can save a category in one language and later add a translation on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-h@example.test", "ar");
  await openStore(page, /Store H|متجر ح/, "ar");
  const storeId = storeIdOf(page);
  const unique = String(Date.now());
  const categoryName = `عطور ${unique}`;
  const englishName = `Perfume ${unique}`;
  await page.goto(`/ar/app/stores/${storeId}/products/categories`);
  await waitForHydration(page);
  await page.getByLabel("اسم القسم بالعربية").fill(categoryName);
  await expect(page.getByLabel("اسم القسم بالإنجليزية")).toBeHidden();
  await page.getByLabel("رابط القسم").fill(`optional-language-${unique}`);
  await page.getByRole("button", { name: "إضافة قسم", exact: true }).click();
  const category = page.getByRole("listitem").filter({ hasText: categoryName });
  await expect(category).toBeVisible();
  await category.getByRole("button", { name: "تعديل", exact: true }).click();
  await category.getByText("الترجمة (اختيارية)", { exact: true }).click();
  await category.getByLabel("اسم القسم بالإنجليزية").fill(englishName);
  await category.getByRole("button", { name: "حفظ", exact: true }).click();
  await expect(category.getByText(englishName, { exact: true })).toBeVisible();
  await expect(category.getByText(categoryName, { exact: true })).toBeVisible();
  await expectNoHorizontalScroll(page, 390);
});

for (const locale of ["ar", "en"] as const) {
  test(`category order can be changed by keyboard and survives reload (${locale})`, async ({ page }) => {
    const ar = locale === "ar";
    await page.setViewportSize({ width: ar ? 360 : 412, height: 840 });
    await login(page, "merchant-h@example.test", locale);
    await openStore(page, /Store H|متجر ح/, locale);
    await page.goto(`/${locale}/app/stores/${storeIdOf(page)}/products/categories`);
    await waitForHydration(page);
    const stamp = Date.now();
    const names = [`First ${stamp}`, `Second ${stamp}`];
    for (const [index, name] of names.entries()) {
      await page.getByLabel(ar ? "اسم القسم بالعربية" : "Category name in English").fill(name);
      await page.getByLabel(ar ? "رابط القسم" : "Category link").fill(`move-${locale}-${stamp}-${index}`);
      await page.getByRole("button", { name: ar ? "إضافة قسم" : "Add category", exact: true }).click();
      await expect(page.locator(".entity-list").getByText(name, { exact: true })).toBeVisible();
    }
    const labels = page.locator(".entity-list li .entity-title").filter({ hasText: String(stamp) });
    await expect(labels).toHaveText(names);
    await page.getByRole("button", { name: ar ? "ترتيب الأقسام" : "Reorder categories" }).click();
    const move = page.getByRole("button", { name: (ar ? "نقل لأعلى: " : "Move up: ") + names[1], exact: true });
    await move.focus();
    await move.press("Enter");
    await expect(labels).toHaveText([...names].reverse());
    await page.reload();
    await expect(labels).toHaveText([...names].reverse());
    await expectNoHorizontalScroll(page, ar ? 360 : 412);
  });
}

test("existing product replays only the same committed save, publish and archive after lost acknowledgments", async ({ page }) => {
  test.setTimeout(150_000);
  expect(new URL(process.env.E2E_DATABASE_URL!).hostname).toMatch(/^(?:localhost|127\.0\.0\.1|\[::1\])$/u);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-a@example.test", "en");
  await openStore(page, /Store A/, "en");
  const storeId = storeIdOf(page);
  const csrf = (await page.context().cookies()).find((cookie) => cookie.name === CSRF_COOKIE)?.value;
  if (!csrf) throw new Error("The synthetic merchant session did not supply CSRF.");
  const create = await page.request.post(`/api/stores/${storeId}/products`, {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: csrf },
    data: { name: "Recovery fixture", nameLocale: "en", priceMinor: 2000, onHand: 4, operationKey: crypto.randomUUID() },
  });
  expect(create.status()).toBe(201);
  const { product: { id: productId } } = await create.json() as { product: { id: string } };
  await page.goto(`/en/app/stores/${storeId}/products/${productId}`);
  await waitForHydration(page);
  const path = `/api/stores/${storeId}/products/${productId}`;
  const name = page.getByLabel("Product name", { exact: true });

  async function lose(operation: "save" | "publish" | "archive", action: string, notice: string, revision: number) {
    const endpoint = operation === "save" ? path : `${path}/${operation}`;
    // Scope to this synthetic ID; the first request is actually processed by
    // the application. Only its acknowledgment to the browser is withheld.
    const calls: unknown[] = [];
    const filter = (url: URL) => url.pathname === endpoint;
    await page.route(filter, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      calls.push(route.request().postDataJSON());
      if (calls.length > 1) return route.continue();
      const upstream = await route.fetch({ maxRetries: 0 });
      expect(upstream.status()).toBe(200);
      expect(await upstream.json()).toMatchObject({ product: { id: productId, revision, replayed: false } });
      await route.abort("failed");
    });

    if (operation === "archive") page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: action, exact: true }).click();
    const retry = page.getByRole("button", { name: "Retry the same request" });
    await expect(retry).toBeEnabled({ timeout: 30_000 });
    await expect(name).toHaveValue(operation === "save" ? "Recovery fixture edited" : "Recovery fixture saved elsewhere");
    await expect(name).toBeDisabled();
    expect(calls).toHaveLength(1);
    if (operation === "save") {
      await page.context().setOffline(true);
      await expect(retry).toBeDisabled();
      await reconnectMerchant(page, storeId);
      await expect(retry).toBeEnabled();
      expect(calls).toHaveLength(1);
    }
    const reply = page.waitForResponse((response) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === endpoint);
    await retry.click();
    expect(await (await reply).json()).toMatchObject({ product: { revision, replayed: true } });
    await expect(page.getByText(notice, { exact: true })).toBeVisible({ timeout: 20_000 });
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual(calls[0]);
    await page.unroute(filter);

    const [written] = await withE2eDatabase((sql) =>
      sql`select revision from products where store_id = ${storeId} and id = ${productId}`);
    expect(written.revision).toBe(revision);
  }

  await name.fill("Recovery fixture edited");
  await lose("save", "Save changes", "Product saved.", 1);

  // A separate authorized write occurs after this request commits. Its
  // receipt replay must not silently replace or rebase the draft in this tab.
  const conflictEndpoint = (url: URL) => url.pathname === path;
  const conflictPayloads: unknown[] = [];
  await page.route(conflictEndpoint, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const payload = route.request().postDataJSON();
    conflictPayloads.push(payload);
    if (conflictPayloads.length > 1) return route.continue();
    const original = await route.fetch({ maxRetries: 0 });
    expect(await original.json()).toMatchObject({ product: { revision: 2, replayed: false } });
    const newer = await route.fetch({ maxRetries: 0, postData: {
      ...payload, name: "Recovery fixture saved elsewhere", expectedRevision: 2, operationKey: crypto.randomUUID(),
    } });
    expect(await newer.json()).toMatchObject({ product: { revision: 3, replayed: false } });
    await route.abort("failed");
  });
  await name.fill("Recovery fixture draft retained");
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await page.getByRole("button", { name: "Retry the same request" }).click();
  await expect(page.getByText("We can’t confirm the result from this page.", { exact: false })).toBeVisible();
  await expect(name).toHaveValue("Recovery fixture draft retained");
  await expect(name).toBeDisabled();
  expect(conflictPayloads).toHaveLength(2);
  expect(conflictPayloads[1]).toEqual(conflictPayloads[0]);
  const popup = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Review latest version in a new tab" }).click();
  const latest = await popup;
  await expect(latest.getByLabel("Product name", { exact: true })).toHaveValue("Recovery fixture saved elsewhere");
  await latest.close();
  await page.unroute(conflictEndpoint);

  await page.reload();
  await waitForHydration(page);
  await expect(name).toHaveValue("Recovery fixture saved elsewhere");
  await lose("publish", "Publish product", "The product is published and appears in the buyer preview.", 4);
  await lose("archive", "Archive product", "The product is archived and is hidden from the buyer preview.", 5);
  await expect(page.locator(".badge-archived")).toHaveText("Archived");
});

test("tracked edit replay holds when stock changes independently without changing the product revision", async ({ page }) => {
  test.setTimeout(120_000);
  expect(new URL(process.env.E2E_DATABASE_URL!).hostname).toMatch(/^(?:localhost|127\.0\.0\.1|\[::1\])$/u);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-a@example.test", "en");
  await openStore(page, /Store A/, "en");
  const storeId = storeIdOf(page);
  const csrf = (await page.context().cookies()).find(cookie => cookie.name === CSRF_COOKIE)?.value;
  if (!csrf) throw new Error("The synthetic merchant session did not supply CSRF.");
  const api = `/api/stores/${storeId}/products`;
  const headers = { origin: new URL(page.url()).origin, [CSRF_HEADER]: csrf };

  for (const action of ["save", "publish"] as const) {
    const originalName = `Stock divergence ${action}`;
    const created = await page.request.post(api, {
      headers, data: { name: originalName, nameLocale: "en", priceMinor: 2000, onHand: 4, operationKey: crypto.randomUUID() },
    });
    expect(created.status()).toBe(201);
    const { product: { id: productId } } = await created.json() as { product: { id: string } };
    const productPath = `${api}/${productId}`;
    if (action === "save") {
      const published = await page.request.post(`${productPath}/publish`, {
        headers, data: { expectedRevision: 0, operationKey: crypto.randomUUID() },
      });
      expect(published.status()).toBe(200);
    }
    const expectedRevision = action === "save" ? 2 : 1;
    await page.goto(`/en/app/stores/${storeId}/products/${productId}`);
    await waitForHydration(page);
    const name = page.getByLabel("Product name", { exact: true });
    const stock = page.getByLabel("On-hand stock", { exact: true });
    const authoredName = action === "save" ? "Keep this authored change" : originalName;
    if (action === "save") await name.fill(authoredName);
    await expect(stock).toHaveValue("4");

    const endpoint = action === "save" ? productPath : `${productPath}/publish`;
    const matches = (url: URL) => url.pathname === endpoint;
    const payloads: unknown[] = [];
    await page.route(matches, async route => {
      if (route.request().method() !== "POST") return route.continue();
      payloads.push(route.request().postDataJSON());
      if (payloads.length > 1) return route.continue();
      const upstream = await route.fetch({ maxRetries: 0 });
      expect(upstream.status()).toBe(200);
      expect(await upstream.json()).toMatchObject({
        product: { id: productId, revision: expectedRevision, onHand: 4, replayed: false },
      });
      // Isolated fixture models an independent inventory decrement after
      // commit, as when an order settles. It does not advance product revision.
      const [row] = await withE2eDatabase(sql => sql`
        update inventory as i set on_hand = i.on_hand - 1
        from product_skus as s
        where i.store_id = ${storeId} and s.store_id = i.store_id
          and s.id = i.sku_id and s.product_id = ${productId}
        returning i.on_hand
      `);
      expect(row.on_hand).toBe(3);
      await route.abort("failed");
    });

    await page.getByRole("button", { name: action === "save" ? "Save changes" : "Publish product", exact: true }).click();
    const retry = page.getByRole("button", { name: "Retry the same request" });
    await expect(retry).toBeEnabled();
    const reply = page.waitForResponse(response =>
      response.request().method() === "POST" && new URL(response.url()).pathname === endpoint);
    await retry.click();
    expect(await (await reply).json()).toMatchObject({
      product: { id: productId, revision: expectedRevision, onHand: 3, replayed: true },
    });
    await expect(page.getByText("We can’t confirm the result from this page.", { exact: false })).toBeVisible();
    await expect(name).toHaveValue(authoredName);
    await expect(stock).toHaveValue("4");
    await expect(stock).toBeDisabled();
    await expect(retry).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Save changes", exact: true })).toHaveCount(0);
    expect(payloads).toHaveLength(2);
    expect(payloads[1]).toEqual(payloads[0]);
    const popup = page.waitForEvent("popup");
    await page.getByRole("link", { name: "Review latest version in a new tab" }).click();
    const latest = await popup;
    await expect(latest.getByLabel("On-hand stock", { exact: true })).toHaveValue("3");
    await latest.close();
    await page.unroute(matches);
    expect(payloads).toHaveLength(2);
  }
});
