import { merchantLanding, openMerchantStore } from "./fixtures/merchant-landing";
import { measureContrast, settleMerchantTheme, type ContrastMeasurement } from "./fixtures/merchant-v2-visual";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import { categories, channelConnections, inventory, notificationBots, productSkus, products, stores } from "../../src/db/schema";
import { createOrderStore } from "./fixtures/merchant-order-store";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for home browser tests.");

async function waitForNav(page: Page) {
  // Content-based wait only: `networkidle` is unreliable while the dev server
  // compiles and reloads the first navigation.
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-merchant-v2="nav"]');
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
  await waitForHydration(page);
  const submit = page.getByRole("button", { name: ar ? "تسجيل الدخول" : "Sign in" });
  await expect(submit).toBeEnabled();
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").fill(email);
  await page.getByLabel(ar ? "كلمة المرور" : "Password").fill(password);
  await submit.click();
  await expect(page).toHaveURL(merchantLanding(locale));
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
  await openMerchantStore(page, label);
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
  await waitForNav(page);
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function readRect(page: Page, selector: string) {
  return page.locator(selector).evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
  });
}

function expectInsideViewport(rect: { left: number; right: number; top: number; bottom: number }, width: number, height: number) {
  expect(rect.left, "left edge").toBeGreaterThanOrEqual(0);
  expect(rect.right, "right edge").toBeLessThanOrEqual(width);
  expect(rect.top, "top edge").toBeGreaterThanOrEqual(0);
  expect(rect.bottom, "bottom edge").toBeLessThanOrEqual(height);
}

