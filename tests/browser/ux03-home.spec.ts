import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import { categories, channelConnections, notificationBots, stores } from "../../src/db/schema";
import { createOrderStore } from "./fixtures/merchant-order-store";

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
  await waitForHydration(page);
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
  await expect(page.locator(".store-header")).toContainText("MX-B Orders Fixture");

  // One primary next step: identity.
  const nextCard = page.locator(".home-card-next");
  await expect(nextCard).toBeVisible();
  await expect(nextCard).toContainText("الخطوة التالية");
  await expect(nextCard).toContainText("هوية المتجر");
  await expect(nextCard).toContainText("أكمل هوية المتجر");

  // The promoted step is not repeated among the three other steps and optional bot.
  const steps = page.locator(".home-step");
  await expect(steps).toHaveCount(4);
  await expect(page.locator(".home-step", { hasText: "هوية المتجر" })).toHaveCount(0);
  await expect(nextCard).toHaveAttribute("aria-current", "step");
  await expect(page.locator(".home-step", { hasText: "أول منتج منشور" })).toBeVisible();
  await expect(page.locator(".home-step", { hasText: "بوت المتجر غير مربوط" })).toBeVisible();
  await expect(page.locator(".home-step", { hasText: "معاينة واختبار" })).toBeVisible();
  await expect(page.locator(".home-step", { hasText: "مساعد متجرك" })).toContainText("اختياري");
  await expect(page.getByText("مكتملة")).toHaveCount(0);
  // WEB-01: the next step's action appears once, on the next-step card only.
  await expect(page.getByText("أكمل هوية المتجر")).toHaveCount(1);
  await expect(page.locator(".home-step-action")).toHaveCount(0);
  // The storefront bot step reports the Telegram page's connection state.
  await expect(page.locator(".home-step-bot-unlinked")).toHaveText("غير مربوط");

  const review = page.locator(".home-checkout-review");
  await expect(review).not.toHaveAttribute("open", "");
  await review.locator("summary").click();
  await expect(review.locator('a[href$="/payments"]')).toContainText("الدفع عند الاستلام");
  await expect(review.locator('a[href$="/shipping"]')).toContainText("التوصيل");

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

