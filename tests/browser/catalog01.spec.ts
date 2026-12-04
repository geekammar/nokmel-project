import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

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
  const ar = locale === "ar";
  await page.goto(`/${locale}/login`);
  await waitForHydration(page);
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").waitFor();
  const submit = page.getByRole("button", { name: ar ? "تسجيل الدخول" : "Sign in" });
  await expect(submit).toBeEnabled();
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").fill(email);
  await page.getByLabel(ar ? "كلمة المرور" : "Password").fill(password);
  await submit.click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/app$`));
}

async function openStore(page: Page, name: RegExp, locale: "ar" | "en") {
  await page.locator(".store-card", { hasText: name })
    .getByRole("link", { name: locale === "ar" ? "فتح المتجر" : "Open store" }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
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

  await page.locator(".product-create-actions").getByRole("link", { name: "إضافة قسم والمتابعة" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/categories\\?from=product$`));
  await expect(page.getByText("أنشئ القسم ثم عُد إلى مسودة المنتج")).toBeVisible();
  await expectNoHorizontalScroll(page, 390);
  await waitForHydration(page);

  await page.getByLabel("اسم القسم بالعربية").fill("مشروبات كتالوج");
  await page.getByLabel("اسم القسم بالإنجليزية").fill("Catalog drinks");
  await page.getByLabel("رابط القسم").fill("catalog-drinks");
  await page.getByRole("button", { name: "إضافة قسم" }).click();
  await expect(page.getByText("مشروبات كتالوج")).toBeVisible();

  await page.getByRole("link", { name: "العودة إلى مسودة المنتج" }).first().click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products$`));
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
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/[0-9a-f-]+$`));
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