test("an empty new store shows one next step, the setup details and no zero panels", async ({ page }) => {
  const storeId = await createOrderStore("draft", []);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-d@example.test", "ar");
  await page.goto(`/ar/app/stores/${storeId}`);

  await expect(page.getByRole("heading", { level: 1, name: "الرئيسية" })).toBeVisible();
  await expect(page.locator('[data-merchant-v2="header"]')).toContainText("MX-B Orders Fixture");

  // One primary next step: identity.
  const nextCard = page.locator('[data-merchant-v2="next-step-link"]');
  await expect(nextCard).toBeVisible();
  await expect(page.locator('[data-merchant-v2="home-m09"]')).toContainText("الخطوة التالية");
  await expect(page.locator('[data-merchant-v2="home-m09"]')).toContainText("هوية المتجر");
  await expect(nextCard).toContainText("أكمل هوية المتجر");

  // Required steps and optional actions are intentionally separate.
  // The promoted step must not be repeated in the three remaining rows.
  const steps = page.locator('[data-merchant-v2="home-m09"] ol > li');
  await expect(steps).toHaveCount(3);
  const optional = page.locator('[data-merchant-v2="optional-setup"]');
  await expect(optional.locator('[data-merchant-v2-row="step-assistant-optional"]')).toBeVisible();
  await expect(optional.locator('[data-merchant-v2-row="step-customize-optional"]')).toHaveAttribute("href", /customize=labels#storefront-labels-title$/);
  await expect(page.locator('[data-merchant-v2="setup-progress"] progress')).toHaveAttribute("value", "0");
  await expect(page.locator('[data-merchant-v2-row="step-identity"]')).toHaveCount(0);
  await expect(nextCard).toHaveAttribute("aria-current", "step");
  await expect(page.locator('[data-merchant-v2-row="step-catalog"]')).toContainText("أول منتج منشور");
  await expect(page.locator('[data-merchant-v2-row="step-storefrontBot"]')).toContainText("بوت المتجر غير مربوط");
  await expect(page.locator('[data-merchant-v2-row="step-preview"]')).toContainText("معاينة واختبار");
  await expect(page.locator('[data-merchant-v2-row="step-assistant-optional"]')).toContainText("اختياري");
  await expect(page.getByText("مكتملة")).toHaveCount(0);
  // WEB-01: the next step's action appears once, on the next-step card only.
  await expect(page.getByText("أكمل هوية المتجر")).toHaveCount(1);
  // The storefront bot step reports the Telegram page's connection state.
  await expect(page.locator('[data-merchant-v2-row="step-storefrontBot"]')).toContainText("غير مربوط");

  const review = page.locator('[data-merchant-v2="checkout-review"]');
  await expect(review).not.toHaveAttribute("open", "");
  await review.locator("summary").click();
  await expect(review.locator('a[href$="/payments"]')).toContainText("الدفع عند الاستلام");
  await expect(review.locator('a[href$="/shipping"]')).toContainText("التوصيل");

  // No attention section and no count badges for a draft store (no zero panels).
  await expect(page.getByRole("heading", { name: "يحتاج تدخلك" })).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="home-m11"]')).toHaveCount(0);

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

test("draft Home opens first-product authoring without an existing category in AR and EN", async ({ page }) => {
  test.setTimeout(90_000);
  const storeId = await createOrderStore("draft", []);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-d@example.test", "ar");
  await page.goto(`/ar/app/stores/${storeId}`);

  await expect(page.locator('[data-merchant-v2="home-m09"]')).toContainText("هوية المتجر");

  await page.locator('[data-merchant-v2="next-step-link"]').click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/settings/storefront$`));
  await waitForHydration(page);

  await page.getByLabel("اسم المتجر بالعربية").fill("متجر ج");
  await page.getByLabel("اسم المتجر بالإنجليزية").fill("Store C");
  await page.getByLabel("ترحيب المتجر بالعربية").fill("أهلًا بك في متجر ج");
  await page.getByLabel("ترحيب المتجر بالإنجليزية").fill("Welcome to Store C");
  await page.getByLabel("هاتف الدعم").fill("+201000000009");
  await page.getByRole("button", { name: "حفظ الإعدادات" }).click();
  await expect(page.getByText("تم حفظ إعدادات المتجر.")).toBeVisible();

  // Persisted identity advances Home without a manual category step.
  const arBase = `/ar/app/stores/${storeId}`;
  const enBase = `/en/app/stores/${storeId}`;
  await page.goto(arBase);
  await expect(page.locator('[data-merchant-v2="header"]')).toContainText("متجر ج");
  await expect(page.getByText("مكتملة")).toHaveCount(1);
  await page.reload();

  const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
  try {
    await expect.poll(() => db.select().from(categories).where(eq(categories.storeId, storeId)))
      .toHaveLength(0);
    for (const [base, title, action] of [
      [arBase, "أول منتج منشور", "إضافة منتج"],
      [enBase, "First published product", "Add product"],
    ]) {
      await page.goto(base);
      const next = page.locator('[data-merchant-v2="next-step-link"]');
      await expect(page.locator('[data-merchant-v2="home-m09"]')).toContainText(title);
      await expect(next).toContainText(action);
      await expect(next).toHaveAttribute("href", `${base}/products?new=1`);
      await expect(page.locator('[data-merchant-v2="home-m09"] ol').locator(`a[href="${base}/products?new=1"]`)).toHaveCount(0);
      await next.click();
      await expect(page).toHaveURL(`${base}/products?new=1`);
      await expect(page.getByRole("heading", { level: 1, name: action })).toBeVisible();
    }

    // Publish via the existing form with the category left unspecified.
    const name = page.getByLabel("Product name", { exact: true });
    await expect(name).toBeEditable();
    await name.fill("First fixture product");
    await page.getByLabel("Price").fill("45.00");
    await page.getByLabel("On-hand stock").fill("4");
    await page.getByRole("button", { name: "Add and publish" }).click();
    await expect(page).toHaveURL(new RegExp(`${enBase}/products/[0-9a-f-]+$`));
    await expect(page.getByRole("heading", { level: 1, name: "First fixture product" })).toBeVisible();
    const [automaticCategory] = await db.select({ slug: categories.slug })
      .from(categories).where(eq(categories.storeId, storeId));
    expect(automaticCategory?.slug).toBe("general");

    await page.goto(enBase);
    await expect(page.locator('[data-merchant-v2="next-step-link"]')).toHaveAttribute("href", `${enBase}/settings/telegram?return=storefront#channel-title`);
    await expect(page.locator('[data-merchant-v2-row="step-catalog"]'))
      .toHaveAttribute("href", `${enBase}/products`);
  } finally {
    await close();
  }
});

test("draft checkout and optional assistant reflect persisted settings without changing activation", async ({ page }) => {
  const storeId = await createOrderStore("draft", []);
  const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
  try {
    const [store] = await db.update(stores).set({
      fulfillmentMethod: "pickup", pickupInstructionsAr: "الاستلام من المتجر", pickupInstructionsEn: "Collect in store",
    })
      .where(eq(stores.id, storeId)).returning({ owner: stores.createdBy });
    await db.insert(notificationBots).values({
      storeId, createdByUserId: store.owner, status: "revoked",
      botTokenCiphertext: "fixture", webhookSecretHash: "fixture", webhookSecretCiphertext: "fixture",
      webhookUrl: "https://example.test/fixture",
    });
    await login(page, "merchant-d@example.test", "ar");
    for (const locale of ["ar", "en"] as const) {
      const ar = locale === "ar";
      const base = `/${locale}/app/stores/${storeId}`;
      await page.goto(base);
      await expect(page.locator('[data-merchant-v2="next-step-link"]')).toHaveAttribute("href", `${base}/settings/storefront`);
      const review = page.locator('[data-merchant-v2="checkout-review"]');
      await expect(review).toHaveAttribute("open", "");
      const payments = review.locator('a[href$="/payments"]');
      await expect(payments).toContainText(ar ? "الاستلام من المتجر غير متاح" : "Pickup is blocked");
      await expect(review.locator('a[href$="/shipping"]')).toContainText(ar ? "الاستلام من المتجر" : "Store pickup");
      await expect(page.locator('[data-merchant-v2-row="step-assistant-optional"]')).toContainText(ar ? "مفصول" : "Disconnected");
      await expect(page.locator('[data-merchant-v2-row="step-assistant-optional"]')).toHaveAttribute("href",
        `${base}/settings/telegram?return=merchant#notifications-title`);
      await payments.click();
      await expect(page).toHaveURL(`${base}/settings/payments`);
    }
  } finally {
    await close();
  }
});

test("a working store shows real attention counts that match the filtered lists", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-d@example.test", "en");
  await openStore(page, "Store D", "en");
  const storeId = storeIdOf(page);

  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await expect(page.locator('[data-merchant-v2="header"]')).toContainText("Store D");
  await expect(page.getByRole("heading", { name: "Needs your attention" })).toBeVisible();

  const ordersCard = page.locator('[data-merchant-v2-row="attention-orders"]');
  const transfersCard = page.locator('[data-merchant-v2-row="attention-transfers"]');
  await expect(ordersCard).toBeVisible();
  await expect(transfersCard).toBeVisible();
  const ordersCount = Number((await ordersCard.locator('[dir="ltr"]').innerText()).trim());
  const transfersCount = Number((await transfersCard.locator('[dir="ltr"]').innerText()).trim());
  expect(ordersCount).toBe(2);
  expect(transfersCount).toBe(1);

  // Home → order detail: attention card, then the order (2 clicks).
  const start = Date.now();
  await ordersCard.click();
  await expect(page).toHaveURL(new RegExp(`/en/app/stores/${storeId}/orders\\?view=attention$`));
  await expect(page.getByRole("heading", { name: "Orders that need action" })).toBeVisible();
  await expect(page.locator(".order-list .order-card")).toHaveCount(ordersCount);
  await expect(page.getByRole("link", { name: "All orders" })).toBeVisible();
  const openOrder = page.locator(".order-list .order-card").first().locator('[data-merchant-v2="order-open-cta"]');
  await expect(openOrder).toHaveAccessibleName(/^(Open order|Review transfer proof)$/);
  const destination = await openOrder.getAttribute("href");
  expect(destination).toMatch(new RegExp(`^/en/app/stores/${storeId}/orders/[0-9a-f-]+\\?view=attention(?:#order-payment)?$`));
  await openOrder.click();
  await expect(page).toHaveURL(new URL(destination!, page.url()).href);
  console.log(`home→order detail: 2 clicks, ${Date.now() - start}ms`);

  // The transfers card opens the filtered review list with the same count.
  await page.goto(`/en/app/stores/${storeId}`);
  await transfersCard.click();
  await expect(page).toHaveURL(new RegExp(`/en/app/stores/${storeId}/orders\\?view=transfers$`));
  await expect(page.getByRole("heading", { name: "Transfers awaiting review" })).toBeVisible();
  await expect(page.locator(".order-list .order-card")).toHaveCount(transfersCount);
  await expect(page.locator(".order-list .order-card").first())
    .toContainText("Transfer proof under review");
  await expectNoHorizontalScroll(page, 360);
});

