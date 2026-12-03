import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for home browser tests.");

async function waitForNav(page: Page) {
  // Content-based wait only: `networkidle` is unreliable while the dev server
  // compiles and reloads the first navigation.
  await page.waitForFunction(() => {
    const root = document.querySelector(".store-nav");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector("form, .order-actions");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function login(page: Page, email: string, locale: "ar" | "en") {
  const ar = locale === "ar";
  await page.goto(`/${locale}/login`);
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").waitFor();
  const submit = page.getByRole("button", { name: ar ? "تسجيل الدخول" : "Sign in" });
  await expect(submit).toBeEnabled();
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").fill(email);
  await page.getByLabel(ar ? "كلمة المرور" : "Password").fill(password);
  await submit.click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/app$`));
}

const arabicStoreNames: Record<string, string> = {
  "Store A": "متجر أ",
  "Store B": "متجر ب",
  "Store C": "متجر ج",
  "Store D": "متجر د",
  "Store E": "متجر هـ",
  "Store F": "متجر و",
};

async function openStore(page: Page, name: string, locale: "ar" | "en") {
  // The store list shows the localized store name (WEB-01), falling back to
  // the base name; seeded Arabic names map from the English ones.
  const arabic = arabicStoreNames[name];
  const label = locale === "ar" && arabic ? new RegExp(`${name}|${arabic}`) : name;
  await page.locator(".store-card", { hasText: label })
    .getByRole("link", { name: locale === "ar" ? "فتح المتجر" : "Open store" }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
  await waitForNav(page);
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

test("an empty new store shows one next step, the setup details and no zero panels", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "ar");
  await openStore(page, "Store C", "ar");

  await expect(page.getByRole("heading", { level: 1, name: "Store C" })).toBeVisible();

  // One primary next step: identity.
  const nextCard = page.locator(".home-card-next");
  await expect(nextCard).toBeVisible();
  await expect(nextCard).toContainText("الخطوة التالية");
  await expect(nextCard).toContainText("هوية المتجر");
  await expect(nextCard).toContainText("أكمل هوية المتجر");

  // The four step details plus the optional bot row; nothing is done yet.
  const steps = page.locator(".home-step");
  await expect(steps).toHaveCount(5);
  await expect(page.locator(".home-step", { hasText: "هوية المتجر" })).toBeVisible();
  await expect(page.locator(".home-step", { hasText: "قسم ومنتج منشور" })).toBeVisible();
  await expect(page.locator(".home-step", { hasText: "بوت المتجر متصل" })).toBeVisible();
  await expect(page.locator(".home-step", { hasText: "معاينة واختبار" })).toBeVisible();
  await expect(page.locator(".home-step", { hasText: "بوت الإشعارات" })).toContainText("اختياري");
  await expect(page.getByText("مكتملة")).toHaveCount(0);
  // WEB-01: the next step's action appears once, on the next-step card only.
  await expect(page.getByText("أكمل هوية المتجر")).toHaveCount(1);
  await expect(page.locator(".home-step-action")).toHaveCount(0);
  // The storefront bot step reports the Telegram page's connection state.
  await expect(page.locator(".home-step-bot-unlinked")).toHaveText("غير مربوط");

  // No attention section and no count badges for a draft store (no zero panels).
  await expect(page.getByRole("heading", { name: "يحتاج تدخلك" })).toHaveCount(0);
  await expect(page.locator(".home-card-count")).toHaveCount(0);

  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await expectNoHorizontalScroll(page, width);
  }

  // Home → setup step is one click.
  const start = Date.now();
  await nextCard.click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/[0-9a-f-]+/settings/storefront$`));
  console.log(`home→setup step: 1 click, ${Date.now() - start}ms`);
});

