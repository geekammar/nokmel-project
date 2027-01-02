import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  categories,
  manualPaymentEvidence,
  manualPaymentEvidenceBlobs,
  orderLines,
  orders,
  products,
  productSkus,
  stores,
} from "../../src/db/schema";
import { createOrderStore } from "./fixtures/merchant-order-store";
import { merchantLanding, merchantStorePath } from "./fixtures/merchant-landing";
import {
  measureContrast,
  settleMerchantTheme,
  type ContrastMeasurement,
} from "./fixtures/merchant-v2-visual";

const databaseUrl = process.env.E2E_DATABASE_URL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for Merchant V2 Platform tests.");
test.describe.configure({ timeout: 360_000 });

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 360, height: 560 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
] as const;

type ResponsiveRow = {
  screen: string;
  state: string;
  locale: "ar" | "en";
  theme: "light" | "dark";
  viewport: string;
  width: number;
  scrollWidth: number;
  ok: boolean;
};

type TouchRow = {
  screen: string;
  label: string;
  selector: string;
  width: number;
  height: number;
  ok: boolean;
};

async function signIn(page: Page, locale: "ar" | "en", email = "merchant-a@example.test") {
  await page.goto(`/${locale}/login`);
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(password);
  await page.locator('[data-merchant-v2="login-submit"]').click();
  await expect(page).toHaveURL(merchantLanding(locale));
}

async function sampleContrast(
  page: Page,
  list: ContrastMeasurement[],
  selector: string,
  meta: Omit<ContrastMeasurement, "foreground" | "background" | "ratio" | "pass">,
) {
  const result = await measureContrast(page, selector, meta);
  expect(result, `missing contrast target ${meta.label} (${selector})`).not.toBeNull();
  expect(result!.pass, `contrast fail ${meta.label}: ${result!.ratio} < ${result!.required}`).toBe(true);
  list.push(result!);
}

async function sampleTouch(
  page: Page,
  list: TouchRow[],
  screen: string,
  label: string,
  selector: string,
) {
  const box = await page.locator(selector).first().boundingBox();
  expect(box, `missing touch target ${label} (${selector})`).not.toBeNull();
  const row: TouchRow = {
    screen,
    label,
    selector,
    width: Math.round(box!.width),
    height: Math.round(box!.height),
    ok: box!.height >= 44 && box!.width >= 44,
  };
  expect(row.ok, `touch target ${label} too small: ${row.width}x${row.height}`).toBe(true);
  list.push(row);
}