for (const locale of ["ar", "en"] as const) {
  test(`${locale}: a paused active store shows one notice and still allows existing orders`, async ({ page }) => {
    test.setTimeout(60_000);
    const storeId = await createOrderStore("active", [{
      orderNumber: "EXISTING-WHILE-PAUSED",
      paymentMethod: "cod",
      paymentStatus: "cod_pending",
      fulfillmentMethod: "delivery",
      customerName: "Synthetic buyer",
    }]);
    const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
    try {
      const ar = locale === "ar";
      const noticeText = ar
        ? "استقبال الطلبات الجديدة متوقف مؤقتًا. يمكنك متابعة الطلبات الحالية."
        : "New orders are paused. You can still manage existing orders.";
      const base = `/${locale}/app/stores/${storeId}`;
      await page.setViewportSize({ width: 360, height: 640 });
      await login(page, "merchant-d@example.test", locale);
      const notice = page.getByRole("status").filter({ hasText: noticeText });
      await page.goto(base);
      await expect(notice).toHaveCount(0);

      await db.update(stores).set({ orderIntakeEnabled: false }).where(eq(stores.id, storeId));
      await page.reload();
      await expect(page.locator('[data-merchant-v2="home-m14"]')).toBeVisible();
      await expect(page.getByRole("alert").filter({ hasText: noticeText })).toBeVisible();
      await expect(page.getByRole("status")).toContainText(ar ? "الطلبات متوقفة" : "Intake paused");
      // M14 parity: existing pending orders must still surface in the attention list.
      await expect(page.locator('[data-merchant-v2="attention-section"]')).toBeVisible();
      await expect(page.locator('[data-merchant-v2-row="attention-orders"]')).toBeVisible();
      await expect(page.locator('[data-merchant-v2="share-box"]')).toHaveCount(0);
      await expect(page.locator('[data-merchant-v2="launch-action"]')).toHaveCount(0);
      await expectNoHorizontalScroll(page, 360);
      await page.locator('[data-merchant-v2-row="attention-orders"]').click();
      await page.getByRole("link", { name: "EXISTING-WHILE-PAUSED", exact: true }).click();
      await waitForHydration(page);
      const accept = page.getByRole("button", { name: ar ? "اقبل الطلب" : "Accept the order", exact: true });
      await expect(accept).toBeEnabled();
      const [response] = await Promise.all([
        page.waitForResponse(response => response.request().method() === "POST" &&
          new URL(response.url()).pathname.endsWith("/commands")),
        accept.click(),
      ]);
      expect(response.status()).toBe(200);
      await expect(page.locator(".badge-order-accepted")).toBeVisible();

      await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeId));
      await page.goto(base);
      await expect(page.locator('[data-merchant-v2="home-m14"]')).toHaveCount(0);
      await expect(page.locator('[data-merchant-v2="home-m15"]')).toBeVisible();
      await expect(page.getByText(ar
        ? "المتجر موقوف. يمكنك مراجعة البيانات فقط."
        : "The store is suspended. You can review data only.", { exact: true })).toBeVisible();
    } finally {
      await close();
    }
  });
}