test("draft Home opens first-product authoring without an existing category in AR and EN", async ({ page }) => {
  test.setTimeout(90_000);
  const storeId = await createOrderStore("draft", []);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-d@example.test", "ar");
  await page.goto(`/ar/app/stores/${storeId}`);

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

  // Persisted identity advances Home without a manual category step.
  const arBase = `/ar/app/stores/${storeId}`;
  const enBase = `/en/app/stores/${storeId}`;
  await page.goto(arBase);
  await expect(page.locator(".store-header")).toContainText("متجر ج");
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
      const next = page.locator(".home-card-next");
      await expect(next).toContainText(title);
      await expect(next).toContainText(action);
      await expect(next).toHaveAttribute("href", `${base}/products?new=1`);
      await expect(page.locator(".home-step-list").locator(`a[href="${base}/products?new=1"]`)).toHaveCount(0);
      await expect(page.locator(".home-quick-actions").getByRole("link", { name: action })).toHaveCount(0);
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
    await expect(page.locator(".home-card-next")).toHaveAttribute("href", `${enBase}/settings/telegram`);
    await expect(page.locator(".home-step-done", { hasText: "First published product" }))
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
      await expect(page.locator(".home-card-next")).toHaveAttribute("href", `${base}/settings/storefront`);
      const review = page.locator(".home-checkout-review");
      await expect(review).toHaveAttribute("open", "");
      const payments = review.locator('a[href$="/payments"]');
      await expect(payments).toContainText(ar ? "الاستلام من المتجر غير متاح" : "Pickup is blocked");
      await expect(review.locator('a[href$="/shipping"]')).toContainText(ar ? "الاستلام من المتجر" : "Store pickup");
      await expect(page.locator(".home-step-optional")).toContainText(ar ? "مفصول" : "Disconnected");
      await expect(page.locator(".home-step-optional")).toHaveAttribute("href",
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
  await expect(page.locator(".store-header")).toContainText("Store D");
  await expect(page.getByRole("heading", { name: "Needs your attention" })).toBeVisible();

  const ordersCard = page.getByRole("link", { name: /Review orders/ });
  const transfersCard = page.getByRole("link", { name: /Review transfers/ });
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
  await expect(page).toHaveURL(new RegExp(`/en/app/stores/${storeId}/orders/[0-9a-f-]+\\?view=attention$`));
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
      await expect(notice).toHaveCount(1);
      await expect(notice).toBeVisible();
      await expect(page.locator(".store-heading .badge-active")).toBeVisible();
      await expectNoHorizontalScroll(page, 360);
      await page.getByRole("link", { name: ar ? /راجع الطلبات/ : /Review orders/ }).click();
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
      await expect(notice).toHaveCount(0);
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
  await expect(page.locator(".store-header")).toContainText("Store B");
  await expect(page.locator(".home-card-next")).toContainText("Store bot not connected");
  await expect(page.locator(".home-card-action")).toHaveText("Connect your bot");
  await expect(page.locator(".home-quick-actions").getByRole("link", { name: "Add product" }))
    .toHaveAttribute("href", /\/products\?new=1$/);
  await expect(page.getByRole("link", { name: "Preview store", exact: true })).toBeVisible();
  // Identity and catalog are done; the bot step and preview are not.
  await expect(page.getByText("Done")).toHaveCount(2);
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
        await expect(page.locator(".home-card-next")).toHaveAttribute("href", `${base}/settings/telegram`);
        await expect(page.locator('[aria-current="step"] .home-step-bot-needs-attention')).toHaveText(state);
        await page.goto(`${base}/settings`);
        await expect(page.locator('main a[href$="#channel-title"]')).toContainText(state);
      }

      await db.update(channelConnections).set({ status: "linking" })
        .where(eq(channelConnections.id, connection.id));
      await page.goto(`/en/app/stores/${storeId}`);
      await expect(page.locator("[aria-current=step] .home-step-bot-linking"))
        .toHaveText("Waiting for link confirmation");
      await expect(page.locator(".home-card-next")).toContainText("Continue link confirmation");

      await db.update(channelConnections).set({ status: "active", providerVerifiedAt: new Date() })
        .where(eq(channelConnections.id, connection.id));
      const base = `/en/app/stores/${storeId}`;
      await page.goto(base);
      await expect(page.locator(".home-card-next")).toHaveAttribute("href", `${base}/preview`);
      await expect(page.locator(".home-step-done .home-step-bot-connected")).toHaveText("Connected");
      await expect(page.locator(".home-step-done", { has: page.locator(".home-step-bot-connected") }))
        .toContainText("Store bot connected");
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
  await expect(page.locator(".store-header")).toContainText("متجر هـ");
  await expect(page.locator(".home-checkout-review")).toHaveCount(0);
  // No attention section and no count badges (no zero panels).
  await expect(page.getByRole("heading", { name: "يحتاج تدخلك" })).toHaveCount(0);
  await expect(page.locator(".home-card-count")).toHaveCount(0);

  await expect(page.getByRole("heading", { name: "لا توجد مهام تحتاج تدخلك" })).toBeVisible();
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
  await expect(page.locator(".store-header")).toContainText("متجر و");
  await expect(page.getByRole("heading", { name: "لا توجد مهام تحتاج تدخلك" })).toBeVisible();
  await expect(page.getByText("لم يصل أي طلب بعد.", { exact: false })).toHaveCount(0);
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
    await expect(page.locator(".home-card-count")).toHaveCount(0);
    await expect(page.getByRole("link", { name: ar ? "عرض كل الطلبات" : "View all orders" })).toBeVisible();

    await page.goto(`/${locale}/app/stores/${suspendedStore}`);
    await expect(page.getByText(ar
      ? "المتجر موقوف. يمكنك مراجعة البيانات فقط."
      : "The store is suspended. You can review data only.",
    )).toBeVisible();
    await expect(page.locator(".home-card-count, .home-state, .home-card-next")).toHaveCount(0);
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

  const preview = page.locator(".top-actions > .button-secondary");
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
          const home = await page.locator(".home-main").boundingBox();
          expect(home?.width).toBeLessThanOrEqual(960);
        }

        const headerBoxes = await page.evaluate(() => {
          const selectors = [".store-header-brand", ".store-switcher summary", ".store-account-menu summary"];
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
      const switcher = page.locator(".store-switcher summary");
      await switcher.click();
      const switcherMenu = page.locator(".store-switcher-list");
      await expect(switcherMenu).toBeVisible();
      const switcherRect = await readRect(page, ".store-switcher-list");
      expectInsideViewport(switcherRect, 360, 800);
      geometry.push({ locale, colorScheme, viewport: { width: 360, height: 800 }, menu: "store-switcher", rect: switcherRect });
      const localizedName = locale === "ar" ? longNameAr : longName;
      const localizedStatus = locale === "ar" ? "إعداد" : "Setup";
      await expect(switcherMenu.locator("a[aria-current=page]")).toContainText(localizedName);
      await expect(switcherMenu.locator("a[aria-current=page] .badge")).toHaveText(localizedStatus);
      await expect(switcherMenu.locator("a[aria-current=page] .badge")).toBeVisible();
      expect(await switcherMenu.locator("a").count()).toBeGreaterThan(1);
      if (colorScheme === "light") {
        await page.screenshot({ path: info.outputPath(`r4-header-switcher-open-${locale}-360.png`) });
      }

      await page.keyboard.press("Escape");
      await expect(switcherMenu).toBeHidden();
      await expect(switcher).toBeFocused();
      await switcher.click();
      await page.mouse.click(2, 2);
      await expect(switcherMenu).toBeHidden();

      const account = page.locator(".store-account-menu summary");
      await account.click();
      const accountMenu = page.locator(".store-account-actions");
      await expect(accountMenu).toBeVisible();
      const accountRect = await readRect(page, ".store-account-actions");
      expectInsideViewport(accountRect, 360, 800);
      const accountTrigger = await readRect(page, ".store-account-menu summary");
      const edge = locale === "ar" ? "left" : "right";
      expect(Math.abs(accountRect[edge] - accountTrigger[edge])).toBeLessThan(2);
      geometry.push({ locale, colorScheme, viewport: { width: 360, height: 800 }, menu: "account", rect: accountRect });
      if (colorScheme === "light") {
        await page.screenshot({ path: info.outputPath(`r4-header-account-open-${locale}-360.png`) });
      }
      await page.keyboard.press("Escape");
      await expect(accountMenu).toBeHidden();
      await expect(account).toBeFocused();
      await account.click();
      await page.mouse.click(2, 2);
      await expect(accountMenu).toBeHidden();

      // Switch directly between the disclosures without dismissing either first.
      await switcher.click();
      await expect(switcherMenu).toBeVisible();
      await account.click();
      await expect(accountMenu).toBeVisible();
      await expect(switcherMenu).toBeHidden();
      await switcher.press("Enter");
      await expect(switcherMenu).toBeVisible();
      await expect(accountMenu).toBeHidden();
      await account.press("Enter");
      await expect(accountMenu).toBeVisible();
      await expect(switcherMenu).toBeHidden();
      await page.keyboard.press("Escape");
      await expect(accountMenu).toBeHidden();
      await expect(account).toBeFocused();

      if (colorScheme === "light") {
        await page.setViewportSize({ width: 1440, height: 900 });
        await switcher.click();
        await expect(switcherMenu).toBeVisible();
        const desktopSwitcherRect = await readRect(page, ".store-switcher-list");
        expectInsideViewport(desktopSwitcherRect, 1440, 900);
        geometry.push({ locale, colorScheme, viewport: { width: 1440, height: 900 }, menu: "store-switcher", rect: desktopSwitcherRect });
        await page.keyboard.press("Escape");
        await account.click();
        await expect(accountMenu).toBeVisible();
        const desktopAccountRect = await readRect(page, ".store-account-actions");
        expectInsideViewport(desktopAccountRect, 1440, 900);
        geometry.push({ locale, colorScheme, viewport: { width: 1440, height: 900 }, menu: "account", rect: desktopAccountRect });
        await page.mouse.click(2, 2);
        await expect(accountMenu).toBeHidden();
      }
    }
  }

  writeFileSync(info.outputPath("r4-header-geometry.json"), `${JSON.stringify(geometry, null, 2)}\n`);
});