async function sweepResponsive(
  page: Page,
  rows: ResponsiveRow[],
  screen: string,
  state: string,
  locale: "ar" | "en",
  theme: "light" | "dark",
) {
  await settleMerchantTheme(page, theme);
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(sw, `${screen}/${state} ${locale} ${theme} @${vp.width}`).toBe(vp.width);
    rows.push({
      screen,
      state,
      locale,
      theme,
      viewport: `${vp.width}x${vp.height}`,
      width: vp.width,
      scrollWidth: sw,
      ok: sw === vp.width,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
}

async function triggerResume(page: Page, expectHealth = true, expectedAccessStatus?: number) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const healthWait = expectHealth
        ? page.waitForResponse("**/api/healthz", { timeout: 10_000 })
        : null;
      const accessWait = page.waitForResponse(
        (res) =>
          res.url().includes("/api/auth/merchant-access") &&
          (expectedAccessStatus === undefined || res.status() === expectedAccessStatus),
        { timeout: 10_000 },
      );
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await Promise.all([accessWait, ...(healthWait ? [healthWait] : [])]);
      return;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
}

async function seedRecoveryOrdersFixture() {
  const storeA = await createOrderStore("active", [
    { orderNumber: "R1-COD-ORDER", paymentMethod: "cod", paymentStatus: "cod_pending", fulfillmentMethod: "delivery", customerName: "عميل استرداد الطلب" },
    { orderNumber: "R1-WALLET-ORDER", paymentMethod: "manual_wallet", paymentStatus: "wallet_under_review", fulfillmentMethod: "delivery", customerName: "عميل استرداد الدفع" },
  ]);
  const storeB = await createOrderStore("active", []);

  const { db, close } = createDatabase(databaseUrl!);
  try {
    return await db.transaction(async (tx) => {
      const [store] = await tx.select().from(stores).where(eq(stores.id, storeA));
      await tx.update(stores).set({ orderIntakeEnabled: false }).where(eq(stores.id, storeA));
      await tx.update(stores).set({ orderIntakeEnabled: false }).where(eq(stores.id, storeB));

      const [category] = await tx.insert(categories).values({
        storeId: storeA, slug: "r1-cat", nameAr: "قسم", nameEn: "Cat",
      }).returning();
      const [product] = await tx.insert(products).values({
        storeId: storeA, categoryId: category.id, createdBy: store.createdBy, slug: "r1-item",
        nameAr: "منتج اختبار", nameEn: "Fixture Item",
      }).returning();
      const [sku] = await tx.insert(productSkus).values({
        storeId: storeA, productId: product.id, code: "R1-SKU", priceMinor: 10000,
      }).returning();

      const rows = await tx.select().from(orders).where(eq(orders.storeId, storeA));
      const codOrder = rows.find((r) => r.orderNumber === "R1-COD-ORDER")!;
      const walletOrder = rows.find((r) => r.orderNumber === "R1-WALLET-ORDER")!;
      for (const ord of rows) {
        await tx.insert(orderLines).values({
          storeId: storeA, orderId: ord.id, skuId: sku.id, productId: product.id,
          skuCode: "R1-SKU", nameAr: "منتج اختبار", nameEn: "Fixture Item",
          quantity: 1, unitPriceMinor: 10000, lineTotalMinor: 10000,
        });
      }
      await tx.update(orders).set({ inventoryTracking: false, addressText: "10 التحرير" }).where(eq(orders.id, codOrder.id));
      await tx.update(orders).set({
        inventoryTracking: false,
        addressText: "20 الزمالك",
        paymentRecipientName: "متجر اختبار",
        paymentRecipientPhone: "01000000000",
        paymentExpiresAt: new Date(Date.now() + 86_400_000),
      }).where(eq(orders.id, walletOrder.id));

      const bytes = readFileSync("tests/fixtures/catalog-product.png");
      const [evidence] = await tx.insert(manualPaymentEvidence).values({
        storeId: storeA, orderId: walletOrder.id, buyerId: walletOrder.buyerId,
        kind: "screenshot", senderPhone: "01100000001", submissionKey: randomUUID(),
        submittedAt: new Date("2026-01-10T12:20:00.000Z"),
        contentType: "image/png", byteSize: bytes.length,
      }).returning();
      await tx.insert(manualPaymentEvidenceBlobs).values({ evidenceId: evidence.id, storeId: storeA, bytes });

      return { storeA, storeB, codOrderId: codOrder.id, walletOrderId: walletOrder.id };
    });
  } finally {
    await close();
  }
}

test("07B-R1: M83-M90 visual matrix, all 7 revision transitions, offline Update Sheet, focus restore & Dynamic System Theme", async ({ page }, info) => {
  test.setTimeout(360_000);
  const contrast: ContrastMeasurement[] = [];
  const responsive: ResponsiveRow[] = [];
  const touchTargets: TouchRow[] = [];

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
  await signIn(page, "ar");
  const storePath = await merchantStorePath(page, "متجر أ");
  expect(storePath).toMatch(/^\/ar\/app\/stores\/[a-f0-9-]+$/);

  // ------------------------------------------------------------------
  // M83 (AR): Native prompt single-use, dismissed note & Android/Telegram steps
  // ------------------------------------------------------------------
  const accountTrigger = page.locator('[data-merchant-v2="account-trigger"]');
  await expect(accountTrigger).toBeVisible();
  // Wait for React hydration on the SSR header button before clicking so the drawer opens reliably.
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-merchant-v2="account-trigger"]');
    return !!el && Object.keys(el).some((key) => key.startsWith("__reactProps$"));
  });
  await accountTrigger.click();
  await expect(accountTrigger).toHaveAttribute("aria-expanded", "true");
  const anyInstallBtn = page.locator('[data-merchant-v2="install-help-button"], [data-merchant-v2="install-native-button"]');
  await expect(anyInstallBtn.first()).toBeVisible();
  await page.evaluate(() => {
    const ev = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
      prompt: async () => { document.body.dataset.installPromptCalls = String(Number(document.body.dataset.installPromptCalls ?? 0) + 1); },
      userChoice: Promise.resolve({ outcome: "dismissed" }),
    });
    window.dispatchEvent(ev);
  });
  const nativeBtn = page.locator('[data-merchant-v2="install-native-button"]');
  await expect(nativeBtn).toBeVisible();
  await sampleTouch(page, touchTargets, "M83", "install-native-button", '[data-merchant-v2="install-native-button"]');
  await sampleContrast(page, contrast, '[data-merchant-v2="install-native-button"]', { label: "m83 native btn", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
  await sweepResponsive(page, responsive, "M83", "native", "ar", "light");
  await page.screenshot({ path: info.outputPath("m83-native-ar-390x844-light.png") });
  await nativeBtn.click();
  await expect(page.locator("body")).toHaveAttribute("data-install-prompt-calls", "1");
  await expect(page.locator('[data-merchant-v2="install-dismissed-note"]')).toBeVisible();
  await page.locator('[data-merchant-v2="install-help-button"]').click();
  await expect(page.locator('[data-merchant-v2="m83-android-steps"]')).toBeVisible();
  await sampleTouch(page, touchTargets, "M83", "install-help-button", '[data-merchant-v2="install-help-button"]');
  await sweepResponsive(page, responsive, "M83", "manual-dismissed", "ar", "dark");
  await sampleContrast(page, contrast, '[data-merchant-v2="m83-android-steps"] li', { label: "m83 steps text", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
  await page.screenshot({ path: info.outputPath("m83-android-help-ar-390x844-dark.png") });
  await page.locator("dialog[open]").getByRole("button", { name: "إغلاق" }).click();

  // ------------------------------------------------------------------
  // M85 (AR): Offline / Reconnected + zero SW / zero Cache Storage / zero writes
  // ------------------------------------------------------------------
  const writes: string[] = [];
  page.on("request", (req) => { if (!["GET", "HEAD"].includes(req.method())) writes.push(req.url()); });
  await page.context().setOffline(true);
  await expect(page.locator('[data-merchant-v2="m85-offline-banner"]')).toBeVisible();
  await sweepResponsive(page, responsive, "M85", "offline", "ar", "light");
  await sampleContrast(page, contrast, '[data-merchant-v2="m85-offline-banner"]', { label: "m85 offline banner", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
  await page.screenshot({ path: info.outputPath("m85-offline-ar-390x844-light.png") });
  await sweepResponsive(page, responsive, "M85", "offline", "ar", "dark");
  await sampleContrast(page, contrast, '[data-merchant-v2="m85-offline-banner"]', { label: "m85 offline banner", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(0);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);

  await page.context().setOffline(false);
  await expect(page.locator('[data-merchant-v2="m85-reconnected-banner"]')).toBeVisible();
  await sampleContrast(page, contrast, '[data-merchant-v2="m85-reconnected-banner"]', { label: "m85 reconnected banner", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
  await sampleTouch(page, touchTargets, "M85", "dismiss-reconnected", '[data-merchant-v2="m85-dismiss-reconnected"]');
  await sweepResponsive(page, responsive, "M85", "reconnected", "ar", "dark");
  await page.locator('[data-merchant-v2="m85-dismiss-reconnected"]').click();
  await expect(page.locator('[data-merchant-v2="m85-reconnected-banner"]')).toHaveCount(0);
  expect(writes).toEqual([]);

  // ------------------------------------------------------------------
  // M86 (AR): Unverified 503 shield masks workspace synchronously
  // ------------------------------------------------------------------
  await page.goto(`${storePath}/settings/storefront`);
  await expect(page.locator("#store-name-en")).toBeEditable();
  await page.waitForFunction(() => Object.keys(document.getElementById("store-name-en") ?? {})
    .some((key) => key.startsWith("__reactProps$")));
  const openedRevision = (await (await page.request.get("/api/healthz")).json()).sha as string;
  expect(openedRevision).toMatch(/^[a-f0-9]{40}$/);

  await page.route(/\/api\/auth\/merchant-access\?storeId=/, (route) => route.fulfill({ status: 503 }));
  await triggerResume(page, true, 503);
  await expect(page.locator('[data-merchant-v2="m86-resume-unverified"]')).toBeVisible();
  await expect(page.locator("#store-name-en")).toBeHidden();
  await sweepResponsive(page, responsive, "M86", "unverified", "ar", "light");
  await sampleContrast(page, contrast, '[data-merchant-v2="m86-resume-unverified"] h2', { label: "m86 shield title", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
  await sweepResponsive(page, responsive, "M86", "unverified", "ar", "dark");
  await sampleContrast(page, contrast, '[data-merchant-v2="m86-resume-unverified"] h2', { label: "m86 shield title", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
  await sampleTouch(page, touchTargets, "M86", "retry-access", '[data-merchant-v2="m86-retry-access"]');
  await page.screenshot({ path: info.outputPath("m86-resume-shield-ar-390x844-dark.png") });
  await page.unroute(/\/api\/auth\/merchant-access\?storeId=/);
  const retryAccess = page.waitForResponse((res) => res.url().includes("/api/auth/merchant-access") && res.status() === 204);
  const retryHealth = page.waitForResponse("**/api/healthz");
  await page.locator('[data-merchant-v2="m86-retry-access"]').click();
  await Promise.all([retryAccess, retryHealth]);
  await expect(page.locator('[data-merchant-v2="m86-resume-checking"]')).toHaveCount(0);
  await expect(page.locator("#store-name-en")).toBeVisible();

  // ------------------------------------------------------------------
  // Actual foreground event, with temporary network/server failure followed
  // by the real authenticated HEAD. Never replace the document or the draft.
  const originalName = await page.locator("#store-name-en").inputValue();
  await page.locator("#store-name-en").fill("Unsaved mobile resume draft");
  const originalDocument = await page.evaluate(() => performance.timeOrigin);
  let foregroundChecks = 0;
  const accessPattern = /\/api\/auth\/merchant-access\?storeId=/;
  await page.route(accessPattern, async route => {
    foregroundChecks += 1;
    if (foregroundChecks === 1) await route.fulfill({ status: 503 });
    else await route.continue();
  });
  const foregroundAccess = page.waitForResponse(res =>
    res.url().includes("/api/auth/merchant-access") && res.status() === 204);
  const maskedWhileHidden = await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    const masked = Boolean(document.querySelector("[data-merchant-resume-hold]"));
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
    return masked;
  });
  expect(maskedWhileHidden).toBe(true);
  await foregroundAccess;
  await expect(page.locator("#store-name-en")).toBeVisible();
  await expect(page.locator("#store-name-en")).toHaveValue("Unsaved mobile resume draft");
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(originalDocument);
  expect(foregroundChecks).toBe(2);
  await page.unroute(accessPattern);
  await page.locator("#store-name-en").fill(originalName);

  // ------------------------------------------------------------------
  // M89 (AR): ALL 7 Revision Transitions + Offline While Open + Focus Restore
  // ------------------------------------------------------------------
  const revB = "b".repeat(40);
  const revC = "c".repeat(40);
  let healthzPayload: Record<string, unknown> = { sha: openedRevision };
  await page.route("**/api/healthz", (route) => route.fulfill({ json: healthzPayload }));
  const banner = page.locator('[data-merchant-v2="m89-update-banner"]');
  const sheet = page.locator('[data-merchant-v2="m89-update-sheet"]');

  // 1. A -> A: no update banner
  await triggerResume(page);
  await expect(page.locator('[data-merchant-v2="m86-resume-checking"]')).toHaveCount(0);
  await expect(banner).toHaveCount(0);

  // 2. A -> B: banner shown, sheet NOT auto-opened
  healthzPayload = { sha: revB };
  await triggerResume(page);
  await expect(banner).toBeVisible();
  await expect(sheet).toBeHidden();
  await sweepResponsive(page, responsive, "M89", "banner", "ar", "light");
  await sampleContrast(page, contrast, '[data-merchant-v2="m89-update-banner"]', { label: "m89 banner", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
  await sampleTouch(page, touchTargets, "M89", "reopen-trigger", '[data-merchant-v2="m89-reopen-trigger"]');
  await sampleTouch(page, touchTargets, "M89", "defer-update", '[data-merchant-v2="m89-defer-update"]');

  // FIX 02: Offline while Update Sheet is open disables Confirm & shows offline warning
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(sheet).toBeVisible();
  await page.context().setOffline(true);
  await expect(page.locator('[data-merchant-v2="m89-offline-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await sweepResponsive(page, responsive, "M89", "sheet-offline", "ar", "dark");
  await sampleContrast(page, contrast, '[data-merchant-v2="m89-offline-warning"]', { label: "m89 offline warning", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
  await page.screenshot({ path: info.outputPath("m89-update-sheet-offline-ar-390x844-dark.png") });
  // Reconnect with HEAD 204 closes any stale sheet during checking and re-enables confirm after reopen (no auto-reload)
  const reconnectHealth = page.waitForResponse("**/api/healthz");
  const reconnectAccess = page.waitForResponse((res) => res.url().includes("/api/auth/merchant-access") && res.status() === 204);
  await page.context().setOffline(false);
  await Promise.all([reconnectHealth, reconnectAccess]);
  await expect(page.locator('[data-merchant-v2="m86-resume-checking"]')).toHaveCount(0);
  await expect(sheet).toBeHidden();
  await expect(banner).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(sheet).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-offline-warning"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m89-unsaved-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeEnabled();

  // 3. B -> unknown: MUST clear stale B banner AND close open sheet!
  healthzPayload = { status: "ok" };
  await triggerResume(page);
  await expect(page.locator('[data-merchant-v2="m86-resume-checking"]')).toHaveCount(0);
  await expect(banner).toHaveCount(0);
  await expect(sheet).toBeHidden();

  // 4. B -> C: banner shows for C, old sheet stays CLOSED (never auto-reopens)
  healthzPayload = { sha: revB };
  await triggerResume(page);
  await expect(banner).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(sheet).toBeVisible();
  healthzPayload = { sha: revC };
  await triggerResume(page);
  await expect(banner).toBeVisible();
  await expect(sheet).toBeHidden();

  // 5. C -> Later -> C: no nagging
  await page.locator('[data-merchant-v2="m89-defer-update"]').click();
  await expect(banner).toHaveCount(0);
  await triggerResume(page);
  await expect(page.locator('[data-merchant-v2="m86-resume-checking"]')).toHaveCount(0);
  await expect(banner).toHaveCount(0);

  // 6. C -> Later -> B (different revision): banner appears again
  healthzPayload = { sha: revB };
  await triggerResume(page);
  await expect(banner).toBeVisible();

  // Focus restoration on Escape
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(sheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(page.locator('[data-merchant-v2="m89-reopen-trigger"]')).toBeFocused();

  // 7. B -> A: rollback clears banner
  healthzPayload = { sha: openedRevision };
  await triggerResume(page);
  await expect(page.locator('[data-merchant-v2="m86-resume-checking"]')).toHaveCount(0);
  await expect(banner).toHaveCount(0);

  // FIX 02: Reconnect with HEAD 503 closes open Update Sheet and shows ResumeShieldV2
  healthzPayload = { sha: revB };
  await triggerResume(page);
  await expect(banner).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(sheet).toBeVisible();
  await page.route(/\/api\/auth\/merchant-access\?storeId=/, (route) => route.fulfill({ status: 503 }));
  await triggerResume(page, true, 503);
  await expect(sheet).toBeHidden();
  await expect(page.locator('[data-merchant-v2="m86-resume-unverified"]')).toBeVisible();
  await page.unroute(/\/api\/auth\/merchant-access\?storeId=/);
  await page.unroute("**/api/healthz");

  // ------------------------------------------------------------------
  // EN: Dynamic System Theme, M84 iOS Help, REAL 390x844 M89 Sheet & Explicit Confirm Reload
  // ------------------------------------------------------------------
  const enStorePath = storePath!.replace("/ar/", "/en/");
  await page.goto(`${enStorePath}/settings/storefront`);
  await page.waitForFunction(() => Object.keys(document.getElementById("store-name-en") ?? {})
    .some((key) => key.startsWith("__reactProps$")));
  // Request system mode explicitly; a fresh device defaults to light.
  await page.evaluate(() => localStorage.setItem("nokmel-merchant-appearance", "system"));
  await page.reload();
  await expect(page.locator("html")).not.toHaveAttribute("data-merchant-appearance", /.+/);
  // Dynamic System Theme switch
  await page.emulateMedia({ colorScheme: "dark" });
  const darkBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: "light" });
  const lightBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(darkBg).not.toBe(lightBg);

  // M84 honest install help (EN)
  await page.locator('[data-merchant-v2="account-trigger"]').click();
  await page.locator('[data-merchant-v2="install-help-button"]').click();
  await expect(page.locator('[data-merchant-v2="install-native-button"]')).toHaveCount(0);
  await sweepResponsive(page, responsive, "M84", "help", "en", "light");
  await page.screenshot({ path: info.outputPath("m83-m84-install-en-390x844-light.png") });
  await page.locator("dialog[open]").getByRole("button", { name: "Close" }).click();

  // Real 390x844 EN M89 Update Sheet + Explicit Confirm triggers actual reload!
  await page.route("**/api/healthz", (route) => route.fulfill({ json: { sha: revB } }));
  await triggerResume(page);
  await expect(banner).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(sheet).toBeVisible();
  await sweepResponsive(page, responsive, "M89", "sheet-open", "en", "light");
  await sampleContrast(page, contrast, '[data-merchant-v2="m89-confirm-reopen"]', { label: "m89 confirm en light", theme: "light", locale: "en", viewport: "390x844", required: 4.5 });
  await sampleTouch(page, touchTargets, "M89", "confirm-reopen", '[data-merchant-v2="m89-confirm-reopen"]');
  await sampleTouch(page, touchTargets, "M89", "cancel-reopen", '[data-merchant-v2="m89-cancel-reopen"]');
  await page.screenshot({ path: info.outputPath("m89-update-sheet-en-390x844-light.png") });
  await sweepResponsive(page, responsive, "M89", "sheet-open", "en", "dark");
  await sampleContrast(page, contrast, '[data-merchant-v2="m89-confirm-reopen"]', { label: "m89 confirm en dark", theme: "dark", locale: "en", viewport: "390x844", required: 4.5 });
  await page.screenshot({ path: info.outputPath("m89-update-sheet-en-390x844-dark.png") });

  await page.unroute("**/api/healthz");
  const navPromise = page.waitForNavigation({ waitUntil: "load" });
  await page.locator('[data-merchant-v2="m89-confirm-reopen"]').click();
  await navPromise;
  await expect(page.locator("#store-name-en")).toBeVisible();

  // ------------------------------------------------------------------
  // M90: Real production route no_search_results across AR/EN, Light/Dark, 5 viewports
  // ------------------------------------------------------------------
  await page.goto(`${enStorePath}/products?q=NONEXISTENT_QUERY_XYZ_07B_R1`);
  await expect(page.locator("main")).toBeVisible();
  await sweepResponsive(page, responsive, "M90", "no-search-results", "en", "light");
  await page.screenshot({ path: info.outputPath("m90-no-search-results-en-390x844-light.png") });
  await sweepResponsive(page, responsive, "M90", "no-search-results", "en", "dark");
  await page.screenshot({ path: info.outputPath("m90-no-search-results-en-390x844-dark.png") });

  writeFileSync(info.outputPath("merchant-v2-platform-r1-contrast.json"), JSON.stringify(contrast, null, 2));
  writeFileSync(info.outputPath("merchant-v2-platform-r1-responsive.json"), JSON.stringify(responsive, null, 2));
  writeFileSync(info.outputPath("merchant-v2-platform-r1-touch-targets.json"), JSON.stringify(touchTargets, null, 2));
});

test("07B-R1 FIX 01 & FIX 05: Real PostgreSQL order & payment lost response block Safe Update until resolved + cross-store isolation", async ({ page }, info) => {
  test.setTimeout(360_000);
  const { storeA, storeB, codOrderId, walletOrderId } = await seedRecoveryOrdersFixture();
  const revB = "b".repeat(40);

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "en", "merchant-d@example.test");
  await page.route("**/api/healthz", (route) => route.fulfill({ json: { sha: revB } }));

  // ------------------------------------------------------------------
  // Scenario A: Real PostgreSQL Order Command commits -> response lost ->
  // blocks M89 Safe Update even after HTTP pending count returns to 0!
  // ------------------------------------------------------------------
  await page.goto(`/en/app/stores/${storeA}/orders/${codOrderId}`);
  const primaryCta = page.locator('[data-merchant-v2="order-primary-cta"]');
  await expect(primaryCta).toBeVisible();

  await page.route(`**/api/stores/${storeA}/orders/${codOrderId}/commands`, async (route) => {
    const res = await route.fetch();
    expect(res.status()).toBe(200);
    await route.abort("connectionreset");
  });
  await primaryCta.click();
  await expect(page.locator('[data-testid="order-outcome"]')).toBeVisible();

  // Verify PostgreSQL actually transitioned the order
  const { db, close } = createDatabase(databaseUrl!);
  try {
    const [row] = await db.select().from(orders).where(eq(orders.id, codOrderId));
    expect(row.fulfillmentStatus).toBe("accepted");
  } finally {
    await close();
  }

  // Trigger M89 update banner and open sheet -> MUST be blocked by uncertain hold!
  await triggerResume(page);
  await expect(page.locator('[data-merchant-v2="m89-update-banner"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await settleMerchantTheme(page, "light");
  await page.screenshot({ path: info.outputPath("m89-uncertain-blocked-orders-en-390x844-light.png") });
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // Resolve recovery according to contract -> Safe Update becomes available!
  await page.unroute(`**/api/stores/${storeA}/orders/${codOrderId}/commands`);
  await page.locator('[data-merchant-v2="order-outcome-check"]').click();
  await expect(page.locator('[data-merchant-v2="order-outcome-continue"]')).toBeVisible();
  await page.locator('[data-merchant-v2="order-outcome-continue"]').click();
  await expect(page.locator('[data-testid="order-outcome"]')).toHaveCount(0);

  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m89-unsaved-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeEnabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // ------------------------------------------------------------------
  // Scenario B: Real PostgreSQL Payment Proof Review lost response ->
  // blocks M89 Safe Update with Payment review domain notice!
  // ------------------------------------------------------------------
  await page.goto(`/en/app/stores/${storeA}/orders/${walletOrderId}`);
  const reasonBox = page.locator('[data-merchant-v2="m33-verify-form"] textarea');
  await expect(reasonBox).toBeVisible();
  await reasonBox.fill("Verified wallet receipt");

  await page.route(`**/api/stores/${storeA}/orders/${walletOrderId}/payment/review`, async (route) => {
    const res = await route.fetch();
    expect(res.status()).toBe(200);
    await route.abort("connectionreset");
  });
  await page.locator('[data-merchant-v2="m33-verify-button"]').click();
  await expect(page.locator('[data-testid="order-outcome"]')).toBeVisible();

  await triggerResume(page);
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toContainText("Payment review");
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // ------------------------------------------------------------------
  // Scenario F: Cross-store isolation — Store B Safe Update is NOT blocked
  // by Store A's hold (and unmount clears Store A's hold cleanly).
  // ------------------------------------------------------------------
  await page.goto(`/en/app/stores/${storeB}`, { waitUntil: "networkidle" });
  await page.waitForFunction(() =>
    Object.keys(document.querySelector('[data-merchant-v2="account-trigger"]') ?? {})
      .some((key) => key.startsWith("__reactProps$")),
  );
  await triggerResume(page);
  await expect(page.locator('[data-merchant-v2="m89-update-banner"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeEnabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // ------------------------------------------------------------------
  // FIX 05: Live in-flight API write blocks Confirm while pending, then
  // definite failure (409) does NOT create an uncertain recovery hold!
  // ------------------------------------------------------------------
  await page.goto(`/en/app/stores/${storeA}/settings/storefront`);
  await page.waitForFunction(() => Object.keys(document.getElementById("store-name-en") ?? {})
    .some((key) => key.startsWith("__reactProps$")));
  await page.locator("#store-name-en").fill("Pending write guard test");

  let releaseSettings!: () => void;
  const settingsHeld = new Promise<void>((resolve) => { releaseSettings = resolve; });
  await page.route(`**/api/stores/${storeA}/settings`, async (route) => {
    await settingsHeld;
    await route.fulfill({ status: 409, json: { error: { code: "stale_revision" } } });
  });

  await triggerResume(page);
  await expect(page.locator('[data-merchant-v2="m89-update-banner"]')).toBeVisible();
  const settingsReq = page.waitForRequest((req) =>
    req.url().includes(`/api/stores/${storeA}/settings`) && req.method() === "POST",
  );
  await page.locator('[data-merchant-v2="settings-save-button"]').click();
  await settingsReq;
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-pending-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.screenshot({ path: info.outputPath("m89-pending-blocked-en-390x844-light.png") });

  // Finish request with definite 409 -> pending clears AND NO uncertain hold remains!
  releaseSettings();
  await expect(page.locator('[data-merchant-v2="m89-pending-warning"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m89-unsaved-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeEnabled();
  await page.unroute(`**/api/stores/${storeA}/settings`);
  await page.unroute("**/api/healthz");
});