test("a draft store mid-setup shows the store bot as the next step", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-b@example.test", "en");
  await openStore(page, "Store B", "en");

  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await expect(page.locator('[data-merchant-v2="header"]')).toContainText("Store B");
  await expect(page.locator('[data-merchant-v2="home-m09"]')).toContainText("Store bot not connected");
  await expect(page.locator('[data-merchant-v2="next-step-link"]')).toHaveText("Connect your bot");
  await expect(page.locator('[data-merchant-v2-row="step-preview"]')).toBeVisible();
  // Identity and catalog are done; the bot step and preview are not.
  await expect(page.locator('[data-merchant-v2="home-m09"]').getByText("Done")).toHaveCount(2);
  await expect(page.locator('[data-launch-task="activity"]')).toHaveAttribute("data-complete", "true");
  await expect(page.locator('[data-launch-task="product"]')).toHaveAttribute("data-complete", "true");
  await expect(page.locator('[data-launch-task="telegram"]')).toHaveAttribute("aria-current", "step");
  await expectNoHorizontalScroll(page, 360);

  const storeId = storeIdOf(page);
  const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
  try {
    const [store] = await db.select({ ownerId: stores.createdBy }).from(stores).where(eq(stores.id, storeId));
    const [connection] = await db.insert(channelConnections).values({
      storeId, provider: "telegram", status: "active", botUsername: "fixture_home_b_bot",
      providerBotId: "490000092", activatedAt: new Date(),
      botTokenCiphertext: "fixture", webhookSecretHash: "fixture",
      webhookSecretCiphertext: "fixture", webhookUrl: "https://example.test/webhook",
      linkedByUserId: store.ownerId,
    }).returning({ id: channelConnections.id });
    try {
      for (const locale of ["en", "ar"] as const) {
        const base = `/${locale}/app/stores/${storeId}`;
        const state = locale === "ar" ? "يحتاج إلى إصلاح" : "Needs attention";
        await page.goto(base);
        await expect(page.locator('[data-merchant-v2="next-step-link"]')).toHaveAttribute("href", `${base}/settings/telegram?return=storefront#channel-title`);
        await expect(page.locator('[data-merchant-v2="home-m09"]')).toContainText(state);
        await page.goto(`${base}/settings`);
        await expect(page.locator('main a[href$="#channel-title"]')).toContainText(state);
      }

      await db.update(channelConnections).set({ status: "linking" })
        .where(eq(channelConnections.id, connection.id));
      await page.goto(`/en/app/stores/${storeId}`);
      await expect(page.locator('[data-merchant-v2="home-m09"]'))
        .toContainText("Waiting for link confirmation");
      await expect(page.locator('[data-merchant-v2="next-step-link"]')).toContainText("Continue link confirmation");

      await db.update(channelConnections).set({ status: "active", providerVerifiedAt: new Date() })
        .where(eq(channelConnections.id, connection.id));
      const base = `/en/app/stores/${storeId}`;
      await page.goto(base);
      await expect(page.locator('[data-merchant-v2="home-m10"]')).toBeVisible();
      await expect(page.locator('[data-merchant-v2="next-step-link"]')).toHaveAttribute("href", `${base}/preview`);
      await expect(page.locator('[data-merchant-v2-row="step-storefrontBot"]')).toContainText("Connected");
      await expect(page.locator('[data-merchant-v2-row="step-storefrontBot"]')).toContainText("Store bot connected");
    } finally {
      await db.delete(channelConnections).where(eq(channelConnections.id, connection.id));
    }
  } finally {
    await close();
  }
});

test("an active store with nothing to do shows the nearest action instead of zero panels", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-e@example.test", "ar");
  await openStore(page, "Store E", "ar");
  const storeId = storeIdOf(page);

  await expect(page.getByRole("heading", { level: 1, name: "الرئيسية" })).toBeVisible();
  await expect(page.locator('[data-merchant-v2="header"]')).toContainText("متجر هـ");
  await expect(page.locator('[data-merchant-v2="home-m12"]')).toBeVisible();
  // No attention section and no count badges (no zero panels).
  await expect(page.getByRole("heading", { name: "يحتاج تدخلك" })).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="home-m11"]')).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "لم تصلك طلبات بعد" })).toBeVisible();
  await expect(page.getByText("لم يصل أي طلب بعد.", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "إضافة منتج", exact: true }))
    .toHaveAttribute("href", new RegExp(`/ar/app/stores/${storeId}/products\\?new=1$`));
  await page.getByRole("link", { name: "إضافة منتج", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products\\?new=1$`));

  // Orders: one empty state, not two repeated "no orders" messages.
  await page.goto(`/ar/app/stores/${storeId}/orders`);
  await expect(page.getByRole("heading", { level: 2, name: "لا توجد طلبات بعد." })).toBeVisible();
  await expect(page.getByText("لا توجد طلبات تحتاج انتباهك الآن.")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "كل الطلبات" })).toHaveCount(0);
});

test("a store with handled orders shows the quiet state and a link to the order history", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-f@example.test", "ar");
  await openStore(page, "Store F", "ar");
  const storeId = storeIdOf(page);

  await expect(page.getByRole("heading", { level: 1, name: "الرئيسية" })).toBeVisible();
  await expect(page.locator('[data-merchant-v2="header"]')).toContainText("متجر و");
  await expect(page.locator('[data-merchant-v2="home-m13"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "لا توجد مهام تحتاج تدخلك" })).toBeVisible();
  await expect(page.getByText("لم يصل أي طلب بعد.", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "يحتاج تدخلك", exact: true })).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="home-m11"]')).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);

  await page.getByRole("link", { name: "عرض كل الطلبات", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/orders(?:\\?view=all)?$`));
  // The completed order is listed once with three separate, labelled facts.
  const card = page.locator(".order-list .order-card");
  await expect(card).toHaveCount(1);
  await expect(card.locator(".badge-state-no-action")).toHaveText("لا يحتاج إجراء");
  await expect(card.locator(".badge-order-collected")).toHaveText("مكتمل");
  await expect(card.locator(".badge-payment-cod_collected")).toHaveText("تم تحصيل COD");
  await expect(page.locator(".order-list")).toHaveCount(1);

  // #24 shipment details survive the display changes on the detail page.
  await card.getByRole("link", { name: "فتح الطلب" }).click();
  await expect(page.getByText("Synthetic Courier", { exact: true })).toBeVisible();
  await expect(page.getByText("TRK-F-0001", { exact: true })).toBeVisible();
  await expect(page.locator(".order-next strong")).toHaveText("لا توجد خطوة مطلوبة.");
  await expect(page.getByText("لا توجد خطوة مطلوبة.")).toHaveCount(1);
});