test("a completed setup step advances the home after a reload", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "ar");
  await openStore(page, "Store C", "ar");
  const storeId = storeIdOf(page);

  await expect(page.locator(".home-card-next")).toContainText("هوية المتجر");

  await page.locator(".home-card-next").click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/settings/storefront$`));
  await waitForHydration(page);

  await page.getByLabel("اسم المتجر بالعربية").fill("متجر ج");
  await page.getByLabel("اسم المتجر بالإنجليزية").fill("Store C");
  await page.getByLabel("ترحيب المتجر بالعربية").fill("أهلًا بك في متجر ج");
  await page.getByLabel("ترحيب المتجر بالإنجليزية").fill("Welcome to Store C");
  await page.getByLabel("هاتف الدعم").fill("+201000000009");
  await page.getByRole("button", { name: "حفظ الإعدادات" }).click();
  await expect(page.getByText("تم حفظ إعدادات المتجر.")).toBeVisible();

  // The identity step is done and the catalog step is next.
  await page.goto(`/ar/app/stores/${storeId}`);
  await expect(page.getByRole("heading", { level: 1, name: "متجر ج" })).toBeVisible();
  await expect(page.locator(".home-card-next")).toContainText("قسم ومنتج منشور");
  await expect(page.locator(".home-card-next")).toContainText("إضافة قسم");
  await expect(page.getByText("مكتملة")).toHaveCount(1);

  // A reload keeps the completed step and the advanced next step.
  await page.reload();
  await expect(page.locator(".home-card-next")).toContainText("قسم ومنتج منشور");
  await expect(page.locator(".home-card-next")).toContainText("إضافة قسم");
  await expect(page.getByText("مكتملة")).toHaveCount(1);
});

test("a working store shows real attention counts that match the filtered lists", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-d@example.test", "en");
  await openStore(page, "Store D", "en");
  const storeId = storeIdOf(page);

  await expect(page.getByRole("heading", { level: 1, name: "Store D" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Needs your attention" })).toBeVisible();

  const ordersCard = page.locator(".home-card", { hasText: "Orders that need action" });
  const transfersCard = page.locator(".home-card", { hasText: "Transfers awaiting review" });
  await expect(ordersCard).toBeVisible();
  await expect(transfersCard).toBeVisible();
  const ordersCount = Number((await ordersCard.locator(".home-card-count").innerText()).trim());
  const transfersCount = Number((await transfersCard.locator(".home-card-count").innerText()).trim());
  expect(ordersCount).toBe(2);
  expect(transfersCount).toBe(1);

  // Home → order detail: attention card, then the order (2 clicks).
  const start = Date.now();
  await ordersCard.click();
  await expect(page).toHaveURL(new RegExp(`/en/app/stores/${storeId}/orders\\?view=attention$`));
  await expect(page.getByRole("heading", { name: "Orders that need action" })).toBeVisible();
  await expect(page.locator(".order-list .order-card")).toHaveCount(ordersCount);
  await expect(page.getByRole("link", { name: "All orders" })).toBeVisible();
  await page.locator(".order-list .order-card").first()
    .getByRole("link", { name: "Open order" }).click();
  await expect(page).toHaveURL(new RegExp(`/en/app/stores/${storeId}/orders/[0-9a-f-]+$`));
  console.log(`home→order detail: 2 clicks, ${Date.now() - start}ms`);

  // The transfers card opens the filtered review list with the same count.
  await page.goto(`/en/app/stores/${storeId}`);
  await page.locator(".home-card", { hasText: "Transfers awaiting review" }).click();
  await expect(page).toHaveURL(new RegExp(`/en/app/stores/${storeId}/orders\\?view=transfers$`));
  await expect(page.getByRole("heading", { name: "Transfers awaiting review" })).toBeVisible();
  await expect(page.locator(".order-list .order-card")).toHaveCount(transfersCount);
  await expect(page.locator(".order-list .order-card").first())
    .toContainText("Transfer proof under review");
  await expectNoHorizontalScroll(page, 360);
});

test("a draft store mid-setup shows the store bot as the next step", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-b@example.test", "en");
  await openStore(page, "Store B", "en");

  await expect(page.getByRole("heading", { level: 1, name: "Store B" })).toBeVisible();
  await expect(page.locator(".home-card-next")).toContainText("Store bot connected");
  await expect(page.locator(".home-card-next")).toContainText("Link the store bot");
  // Identity and catalog are done; the bot step and preview are not.
  await expect(page.getByText("Done")).toHaveCount(2);
  await expectNoHorizontalScroll(page, 360);
});

test("an active store with nothing to do shows the nearest action instead of zero panels", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-e@example.test", "ar");
  await openStore(page, "Store E", "ar");
  const storeId = storeIdOf(page);

  await expect(page.getByRole("heading", { level: 1, name: "متجر هـ" })).toBeVisible();
  // No attention section and no count badges (no zero panels).
  await expect(page.getByRole("heading", { name: "يحتاج تدخلك" })).toHaveCount(0);
  await expect(page.locator(".home-card-count")).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "ابدأ باستقبال الطلبات" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "لا شيء يحتاج تدخلك الآن" })).toHaveCount(0);
  await page.getByRole("link", { name: "إضافة منتج", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products$`));

  // Orders: one empty state, not two repeated "no orders" messages.
  await page.goto(`/ar/app/stores/${storeId}/orders`);
  await expect(page.getByRole("heading", { level: 2, name: "لا توجد طلبات بعد." })).toBeVisible();
  await expect(page.getByText("لا توجد طلبات تحتاج انتباهك الآن.")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "كل الطلبات" })).toHaveCount(0);
});

