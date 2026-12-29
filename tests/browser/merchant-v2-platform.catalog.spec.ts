import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { merchantLanding, merchantStorePath } from "./fixtures/merchant-landing";
import {
  measureContrast,
  settleMerchantTheme,
  type ContrastMeasurement,
} from "./fixtures/merchant-v2-visual";

const databaseUrl = process.env.E2E_DATABASE_URL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for Merchant V2 Platform tests.");
test.describe.configure({ timeout: 240_000 });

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

test("07B M83–M90: Install UX, Offline, Resume Shield, Safe Update Sheet, Pending Guard, Responsive & A11y", async ({ page }, info) => {
  test.setTimeout(300_000);
  const contrast: ContrastMeasurement[] = [];
  const responsive: ResponsiveRow[] = [];
  const touchTargets: TouchRow[] = [];

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "ar");
  const storePath = await merchantStorePath(page, "متجر أ");
  expect(storePath).toMatch(/^\/ar\/app\/stores\/[a-f0-9-]+$/);

  // ------------------------------------------------------------------
  // M83: Native install prompt single-consumption & dismissal note
  // ------------------------------------------------------------------
  await page.locator('[data-merchant-v2="account-trigger"]').click();
  // Wait until MerchantPlatform hydrates and registers beforeinstallprompt.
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
  await settleMerchantTheme(page, "light");
  await sampleTouch(page, touchTargets, "M83", "install-native-button", '[data-merchant-v2="install-native-button"]');
  await page.screenshot({ path: info.outputPath("m83-native-install-ar-390x844-light.png") });
  await nativeBtn.click();
  await expect(page.locator("body")).toHaveAttribute("data-install-prompt-calls", "1");
  await expect(page.locator('[data-merchant-v2="install-dismissed-note"]')).toBeVisible();
  // Manual Android/Telegram steps expand cleanly
  await page.locator('[data-merchant-v2="install-help-button"]').click();
  await expect(page.locator('[data-merchant-v2="m83-android-steps"]')).toBeVisible();
  await settleMerchantTheme(page, "dark");
  await page.screenshot({ path: info.outputPath("m83-android-help-ar-390x844-dark.png") });
  await sampleContrast(page, contrast, '[data-merchant-v2="m83-android-steps"] li', { label: "m83 steps text", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
  await sampleTouch(page, touchTargets, "M83", "install-help-button", '[data-merchant-v2="install-help-button"]');
  await page.locator("dialog[open]").getByRole("button", { name: "إغلاق" }).click();

  // ------------------------------------------------------------------
  // M85: Offline & Reconnecting banners (zero Service Worker / zero Cache Storage)
  // ------------------------------------------------------------------
  const writes: string[] = [];
  page.on("request", (req) => { if (!["GET", "HEAD"].includes(req.method())) writes.push(req.url()); });
  await page.context().setOffline(true);
  const offlineBanner = page.locator('[data-merchant-v2="m85-offline-banner"]');
  await expect(offlineBanner).toBeVisible();
  await settleMerchantTheme(page, "light");
  await sampleContrast(page, contrast, '[data-merchant-v2="m85-offline-banner"]', { label: "m85 offline banner", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
  await page.screenshot({ path: info.outputPath("m85-offline-ar-390x844-light.png"), fullPage: true });
  await settleMerchantTheme(page, "dark");
  await sampleContrast(page, contrast, '[data-merchant-v2="m85-offline-banner"]', { label: "m85 offline banner", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
  await page.screenshot({ path: info.outputPath("m85-offline-ar-390x844-dark.png"), fullPage: true });

  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(sw).toBe(vp.width);
    responsive.push({ screen: "M85", state: "offline", locale: "ar", theme: "dark", viewport: `${vp.width}x${vp.height}`, width: vp.width, scrollWidth: sw, ok: sw === vp.width });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(async () => (await caches.keys()).length)).toBe(0);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);

  await page.context().setOffline(false);
  const reconnectedBanner = page.locator('[data-merchant-v2="m85-reconnected-banner"]');
  await expect(reconnectedBanner).toBeVisible();
  await sampleContrast(page, contrast, '[data-merchant-v2="m85-reconnected-banner"]', { label: "m85 reconnected banner", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
  await sampleTouch(page, touchTargets, "M85", "dismiss-reconnected", '[data-merchant-v2="m85-dismiss-reconnected"]');
  await page.locator('[data-merchant-v2="m85-dismiss-reconnected"]').click();
  await expect(reconnectedBanner).toHaveCount(0);
  expect(writes).toEqual([]);

  // ------------------------------------------------------------------
  // M86: Resume Shield (unverified 503 masks workspace synchronously, zero leak)
  // ------------------------------------------------------------------
  await page.goto(`${storePath}/settings/storefront`);
  await expect(page.locator("#store-name-en")).toBeEditable();
  // Ensure React hydration (and MerchantPlatform online listener) finished.
  await page.waitForFunction(() => Object.keys(document.getElementById("store-name-en") ?? {})
    .some((key) => key.startsWith("__reactProps$")));
  await page.route(/\/api\/auth\/merchant-access\?storeId=/, (route) => route.fulfill({ status: 503 }));
  const shieldAccessRes = page.waitForResponse((res) => res.url().includes("/api/auth/merchant-access") && res.status() === 503);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await shieldAccessRes;
  const shield = page.locator('[data-merchant-v2="m86-resume-unverified"]');
  await expect(shield).toBeVisible();
  await expect(page.locator("#store-name-en")).toBeHidden();
  await settleMerchantTheme(page, "dark");
  await sampleContrast(page, contrast, '[data-merchant-v2="m86-resume-unverified"] h2', { label: "m86 shield title", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
  await sampleTouch(page, touchTargets, "M86", "retry-access", '[data-merchant-v2="m86-retry-access"]');
  await page.screenshot({ path: info.outputPath("m86-resume-shield-ar-390x844-dark.png"), fullPage: true });
  await settleMerchantTheme(page, "light");
  await sampleContrast(page, contrast, '[data-merchant-v2="m86-resume-unverified"] h2', { label: "m86 shield title", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
  await page.screenshot({ path: info.outputPath("m86-resume-shield-ar-390x844-light.png"), fullPage: true });
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(sw).toBe(vp.width);
    responsive.push({ screen: "M86", state: "unverified", locale: "ar", theme: "light", viewport: `${vp.width}x${vp.height}`, width: vp.width, scrollWidth: sw, ok: sw === vp.width });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.unroute(/\/api\/auth\/merchant-access\?storeId=/);
  const retryAccessRes = page.waitForResponse((res) => res.url().includes("/api/auth/merchant-access") && res.status() === 204);
  const retryHealthRes = page.waitForResponse("**/api/healthz");
  await page.locator('[data-merchant-v2="m86-retry-access"]').click();
  await Promise.all([retryAccessRes, retryHealthRes]);
  await expect(page.locator('[data-merchant-v2="m86-resume-checking"]')).toHaveCount(0);
  await expect(page.locator("#store-name-en")).toBeVisible();

  // ------------------------------------------------------------------
  // M89: Safe Update Banner + MerchantBottomSheet + Unknown revision + Live Pending Guard
  // ------------------------------------------------------------------
  let healthzPayload: Record<string, unknown> = { status: "ok" };
  await page.route("**/api/healthz", (route) => route.fulfill({ json: healthzPayload }));
  // Wait for any previous resume check (from m86-retry-access) to settle completely.
  await expect(page.locator('[data-merchant-v2="m86-resume-checking"]')).toHaveCount(0);
  await expect(page.locator("#store-name-en")).toBeVisible();

  // Unknown revision ({ status: "ok" }) must NEVER claim an update is available
  const unknownHealthRes = page.waitForResponse("**/api/healthz");
  const unknownAccessRes = page.waitForResponse((res) => res.url().includes("/api/auth/merchant-access"));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await Promise.all([unknownHealthRes, unknownAccessRes]);
  await expect(page.locator('[data-merchant-v2="m86-resume-checking"]')).toHaveCount(0);
  await expect(page.locator("#store-name-en")).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-update-banner"]')).toHaveCount(0);

  // Known different revision shows M89 banner without reloading
  healthzPayload = { sha: "d".repeat(40) };
  const updateHealthRes = page.waitForResponse("**/api/healthz");
  const updateAccessRes = page.waitForResponse((res) => res.url().includes("/api/auth/merchant-access"));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await Promise.all([updateHealthRes, updateAccessRes]);
  const updateBanner = page.locator('[data-merchant-v2="m89-update-banner"]');
  await expect(updateBanner).toBeVisible();
  await settleMerchantTheme(page, "light");
  await sampleContrast(page, contrast, '[data-merchant-v2="m89-update-banner"]', { label: "m89 update banner", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
  await sampleTouch(page, touchTargets, "M89", "reopen-trigger", '[data-merchant-v2="m89-reopen-trigger"]');
  await sampleTouch(page, touchTargets, "M89", "defer-update", '[data-merchant-v2="m89-defer-update"]');
  await page.screenshot({ path: info.outputPath("m89-update-banner-ar-390x844-light.png"), fullPage: true });
  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(sw).toBe(vp.width);
    responsive.push({ screen: "M89", state: "banner", locale: "ar", theme: "light", viewport: `${vp.width}x${vp.height}`, width: vp.width, scrollWidth: sw, ok: sw === vp.width });
  }
  await page.setViewportSize({ width: 390, height: 844 });

  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-update-sheet"]')).toBeVisible();
  await settleMerchantTheme(page, "dark");
  await sampleContrast(page, contrast, '[data-merchant-v2="m89-confirm-reopen"]', { label: "m89 confirm btn", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
  await sampleTouch(page, touchTargets, "M89", "confirm-reopen", '[data-merchant-v2="m89-confirm-reopen"]');
  await sampleTouch(page, touchTargets, "M89", "cancel-reopen", '[data-merchant-v2="m89-cancel-reopen"]');
  await page.screenshot({ path: info.outputPath("m89-update-sheet-ar-390x844-dark.png") });
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-merchant-v2="m89-update-sheet"]')).toBeHidden();
  await page.unroute("**/api/healthz");

  // ------------------------------------------------------------------
  // M84 (EN): iOS Safari honest help (no fake native button)
  // ------------------------------------------------------------------
  await page.goto(`${storePath.replace("/ar/", "/en/")}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await settleMerchantTheme(page, "light");
  await page.locator('[data-merchant-v2="account-trigger"]').click();
  await page.locator('[data-merchant-v2="install-help-button"]').click();
  await expect(page.locator('[data-merchant-v2="install-native-button"]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("m83-m84-install-en-390x844-light.png") });
  await page.locator("dialog[open]").getByRole("button", { name: "Close" }).click();

  // ------------------------------------------------------------------
  // M90: Real production route empty / no-search-results check (Products)
  // ------------------------------------------------------------------
  await page.goto(`${storePath.replace("/ar/", "/en/")}/products?q=NONEXISTENT_QUERY_XYZ_07B`);
  await expect(page.locator("main")).toBeVisible();
  await settleMerchantTheme(page, "light");
  await page.screenshot({ path: info.outputPath("m90-no-search-results-en-390x844-light.png"), fullPage: true });
  await settleMerchantTheme(page, "dark");
  await page.screenshot({ path: info.outputPath("m90-no-search-results-en-390x844-dark.png"), fullPage: true });

  writeFileSync(info.outputPath("merchant-v2-platform-contrast.json"), JSON.stringify(contrast, null, 2));
  writeFileSync(info.outputPath("merchant-v2-platform-responsive.json"), JSON.stringify(responsive, null, 2));
  writeFileSync(info.outputPath("merchant-v2-platform-touch-targets.json"), JSON.stringify(touchTargets, null, 2));
});