for (const locale of ["ar", "en"] as const) {
  test(`${locale}: buyer proof stays out of tasks and suspension explains read-only access`, async ({ page }) => {
    const waitingStore = await createOrderStore("active", [{
      orderNumber: "AWAITING-PROOF",
      paymentMethod: "manual_wallet",
      paymentStatus: "wallet_awaiting_proof",
    }]);
    const suspendedStore = await createOrderStore("suspended", [{ orderNumber: "SUSPENDED-COD" }]);
    await page.setViewportSize({ width: 360, height: 800 });
    await login(page, "merchant-d@example.test", locale);
    const ar = locale === "ar";

    await page.goto(`/${locale}/app/stores/${waitingStore}`);
    await expect(page.getByRole("heading", {
      name: ar ? "لا توجد مهام تحتاج تدخلك" : "Nothing needs your attention",
    })).toBeVisible();
    await expect(page.locator('[data-merchant-v2="home-m11"]')).toHaveCount(0);
    await expect(page.getByRole("link", { name: ar ? "عرض كل الطلبات" : "View all orders" })).toBeVisible();

    await page.goto(`/${locale}/app/stores/${suspendedStore}`);
    await expect(page.getByText(ar
      ? "المتجر موقوف. يمكنك مراجعة البيانات فقط."
      : "The store is suspended. You can review data only.",
    )).toBeVisible();
    await expect(page.locator('[data-merchant-v2="home-m11"], [data-merchant-v2="home-m09"]')).toHaveCount(0);
    await expectNoHorizontalScroll(page, 360);
    await page.goto(`/${locale}/app/stores/${suspendedStore}/orders`);
    await expect(page.getByText(ar
      ? "المتجر موقوف. يمكنك مراجعة الطلبات فقط."
      : "The store is suspended. Orders are read only.",
    )).toBeVisible();
    await expect(page.getByRole("link", { name: "SUSPENDED-COD" })).toBeVisible();
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expectNoHorizontalScroll(page, width);
    }
  });
}

test("store preview action keeps contrast in dark appearance", async ({ page }) => {
  await login(page, "merchant-d@example.test", "en");
  await openStore(page, "Store D", "en");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-merchant-appearance", "light");
  await settleMerchantTheme(page, "dark");

  const preview = page.locator('[data-merchant-v2="home"] a[href$="/preview"]');
  await expect(preview).toBeVisible();
  await expect(preview).toHaveCSS("background-color", "rgb(29, 41, 59)");
  await expect(preview).toHaveCSS("color", "rgb(241, 244, 251)");
});

test("store header menus retain access with a long localized store name", async ({ page }, info) => {
  test.setTimeout(90_000);
  const storeId = await createOrderStore("draft", []);
  const longName = "Nokmel Merchant Workspace with a Deliberately Long Store Name";
  const longNameAr = "متجر نكمل التجريبي للاسم الطويل الذي يجب أن يلتف أو يختصر دون إخفاء القوائم";
  const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
  try {
    await db.update(stores).set({ name: longName, nameAr: longNameAr, nameEn: longName })
      .where(eq(stores.id, storeId));
  } finally {
    await close();
  }

  mkdirSync(info.outputDir, { recursive: true });
  const geometry: Array<Record<string, unknown>> = [];
  const viewports = [
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 412, height: 915 },
    { width: 1440, height: 900 },
  ];

  await login(page, "merchant-d@example.test", "en");
  for (const locale of ["ar", "en"] as const) {
    await page.goto(`/${locale}/app/stores/${storeId}`);
    await waitForNav(page);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const viewport of viewports) {
        await page.setViewportSize(viewport);
        await expectNoHorizontalScroll(page, viewport.width);
        if (viewport.width >= 1440) {
          const home = await page.locator('[data-merchant-v2="home"]').boundingBox();
          expect(home?.width).toBeLessThanOrEqual(960);
        }

        const headerBoxes = await page.evaluate(() => {
          const selectors = [
            '[data-merchant-v2="brand-link"]',
            '[data-merchant-v2="store-switcher-trigger"]',
            '[data-merchant-v2="account-trigger"]',
          ];
          return selectors.map((selector) => {
            const rect = document.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
            return { selector, left: rect.left, right: rect.right };
          });
        });
        for (const first of headerBoxes) {
          for (const second of headerBoxes) {
            if (first === second) continue;
            const overlaps = first.left < second.right && second.left < first.right;
            expect(overlaps, `${first.selector} overlaps ${second.selector}`).toBe(false);
          }
        }
        if (viewport.width === 360 && colorScheme === "light") {
          await page.screenshot({ path: info.outputPath(`r4-header-closed-${locale}-360.png`) });
        }
      }

      await page.setViewportSize({ width: 360, height: 800 });
      const switcher = page.locator('[data-merchant-v2="store-switcher-trigger"]');
      await switcher.click();
      const switcherMenu = page.locator("dialog[open]");
      await expect(switcherMenu).toBeVisible();
      const switcherRect = await readRect(page, "dialog[open]");
      expectInsideViewport(switcherRect, 360, 800);
      geometry.push({ locale, colorScheme, viewport: { width: 360, height: 800 }, menu: "store-switcher", rect: switcherRect });
      const localizedName = locale === "ar" ? longNameAr : longName;
      const localizedStatus = locale === "ar" ? "إعداد" : "Setup";
      await expect(switcherMenu.locator("a[aria-current=page]")).toContainText(localizedName);
      await expect(switcherMenu.locator("a[aria-current=page]")).toContainText(localizedStatus);
      expect(await switcherMenu.locator("a").count()).toBeGreaterThan(1);
      if (colorScheme === "light") {
        await page.screenshot({ path: info.outputPath(`r4-header-switcher-open-${locale}-360.png`) });
      }

      await page.keyboard.press("Escape");
      await expect(switcherMenu).toHaveCount(0);
      await expect(switcher).toBeFocused();

      const account = page.locator('[data-merchant-v2="account-trigger"]');
      await account.click();
      const accountMenu = page.locator("dialog[open]");
      await expect(accountMenu).toBeVisible();
      const accountRect = await readRect(page, "dialog[open]");
      expectInsideViewport(accountRect, 360, 800);
      geometry.push({ locale, colorScheme, viewport: { width: 360, height: 800 }, menu: "account", rect: accountRect });
      if (colorScheme === "light") {
        await page.screenshot({ path: info.outputPath(`r4-header-account-open-${locale}-360.png`) });
      }
      await page.keyboard.press("Escape");
      await expect(accountMenu).toHaveCount(0);
      await expect(account).toBeFocused();

      if (colorScheme === "light") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await switcher.click();
        await expect(switcherMenu).toBeVisible();
        const desktopSwitcherRect = await readRect(page, "dialog[open]");
        expectInsideViewport(desktopSwitcherRect, 1440, 900);
        geometry.push({ locale, colorScheme, viewport: { width: 1440, height: 900 }, menu: "store-switcher", rect: desktopSwitcherRect });
        await page.keyboard.press("Escape");
        await account.click();
        await expect(accountMenu).toBeVisible();
        const desktopAccountRect = await readRect(page, "dialog[open]");
        expectInsideViewport(desktopAccountRect, 1440, 900);
        geometry.push({ locale, colorScheme, viewport: { width: 1440, height: 900 }, menu: "account", rect: desktopAccountRect });
        await page.keyboard.press("Escape");
        await expect(accountMenu).toHaveCount(0);
      }
    }
  }

  writeFileSync(info.outputPath("r4-header-geometry.json"), `${JSON.stringify(geometry, null, 2)}\n`);
});