test("a store whose orders are all handled shows the calm state, not onboarding (MED-02)", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-f@example.test", "ar");
  await openStore(page, "Store F", "ar");
  const storeId = storeIdOf(page);

  await expect(page.getByRole("heading", { level: 1, name: "متجر و" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "لا شيء يحتاج تدخلك الآن" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "ابدأ باستقبال الطلبات" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "يحتاج تدخلك", exact: true })).toHaveCount(0);
  await expect(page.locator(".home-card-count")).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);

  await page.getByRole("link", { name: "عرض كل الطلبات", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/orders$`));
  // The completed order is listed once with three separate, labelled facts.
  const card = page.locator(".order-list .order-card");
  await expect(card).toHaveCount(1);
  await expect(card.locator(".badge-state-no-action")).toHaveText("لا يحتاج إجراء");
  await expect(card.locator(".badge-order-collected")).toHaveText("مكتمل");
  await expect(card.locator(".badge-payment-cod_collected")).toHaveText("تم تحصيل COD");
  await expect(page.getByText("لا توجد طلبات تحتاج انتباهك الآن.")).toBeVisible();

  // #24 shipment details survive the display changes on the detail page.
  await card.getByRole("link", { name: "فتح الطلب" }).click();
  await expect(page.getByText("Synthetic Courier", { exact: true })).toBeVisible();
  await expect(page.getByText("TRK-F-0001", { exact: true })).toBeVisible();
  await expect(page.locator(".order-next strong")).toHaveText("لا توجد خطوة مطلوبة.");
  await expect(page.getByText("لا توجد خطوة مطلوبة.")).toHaveCount(1);
});

test("captures home states at RTL/LTR and dark viewports", async ({ browser }) => {
  test.setTimeout(240_000);
  const cases = [
    { email: "merchant-c@example.test", store: "Store C", slug: "home-draft", locales: ["ar", "en"] },
    { email: "merchant-d@example.test", store: "Store D", slug: "home-active", locales: ["ar", "en"] },
    { email: "merchant-e@example.test", store: "Store E", slug: "home-active-empty", locales: ["ar", "en"] },
  ] as const;

  for (const item of cases) {
    for (const locale of item.locales) {
      const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
      const page = await context.newPage();
      await login(page, item.email, locale);
      await openStore(page, item.store, locale);
      for (const width of [320, 360, 390]) {
        await page.setViewportSize({ width, height: 800 });
        await expectNoHorizontalScroll(page, width);
      }
      mkdirSync("docs/evidence/ux03", { recursive: true });
      for (const width of [360, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expectNoHorizontalScroll(page, width);
        await page.screenshot({
          path: `docs/evidence/ux03/${item.slug}-${locale}-${width}.png`,
          fullPage: true,
        });
      }
      await context.close();

      const dark = await browser.newContext({
        viewport: { width: 360, height: 800 },
        colorScheme: "dark",
      });
      const darkPage = await dark.newPage();
      await login(darkPage, item.email, locale);
      await openStore(darkPage, item.store, locale);
      await expectNoHorizontalScroll(darkPage, 360);
      await darkPage.screenshot({
        path: `docs/evidence/ux03/${item.slug}-${locale}-360-dark.png`,
        fullPage: true,
      });
      await dark.close();
    }
  }

  // The filtered orders views the home cards point to.
  const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await context.newPage();
  await login(page, "merchant-d@example.test", "ar");
  await openStore(page, "Store D", "ar");
  await page.locator(".home-card", { hasText: "طلبات تحتاج إجراءً" }).click();
  await page.waitForURL(/view=attention$/);
  await expect(page.locator(".order-list .order-card")).toHaveCount(2);
  await page.screenshot({
    path: "docs/evidence/ux03/orders-attention-ar-360.png",
    fullPage: true,
  });
  const storeId = storeIdOf(page);
  await page.goto(`/ar/app/stores/${storeId}/orders?view=transfers`);
  await page.waitForURL(/view=transfers$/);
  await expect(page.locator(".order-list .order-card")).toHaveCount(1);
  await page.screenshot({
    path: "docs/evidence/ux03/orders-transfers-ar-360.png",
    fullPage: true,
  });
  await context.close();
});
