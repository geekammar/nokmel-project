import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for admin browser tests.");
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector("form.form-card");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function loginAdmin(page: Page, locale: "ar" | "en" = "ar") {
  const ar = locale === "ar";
  await page.goto(`/${locale}/login`);
  const submit = page.getByRole("button", { name: ar ? "تسجيل الدخول" : "Sign in" });
  await expect(submit).toBeEnabled({ timeout: 30_000 });
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").fill("admin@example.test");
  await page.getByLabel(ar ? "كلمة المرور" : "Password").fill(password);
  await submit.click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/(app|admin)$`));
}

function evidence(name: string) {
  mkdirSync("docs/evidence/adminux01", { recursive: true });
  return `docs/evidence/adminux01/${name}`;
}

async function expectWidth(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

test("super admin creates a store, replaces an invitation and follows merchant acceptance", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const storeName = `متجر عرض ${stamp}`;
  const email = `admin-ux-${stamp}@example.test`;

  await loginAdmin(page);
  await page.goto("/ar/admin");
  await waitForHydration(page);

  // Submitting twice must not create two stores. The operation key protects
  // the API and the in-flight ref protects the UI.
  await page.getByLabel("اسم المتجر").fill(storeName);
  await page.evaluate(() => {
    const form = document.querySelector("form.form-card");
    if (!(form instanceof HTMLFormElement)) throw new Error("Store form is missing.");
    form.requestSubmit();
    form.requestSubmit();
  });
  await page.waitForURL(/\/ar\/admin\/stores\/[0-9a-f-]+\?created=1#invite-form$/);
  await expect(page.getByRole("heading", { level: 1, name: storeName })).toBeVisible();
  await expect(
    page.getByText("أُنشئت المسودة. أضف بريد التاجر لإصدار أول دعوة."),
  ).toBeVisible();
  const storeUrl = page.url().split("?")[0];

  const operations = page.locator('section[aria-labelledby="operations-title"]');
  await expect(operations).toContainText("لا يوجد مالك بعد");
  await expect(operations).toContainText("لا توجد دعوات معلقة");
  await expect(operations).toContainText("بوت المتجر");
  await expect(operations).toContainText("بوت الإشعارات");
  await expect(operations).toContainText("الاشتراك");
  await expect(operations).toContainText("غير متاح في هذه المرحلة");
  await expect(page.getByText("لا توجد دعوات.")).toBeVisible();
  await expect(page.getByText("لا يوجد أعضاء بعد.")).toBeVisible();
  await expectWidth(page, 390);
  await page.screenshot({ path: evidence("01-created-ar-390.png"), fullPage: true });

  await page.getByLabel("بريد التاجر").fill(email);
  await waitForHydration(page);
  await page.getByRole("button", { name: "إنشاء دعوة" }).click();
  const linkInput = page.locator("#invite-link");
  await expect(linkInput).toBeVisible();
  const firstLink = await linkInput.inputValue();
  expect(firstLink).toMatch(/\/ar\/invite#[A-Za-z0-9_-]{43}$/);
  await page.getByRole("button", { name: "نسخ" }).click();
  await expect(page.getByText("تم النسخ")).toBeVisible();
  await page.screenshot({ path: evidence("02-invite-link-ar-390.png"), fullPage: true });

  await page.reload();
  await expect(page.locator("#invite-link")).toHaveCount(0);
  const invitationRow = page.locator(".entity-list li", { hasText: email }).first();
  await expect(invitationRow).toContainText("بانتظار القبول");
  await expect(invitationRow).toContainText("رابط بديل");
  await expect(invitationRow).toContainText("إلغاء");

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: /رابط بديل/ }).first().click();
  await page.waitForURL(/reuseInvitation=[0-9a-f-]+&replaced=1#invite-form$/);
  await expect(page.getByText("أُلغي الرابط السابق. اضغط «إنشاء دعوة»")).toBeVisible();
  await expect(page.getByLabel("بريد التاجر")).toHaveValue(email);
  await expect(page.getByRole("button", { name: "إنشاء دعوة" })).toBeEnabled();
  await page.screenshot({ path: evidence("03-replace-ready-ar-390.png"), fullPage: true });

  await page.getByRole("button", { name: "إنشاء دعوة" }).click();
  await expect(linkInput).toBeVisible();
  const secondLink = await linkInput.inputValue();
  expect(secondLink).toMatch(/\/ar\/invite#[A-Za-z0-9_-]{43}$/);
  expect(secondLink).not.toBe(firstLink);
  await page.screenshot({ path: evidence("04-new-invite-ar-390.png"), fullPage: true });

  const merchantContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const merchant = await merchantContext.newPage();
    await merchant.goto(secondLink);
    await expect(merchant.getByLabel("كلمة مرور جديدة")).toBeVisible();
    await merchant.getByLabel("كلمة مرور جديدة").fill(password);
    await merchant.getByLabel("تأكيد كلمة المرور").fill(password);
    await merchant.getByRole("button", { name: "قبول الدعوة" }).click();
    await expect(merchant).toHaveURL(/\/ar\/app$/);
    await expect(merchant.getByRole("heading", { level: 1, name: "متاجرك" })).toBeVisible();
    await expect(merchant.getByText(storeName)).toBeVisible();
    await merchant.screenshot({ path: evidence("05-merchant-accepted-ar-390.png"), fullPage: true });

    // A merchant account must not reach the platform admin, even by direct URL.
    await merchant.goto("/ar/admin");
    await expect(merchant).toHaveURL(/\/ar\/app$/);
    await expect(merchant.getByRole("heading", { level: 1, name: "لوحة المنصة" })).toHaveCount(0);
  } finally {
    await merchantContext.close();
  }

  await page.goto(storeUrl);
  await expect(page.getByRole("heading", { level: 1, name: storeName })).toBeVisible();
  await expect(operations).toContainText("مرتبط");
  await expect(page.getByText("مقبولة")).toBeVisible();
  await expect(
    page.locator('section[aria-labelledby="members-title"] li', { hasText: email }),
  ).toContainText("نشط");
  await expectWidth(page, 390);
  await page.screenshot({ path: evidence("06-accepted-ar-390.png"), fullPage: true });

  await page.goto("/ar/admin");
  await expect(page.getByRole("link", { name: storeName, exact: true })).toHaveCount(1);
});

test("admin list and detail stay usable in English, dark mode and a narrow phone", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 320, height: 740 });
  await loginAdmin(page);
  await page.goto("/ar/admin");
  await expect(page.getByRole("heading", { level: 1, name: "لوحة المنصة" })).toBeVisible();
  const streamed = await (await page.request.get("/ar/admin")).text();
  expect(streamed).toContain("admin-loading-panel");
  expect(streamed).toContain("جارٍ تحميل لوحة المنصة");
  await expectWidth(page, 320);
  await page.screenshot({ path: evidence("07-list-ar-320-light.png"), fullPage: true });

  await page.goto("/en/admin");
  await expect(page.getByRole("heading", { level: 1, name: "Platform admin" })).toBeVisible();
  await expect(page.getByText("Storefront bot:").first()).toBeVisible();
  await expectWidth(page, 320);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Platform admin" })).toBeVisible();
  expect(await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches)).toBe(true);
  expect(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
  ).toBe("rgb(17, 27, 45)");
  await expectWidth(page, 320);
  await page.screenshot({ path: evidence("08-list-en-320-dark.png"), fullPage: true });

  const firstStore = page.locator(".entity-list li").first();
  const href = await firstStore.getByRole("link", { name: "Open" }).getAttribute("href");
  if (!href) throw new Error("The first store has no detail link.");
  await page.goto(href);
  await expect(page.getByRole("heading", { level: 2, name: "Operations" })).toBeVisible();
  await expect(page.getByText("Subscription", { exact: true })).toBeVisible();
  await expect(page.getByText("Not available in this phase", { exact: true })).toBeVisible();
  await expectWidth(page, 320);
  await page.screenshot({ path: evidence("09-detail-en-320-dark.png"), fullPage: true });

  await page.goto("/ar/admin");
  await expect(page.getByRole("heading", { level: 1, name: "لوحة المنصة" })).toBeVisible();
  await expectWidth(page, 320);
  await page.screenshot({ path: evidence("10-list-ar-320-dark.png"), fullPage: true });

  // A real server-side validation error stays on the page and is localized.
  await waitForHydration(page);
  await page.getByLabel("اسم المتجر").fill("   ");
  await page.getByRole("button", { name: "إنشاء مسودة" }).click();
  await expect(page.locator(".form-error")).toContainText("بعض الحقول غير صالحة");
  await expect(page).toHaveURL(/\/ar\/admin$/);
});