test("captures home states at RTL/LTR and dark viewports", async ({ browser }, info) => {
  test.setTimeout(540_000);
  const draftStore = await createOrderStore("draft", []);
  const m10Store = await createOrderStore("draft", []);
  const pausedNoAttentionStore = await createOrderStore("active", []);
  const pausedWithAttentionStore = await createOrderStore("active", [
    {
      orderNumber: "PAUSED-TRANSFER",
      paymentMethod: "manual_wallet",
      paymentStatus: "wallet_under_review",
      fulfillmentMethod: "pickup",
      customerName: null,
    },
    {
      orderNumber: "PAUSED-COD",
      paymentMethod: "cod",
      paymentStatus: "cod_pending",
      fulfillmentMethod: "delivery",
      customerName: "Synthetic buyer",
    },
  ]);
  const suspendedStore = await createOrderStore("suspended", [{ orderNumber: "CAPTURE-SUSPENDED" }]);

  // Seed M10 (ready to preview, NOT eligible to launch) and M14 stores in disposable DB.
  const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
  try {
    const [m10Row] = await db.update(stores).set({
      nameAr: "متجر جاهز للمعاينة",
      nameEn: "Ready Preview Store",
      greetingAr: "مرحبًا بكم في متجرنا",
      greetingEn: "Welcome to our store",
      supportPhone: "+201000000077",
    }).where(eq(stores.id, m10Store)).returning({ ownerId: stores.createdBy });
    await db.insert(channelConnections).values({
      storeId: m10Store,
      provider: "telegram",
      status: "active",
      botUsername: "fixture_m10_preview_bot",
      providerBotId: "490000110",
      activatedAt: new Date(),
      providerVerifiedAt: new Date(),
      botTokenCiphertext: "fixture",
      webhookSecretHash: "fixture",
      webhookSecretCiphertext: "fixture",
      webhookUrl: "https://example.test/webhook",
      linkedByUserId: m10Row.ownerId,
    });
    const [m10Category] = await db.insert(categories).values({
      storeId: m10Store,
      slug: "general",
      nameAr: "عام",
      nameEn: "General",
      enabled: true,
    }).returning({ id: categories.id });
    const [m10Product] = await db.insert(products).values({
      storeId: m10Store,
      categoryId: m10Category.id,
      slug: "fixture-m10-item",
      nameAr: "منتج جاهز",
      nameEn: "Ready item",
      status: "published",
      saleEnabled: true,
      publishedAt: new Date(),
      createdBy: m10Row.ownerId,
    }).returning({ id: products.id });
    const [m10Sku] = await db.insert(productSkus).values({
      storeId: m10Store,
      productId: m10Product.id,
      code: "M10-FIXTURE-1",
      priceMinor: 25000,
      isDefault: true,
    }).returning({ id: productSkus.id });
    await db.insert(inventory).values({
      skuId: m10Sku.id,
      storeId: m10Store,
      onHand: 5,
    });
    await db.update(stores).set({ orderIntakeEnabled: false }).where(eq(stores.id, pausedNoAttentionStore));
    await db.update(stores).set({ orderIntakeEnabled: false }).where(eq(stores.id, pausedWithAttentionStore));
  } finally {
    await close();
  }

  const cases = [
    { email: "merchant-d@example.test", storeId: draftStore, slug: "home-draft-empty" },
    { email: "merchant-b@example.test", store: "Store B", slug: "home-draft-bot-next" },
    { email: "merchant-d@example.test", storeId: m10Store, slug: "home-m10-ready-not-eligible" },
    { email: "merchant-d@example.test", store: "Store D", slug: "home-active-attention" },
    { email: "merchant-e@example.test", store: "Store E", slug: "home-active-no-orders" },
    { email: "merchant-f@example.test", store: "Store F", slug: "home-active-handled-orders" },
    { email: "merchant-d@example.test", storeId: pausedNoAttentionStore, slug: "home-m14-paused-no-attention" },
    { email: "merchant-d@example.test", storeId: pausedWithAttentionStore, slug: "home-m14-paused-with-attention" },
    { email: "merchant-d@example.test", storeId: suspendedStore, slug: "home-suspended" },
  ];
  const viewports = [
    { width: 360, height: 640, name: "360x640" },
    { width: 390, height: 844, name: "390x844" },
    { width: 412, height: 915, name: "412x915" },
    { width: 1440, height: 900, name: "1440x900" },
  ];
  const contrastReport: ContrastMeasurement[] = [];

  for (const item of cases) {
    for (const locale of ["ar", "en"] as const) {
      const context = await browser.newContext({ viewport: viewports[0], colorScheme: "light" });
      const page = await context.newPage();
      await login(page, item.email, locale);
      if (item.storeId) await page.goto(`/${locale}/app/stores/${item.storeId}`);
      else await openStore(page, item.store!, locale);
      await waitForNav(page);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");

      // Functional assertions for M10 (not eligible to launch) and new M14 captures
      if (item.slug === "home-m10-ready-not-eligible") {
        await expect(page.locator('[data-merchant-v2="home-m10"]')).toBeVisible();
        await expect(page.locator('[data-merchant-v2="launch-action"]')).toHaveCount(0);
        await expect(page.locator('[data-merchant-v2="next-step-link"]')).toHaveAttribute(
          "href",
          `/${locale}/app/stores/${m10Store}/preview`,
        );
      }
      if (item.slug === "home-m14-paused-no-attention") {
        await expect(page.locator('[data-merchant-v2="home-m14"]')).toBeVisible();
        await expect(page.locator('[data-merchant-v2="attention-section"]')).toHaveCount(0);
        await expect(page.locator('[data-merchant-v2="share-box"]')).toHaveCount(0);
        await expect(page.locator('[data-merchant-v2="launch-action"]')).toHaveCount(0);
      }
      if (item.slug === "home-m14-paused-with-attention") {
        await expect(page.locator('[data-merchant-v2="home-m14"]')).toBeVisible();
        await expect(page.locator('[data-merchant-v2="attention-section"]')).toBeVisible();
        await expect(page.locator('[data-merchant-v2-row="attention-transfers"] [dir="ltr"]')).toHaveText("1");
        await expect(page.locator('[data-merchant-v2-row="attention-orders"] [dir="ltr"]')).toHaveText("2");
        const order = await page.locator('[data-merchant-v2="attention-section"] a[data-merchant-v2-row^="attention-"]')
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-merchant-v2-row")));
        expect(order).toEqual(["attention-transfers", "attention-orders"]);
        await expect(page.locator('[data-merchant-v2="share-box"]')).toHaveCount(0);
        await expect(page.locator('[data-merchant-v2="launch-action"]')).toHaveCount(0);
      }

      for (const viewport of viewports) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.mouse.move(0, 0);
        await expectNoHorizontalScroll(page, viewport.width);

        for (const theme of ["light", "dark"] as const) {
          await settleMerchantTheme(page, theme);
          await expectNoHorizontalScroll(page, viewport.width);

          // Sample WCAG 2.2 AA contrast once per case at 390x844
          if (viewport.width === 390 && (item.slug === "home-active-attention" || item.slug === "home-m14-paused-with-attention" || item.slug === "home-suspended")) {
            const checks: Array<{ sel: string; label: string; req: number }> = [
              { sel: '[data-merchant-v2="nav"] a[aria-current="page"]', label: `${item.slug} nav active`, req: 4.5 },
              { sel: '[data-merchant-v2="nav"] a:not([aria-current="page"])', label: `${item.slug} nav inactive`, req: 4.5 },
              { sel: '[data-merchant-v2="home"] h1', label: `${item.slug} heading`, req: 4.5 },
              { sel: '[data-merchant-v2="wordmark"]', label: `${item.slug} wordmark`, req: 4.5 },
            ];
            if (item.slug === "home-active-attention") {
              checks.push(
                { sel: '[data-merchant-v2="home"] a[href$="/products?new=1"]', label: `${item.slug} primary cta`, req: 4.5 },
                { sel: '[data-merchant-v2="home"] a[href$="/preview"]', label: `${item.slug} secondary cta`, req: 4.5 },
              );
            }
            for (const c of checks) {
              const m = await measureContrast(page, c.sel, {
                label: c.label,
                theme,
                locale,
                viewport: viewport.name,
                required: c.req,
              });
              if (m) {
                contrastReport.push(m);
                expect(m.ratio, `${m.label} (${locale}/${theme}): ${m.foreground} on ${m.background}`).toBeGreaterThanOrEqual(m.required);
              }
            }
          }

          await page.screenshot({
            path: info.outputPath(`${item.slug}-${locale}-${viewport.name}-${theme}.png`),
            animations: "disabled",
          });
        }
      }
      await context.close();
    }
  }
  writeFileSync(info.outputPath("merchant-v2-contrast-report.json"), `${JSON.stringify(contrastReport, null, 2)}\n`);

  // The filtered orders views the home cards point to.
  const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await context.newPage();
  await login(page, "merchant-d@example.test", "ar");
  await openStore(page, "Store D", "ar");
  await page.getByRole("link", { name: /راجع الطلبات/ }).click();
  await page.waitForURL(/view=attention$/);
  await expect(page.locator(".order-list .order-card")).toHaveCount(2);
  await page.screenshot({
    path: info.outputPath("orders-attention-ar-360.png"),
    fullPage: true,
  });
  const storeId = storeIdOf(page);
  await page.goto(`/ar/app/stores/${storeId}/orders?view=transfers`);
  await page.waitForURL(/view=transfers$/);
  await expect(page.locator(".order-list .order-card")).toHaveCount(1);
  await page.screenshot({
    path: info.outputPath("orders-transfers-ar-360.png"),
    fullPage: true,
  });
  await context.close();
});