test("captures home states at RTL/LTR and dark viewports", async ({ browser }, info) => {
  test.setTimeout(360_000);
  const draftStore = await createOrderStore("draft", []);
  const suspendedStore = await createOrderStore("suspended", [{ orderNumber: "CAPTURE-SUSPENDED" }]);
  const cases = [
    { email: "merchant-d@example.test", storeId: draftStore, slug: "home-draft-empty" },
    { email: "merchant-b@example.test", store: "Store B", slug: "home-draft-bot-next" },
    { email: "merchant-d@example.test", store: "Store D", slug: "home-active-attention" },
    { email: "merchant-e@example.test", store: "Store E", slug: "home-active-no-orders" },
    { email: "merchant-f@example.test", store: "Store F", slug: "home-active-handled-orders" },
    { email: "merchant-d@example.test", storeId: suspendedStore, slug: "home-suspended" },
  ];
  const viewports = [
    { width: 360, height: 640, name: "360x640" },
    { width: 390, height: 844, name: "390x844" },
    { width: 412, height: 915, name: "412x915" },
    { width: 1440, height: 900, name: "1440x900" },
  ];

  for (const item of cases) {
    for (const locale of ["ar", "en"] as const) {
      const context = await browser.newContext({ viewport: viewports[0], colorScheme: "light" });
      const page = await context.newPage();
      await login(page, item.email, locale);
      if (item.storeId) await page.goto(`/${locale}/app/stores/${item.storeId}`);
      else await openStore(page, item.store!, locale);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      const preview = page.locator(".home-quick-actions a[href$='/preview']");
      for (const viewport of viewports) {
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        // Store navigation can leave the pointer over Preview after reflow; capture its idle theme.
        await page.mouse.move(0, 0);
        await expectNoHorizontalScroll(page, viewport.width);
        await expect(page.locator("body")).toHaveCSS("background-color", "rgb(245, 247, 251)");
        await expect(preview).toHaveCSS("background-color", "rgb(255, 255, 255)");
        await expect(preview).toHaveCSS("color", "rgb(25, 43, 80)");
        await page.screenshot({
          path: info.outputPath(`${item.slug}-${locale}-${viewport.name}-light.png`),
        });
        await page.emulateMedia({ colorScheme: "dark" });
        await expect(page.locator("body")).toHaveCSS("background-color", "rgb(18, 26, 41)");
        await expect(preview).toHaveCSS("background-color", "rgb(29, 41, 59)");
        await expect(preview).toHaveCSS("color", "rgb(241, 244, 251)");
        await expectNoHorizontalScroll(page, viewport.width);
        await page.screenshot({
          path: info.outputPath(`${item.slug}-${locale}-${viewport.name}-dark.png`),
        });
        await page.emulateMedia({ colorScheme: "light" });
      }
      await context.close();
    }
  }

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