for (const locale of ["ar", "en"] as const) {
  test(`${locale}: existing active shops can resume setup without resetting intake or opening settings`, async ({ page }) => {
    test.setTimeout(100_000);
    const id = await createOrderStore("active", []);
    const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
    try {
      await db.update(stores).set({ orderIntakeEnabled: false }).where(eq(stores.id, id));
    } finally {
      await close();
    }
    const base = `/${locale}/app/stores/${id}`;
    await page.setViewportSize({ width: 360, height: 800 });
    await login(page, "merchant-d@example.test", locale);
    await page.goto(base);
    const guide = page.locator('[data-merchant-v2="home"] > details[data-launch="resume"]');
    const summary = guide.locator("summary");
    await expect(summary).toBeVisible();
    await expect(guide).not.toHaveAttribute("open", "");
    await summary.press("Enter");
    await expect(guide.locator("[aria-current=step]")).toHaveCount(1);
    await summary.press("Space");
    await expect(guide.locator("ol")).not.toBeVisible();
    await summary.click();
    await expect(page).toHaveURL(base);
    await expect(page.locator('[data-launch="paused"]')).toBeVisible();
    await expect(page.locator("[data-launch-task]")).toHaveCount(5);
    await expectNoHorizontalScroll(page, 360);
    for (const task of ["activity", "product", "telegram", "shipping", "payments"]) {
      const link = page.locator(`[data-launch-task="${task}"]`);
      if (task === "product" && await link.getAttribute("data-complete") === "true") continue;
      await link.click();
      await expect(page.locator('[data-launch="step"]')).toBeVisible();
      expect(page.url()).not.toContain("/settings");
      await page.locator('[data-launch="step"] > a').first().click();
      await expect(page.locator('[data-launch="paused"]')).toBeVisible();
    }
  });
}

test("launch guide saves a preset and first product and resumes after reload without settings", async ({ page }) => {
  test.setTimeout(100_000);
  const id = await createOrderStore("draft", []);
  const base = `/en/app/stores/${id}`;
  await login(page, "merchant-d@example.test", "en");
  await page.goto(base + "?setup=activity");
  await waitForHydration(page);
  const profile = page.locator('[data-launch="profile"]');
  await profile.locator('[data-activity="physical"]').click();
  for (const [index, value] of ["متجر", "Store", "مرحبًا", "Welcome", "+201000000009"].entries()) {
    await profile.locator("input").nth(index).fill(value);
  }
  await profile.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.locator('[data-launch-task="activity"]')).toHaveAttribute("data-complete", "true");
  await page.locator('[data-launch-task="product"]').click();
  await expect(page.getByLabel("Product name", { exact: true })).toBeEditable();
  await page.getByLabel("Product name", { exact: true }).fill("Launch guide item");
  await page.getByLabel("Price").fill("45.00");
  await page.getByLabel("On-hand stock").fill("4");
  await page.getByRole("button", { name: "Add and publish" }).click();
  await expect(page).toHaveURL(base + "?setup=guide");
  await page.reload();
  await expect(page.locator('[data-launch-task="product"]')).toHaveAttribute("data-complete", "true");
  await expect(page.locator('[data-launch-task="telegram"]')).toContainText("Next");
  await expect(page.locator('[data-merchant-v2="home"] details[data-launch="resume"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="next-step-link"]')).toBeHidden();
});

test("course setup skips shipping, validates required inputs and publishes the same digital draft", async ({ page }) => {
  test.setTimeout(100_000);
  const id = await createOrderStore("active", []);
  const base = `/en/app/stores/${id}`;
  await login(page, "merchant-d@example.test", "en");
  await page.goto(base + "?setup=activity");
  await waitForHydration(page);
  const profile = page.locator('[data-launch="profile"]');
  await profile.locator('[data-activity="courses"]').click();
  for (const [index, value] of ["متجر", "Store", "مرحبًا", "Welcome", "+201000000009"].entries()) {
    await profile.locator("input").nth(index).fill(value);
  }
  await profile.getByRole("button", { name: "Save and continue" }).click();
  await expect(page.locator('[data-launch-task="activity"]')).toHaveAttribute("data-complete", "true");
  await expect(page.locator("[data-launch-task]")).toHaveCount(3);
  await expect(page.locator("[data-launch-task]").nth(1)).toHaveAttribute("data-launch-task", "telegram");
  await page.locator('[data-launch-task="product"]').click();
  await expect(page.getByLabel("Course name", { exact: true })).toBeEditable();
  const save = page.getByRole("button", { name: "Save and continue to delivery" });
  await save.click();
  await expect(page.locator("#new-product-name")).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#new-product-price")).toHaveAttribute("aria-invalid", "true");
  await page.locator("#new-product-name").fill("Course fixture");
  await page.locator("#new-product-price").fill("5000");
  await page.locator("#new-product-stock").fill("50");
  await save.click();
  const message = page.locator("#delivery textarea");
  await expect(message).toBeVisible();
  await page.goto(base + "?setup=guide");
  await expect(page.locator('[data-launch-task="product"]')).toContainText("Finish your draft");
  await page.locator('[data-launch-task="product"]').click();
  await expect(message).toBeHidden();
  await page.locator('[data-merchant-v2="m20-publish-button"]').click();
  await expect(message).toBeVisible();
  await message.fill("Welcome to the course");
  await page.getByRole("button", { name: "Save delivery settings" }).click();
  await expect(page.locator("#delivery")).toHaveAttribute("data-saved-revision", "1");
  await page.getByRole("button", { name: "Go to publish button" }).click();
  await page.locator('[data-merchant-v2="m20-publish-button"]').click();
  await expect(page.locator('[data-merchant-v2="m20-publish-button"]')).toHaveCount(0);
  await page.goto(base + "?setup=guide");
  await expect(page.locator('[data-launch-task="product"]')).toHaveAttribute("data-complete", "true");
  const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
  try {
    const rows = await db.select({ status: products.status, digital: products.automaticDelivery }).from(products).where(eq(products.storeId, id));
    expect(rows).toEqual([{ status: "published", digital: true }]);
  } finally {
    await close();
  }
});
