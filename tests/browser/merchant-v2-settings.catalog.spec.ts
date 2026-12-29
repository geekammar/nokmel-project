import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import { channelConnections, memberships, stores, users } from "../../src/db/schema";
import { PREAUTH_COOKIE, CSRF_HEADER } from "../../src/shared/cookies";
import { createOrderStore, SETTINGS_FIXTURE_OWNER_EMAIL } from "./fixtures/merchant-order-store";
import {
  measureContrast,
  settleMerchantTheme,
  type ContrastMeasurement,
} from "./fixtures/merchant-v2-visual";

const databaseUrl = process.env.E2E_DATABASE_URL;
const ownerEmail = SETTINGS_FIXTURE_OWNER_EMAIL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for Merchant V2 settings tests.");
test.describe.configure({ timeout: 240_000 });

async function signIn(page: Page, email: string, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  const token = (await page.context().cookies()).find((c) => c.name === PREAUTH_COOKIE)?.value;
  expect(token, "missing preauth cookie").toBeTruthy();
  const res = await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token! },
    data: { email, password, locale },
  });
  expect(res.status()).toBe(200);
}

async function waitForHydratedForm(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector("form.form-card");
    return Boolean(root && Object.keys(root).some((k) => k.startsWith("__reactProps$")));
  });
}

async function verifyComputedTheme(page: Page, theme: "light" | "dark") {
  await settleMerchantTheme(page, theme);
  const expected = theme === "dark" ? "rgb(18, 26, 41)" : "rgb(245, 247, 251)";
  const actual = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(actual, `computed body background for ${theme}`).toBe(expected);
}

async function sampleMandatory(
  page: Page,
  list: ContrastMeasurement[],
  selector: string,
  meta: Omit<ContrastMeasurement, "foreground" | "background" | "ratio" | "pass">,
) {
  const res = await measureContrast(page, selector, meta, "color");
  expect(res, `missing selector "${selector}" for ${meta.label} (${meta.locale} ${meta.theme})`).not.toBeNull();
  if (res) {
    list.push(res);
    expect(res.pass, `${meta.label} ratio=${res.ratio} < ${res.required} (${meta.locale} ${meta.theme})`).toBe(true);
  }
}

async function capture(
  page: Page,
  info: TestInfo,
  name: string,
  locale: "ar" | "en",
  theme: "light" | "dark",
  width: number,
  height: number,
  fullPage = false,
) {
  await page.setViewportSize({ width, height });
  await verifyComputedTheme(page, theme);
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
  await page.screenshot({
    path: info.outputPath(`${name}-${locale}-${width}x${height}-${theme}.png`),
    animations: "disabled",
    fullPage,
  });
}

async function createFixtureStore(status: "active" | "suspended", withVerifiedBot = true) {
  const storeId = await createOrderStore(status, [], ownerEmail);
  const { db, close } = createDatabase(databaseUrl!);
  try {
    const [owner] = await db.select({ id: users.id }).from(users).where(eq(users.email, ownerEmail));
    if (withVerifiedBot) {
      const providerBotId = String(BigInt(`0x${storeId.slice(0, 12).replaceAll("-", "")}`));
      await db.insert(channelConnections).values({
        storeId,
        provider: "telegram",
        status: "active",
        botUsername: `mv2_set_${providerBotId.slice(-6)}_bot`,
        providerBotId,
        activatedAt: new Date(),
        providerVerifiedAt: new Date(),
        botTokenCiphertext: "fixture",
        webhookSecretHash: "fixture",
        webhookSecretCiphertext: "fixture",
        webhookUrl: "https://example.test/webhook",
        linkedByUserId: owner.id,
      });
    }
    return { storeId, ownerId: owner.id };
  } finally {
    await close();
  }
}

test("P1: unified Storefront Settings round-trip preserves all fields, cover retry uses same operationKey, Smart fallback & M43->M44 link", async ({ page }, info) => {
  const { storeId } = await createFixtureStore("active", true);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, ownerEmail, "en");

  // Open via M44 deep link anchor
  await page.goto(`/en/app/stores/${storeId}/settings/storefront#store-support`);
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="m44-customer-support"]')).toBeVisible();
  await expect(page.locator("#store-support")).toBeVisible();

  // Fill identity, welcome, support, expand advanced, change language, order, Smart mode
  await page.locator("#store-name-ar").fill("متجر التحديث الكامل");
  await page.locator("#store-name-en").fill("Unified Save Shop");
  await page.locator("#store-greeting-ar").fill("مرحبًا بكم في اختبار الحفظ");
  await page.locator("#store-greeting-en").fill("Welcome to unified save test");
  await page.locator("#store-support").fill("+201000000055");

  await page.locator(".advanced-options > summary").click();
  await page.locator("#store-locale").selectOption("en");
  await page.locator("#telegram-display").selectOption("smart");
  // Verify honest Smart fallback notice because disposable fixture bot is not in pilot list
  await expect(page.locator('[data-merchant-v2="m51-smart-mode"]')).toContainText(/Classic/i);

  // Move 3rd menu item up (touch/keyboard reorder)
  const beforeOrderLabels = await page.locator(".storefront-order-row label").allTextContents();
  await page.locator(".storefront-order-row").nth(2).locator("button").first().click();
  const afterOrderLabels = await page.locator(".storefront-order-row label").allTextContents();
  expect(afterOrderLabels[1]).toBe(beforeOrderLabels[2]);
  expect(afterOrderLabels[2]).toBe(beforeOrderLabels[1]);

  // Verify dashboard UI locale did NOT change to match store language
  await expect(page.locator("html")).toHaveAttribute("lang", "en");

  // M47: Cover upload fails once -> retry uses exact same operationKey!
  const uploadKeys: string[] = [];
  await page.route("**/api/stores/*/media", async (route) => {
    const payload = route.request().postDataJSON();
    uploadKeys.push(payload.operationKey);
    if (uploadKeys.length === 1) {
      await route.fulfill({ status: 503, json: { error: { code: "internal" } } });
    } else {
      await route.fulfill({
        status: 201,
        json: { media: { id: "11111111-1111-4111-8111-111111111111", visibility: "private" } },
      });
    }
  });
  await page.locator('input[type="file"]').setInputFiles("tests/fixtures/catalog-cover.png");
  await expect(page.locator('[data-merchant-v2="m47-upload-error"]')).toBeVisible();
  await capture(page, info, "m47-upload-failed", "en", "dark", 390, 844);
  await page.locator('[data-merchant-v2="m47-retry-upload"]').click();
  await expect(page.locator("img.media-preview")).toHaveAttribute("src", /11111111-1111-4111-8111-111111111111$/);
  expect(uploadKeys).toHaveLength(2);
  expect(uploadKeys[1]).toBe(uploadKeys[0]);
  await page.unroute("**/api/stores/*/media");

  // Remove cover before saving real DB settings (keeps DB clean with no dangling fake media ID)
  await page.locator('[data-merchant-v2="m47-remove-cover"]').click();
  await expect(page.locator("img.media-preview")).toHaveCount(0);

  // Dirty banner visible before save
  await expect(page.locator('[data-merchant-v2="settings-dirty-banner"]')).toBeVisible();
  await page.locator('[data-merchant-v2="settings-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="settings-save-success"]')).toBeVisible();

  // Hard reload and prove ZERO fields overwritten or lost!
  await page.reload();
  await waitForHydratedForm(page);
  await expect(page.locator("#store-name-ar")).toHaveValue("متجر التحديث الكامل");
  await expect(page.locator("#store-name-en")).toHaveValue("Unified Save Shop");
  await expect(page.locator("#store-greeting-ar")).toHaveValue("مرحبًا بكم في اختبار الحفظ");
  await expect(page.locator("#store-greeting-en")).toHaveValue("Welcome to unified save test");
  await expect(page.locator("#store-support")).toHaveValue("+201000000055");
  await page.locator(".advanced-options > summary").click();
  await expect(page.locator("#store-locale")).toHaveValue("en");
  await expect(page.locator("#telegram-display")).toHaveValue("smart");
  const reloadedOrderLabels = await page.locator(".storefront-order-row label").allTextContents();
  expect(reloadedOrderLabels).toEqual(afterOrderLabels);

  // Test offline notice keeps inputs editable and disables Save
  await page.context().setOffline(true);
  await expect(page.locator('[data-merchant-v2="settings-save-button"]')).toBeDisabled();
  await page.locator("#store-name-en").fill("Offline draft name");
  await expect(page.locator("#store-name-en")).toHaveValue("Offline draft name");
  await page.context().setOffline(false);
  await expect(page.locator('[data-merchant-v2="settings-save-button"]')).toBeEnabled();
});

test("captures full Settings Hub, M44-M54 visual matrix, responsive JSON, WCAG contrast JSON, viewer/suspended & system theme", async ({ page }, info) => {
  const { storeId } = await createFixtureStore("active", true);
  const { storeId: suspendedStoreId } = await createFixtureStore("suspended", false);

  // Create viewer user membership for read-only check
  const viewerEmail = `mv2-viewer-${randomUUID().slice(0, 8)}@example.test`;
  const { db, close } = createDatabase(databaseUrl!);
  try {
    const [existingOwner] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.email, ownerEmail));
    const [viewer] = await db
      .insert(users)
      .values({ email: viewerEmail, passwordHash: existingOwner.passwordHash })
      .returning({ id: users.id });
    await db.insert(memberships).values({ storeId, userId: viewer.id, role: "viewer" });
    await db
      .update(stores)
      .set({
        nameAr: "متجر المظهر الجديد",
        nameEn: "V2 Settings Shop",
        greetingAr: "أهلًا بكم في متجرنا",
        greetingEn: "Welcome to our shop",
        supportPhone: "+201000000077",
        telegramStorefrontMode: "smart",
      })
      .where(eq(stores.id, storeId));
  } finally {
    await close();
  }

  const contrastMandatory: ContrastMeasurement[] = [];
  const responsiveMatrix: Array<{
    screen: string;
    locale: string;
    theme: string;
    viewport: string;
    scrollWidth: number;
    ok: boolean;
  }> = [];

  const viewports = [
    { width: 320, height: 640 },
    { width: 360, height: 560 },
    { width: 390, height: 844 },
    { width: 412, height: 915 },
    { width: 1440, height: 900 },
  ] as const;

  for (const locale of ["ar", "en"] as const) {
    await page.context().clearCookies();
    await signIn(page, ownerEmail, locale);
    const base = `/${locale}/app/stores/${storeId}`;

    // 1. Settings Hub + M54 Help
    await page.goto(`${base}/settings`);
    await expect(page.locator('[data-merchant-v2="settings-hub"]')).toBeVisible();
    for (const vp of viewports) {
      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize(vp);
        await verifyComputedTheme(page, theme);
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw, `hub ${locale} ${theme} ${vp.width}x${vp.height}`).toBeLessThanOrEqual(vp.width);
        responsiveMatrix.push({ screen: "settings-hub", locale, theme, viewport: `${vp.width}x${vp.height}`, scrollWidth: sw, ok: sw <= vp.width });
      }
    }
    await capture(page, info, "settings-hub", locale, "light", 390, 844, true);
    await capture(page, info, "settings-hub", locale, "dark", 390, 844, true);
    await capture(page, info, "settings-hub", locale, "dark", 1440, 900);

    await page.setViewportSize({ width: 390, height: 844 });
    for (const theme of ["light", "dark"] as const) {
      await verifyComputedTheme(page, theme);
      await sampleMandatory(page, contrastMandatory, "h1", { label: "hub heading", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, "#store-identity-title", { label: "hub identity name", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, "#section-sales-operations a", { label: "hub list row", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, "#help-title", { label: "m54 help heading", theme, locale, viewport: "390x844", required: 4.5 });
    }

    // 2. Storefront Settings (M44, M46-M49, M51-M53)
    await page.goto(`${base}/settings/storefront`);
    await waitForHydratedForm(page);
    for (const vp of viewports) {
      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize(vp);
        await verifyComputedTheme(page, theme);
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw, `storefront ${locale} ${theme} ${vp.width}x${vp.height}`).toBeLessThanOrEqual(vp.width);
        responsiveMatrix.push({ screen: "storefront-settings", locale, theme, viewport: `${vp.width}x${vp.height}`, scrollWidth: sw, ok: sw <= vp.width });
      }
    }
    await capture(page, info, "m46-m48-m44-storefront", locale, "light", 390, 844, true);
    await capture(page, info, "m46-m48-m44-storefront", locale, "dark", 390, 844, true);

    await page.locator(".advanced-options > summary").click();
    await page.setViewportSize({ width: 390, height: 844 });
    for (const theme of ["light", "dark"] as const) {
      await verifyComputedTheme(page, theme);
      await sampleMandatory(page, contrastMandatory, "#store-name-ar", { label: "m46 name input", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, "#store-support", { label: "m44 support input", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="settings-save-button"]', { label: "settings save btn", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m51-smart-mode"] dd', { label: "m51 smart value", theme, locale, viewport: "390x844", required: 4.5 });
    }
    await page.locator('[data-merchant-v2="m51-smart-mode"]').scrollIntoViewIfNeeded();
    await capture(page, info, "m51-m52-m53-advanced", locale, "dark", 390, 844);

    // 3. M50 Sales Process & Inventory
    await page.goto(`${base}/settings/fulfillment`);
    await expect(page.locator('[data-merchant-v2="m50-sales-process-form"]')).toBeVisible();
    for (const vp of viewports) {
      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize(vp);
        await verifyComputedTheme(page, theme);
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw, `m50 ${locale} ${theme} ${vp.width}x${vp.height}`).toBeLessThanOrEqual(vp.width);
        responsiveMatrix.push({ screen: "m50-sales-process", locale, theme, viewport: `${vp.width}x${vp.height}`, scrollWidth: sw, ok: sw <= vp.width });
      }
    }
    await capture(page, info, "m50-sales-process", locale, "light", 390, 844, true);
    await capture(page, info, "m50-sales-process", locale, "dark", 390, 844, true);

    await page.setViewportSize({ width: 390, height: 844 });
    for (const theme of ["light", "dark"] as const) {
      await verifyComputedTheme(page, theme);
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m50-fulfillment-method"]', { label: "m50 fulfillment chip", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m50-save-button"]', { label: "m50 save btn", theme, locale, viewport: "390x844", required: 4.5 });
    }

    // 4. M48 Store Preview
    await page.goto(`${base}/preview`);
    await expect(page.locator('[data-merchant-v2="m48-store-preview"]')).toBeVisible();
    for (const vp of viewports) {
      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize(vp);
        await verifyComputedTheme(page, theme);
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw, `preview ${locale} ${theme} ${vp.width}x${vp.height}`).toBeLessThanOrEqual(vp.width);
        responsiveMatrix.push({ screen: "m48-preview", locale, theme, viewport: `${vp.width}x${vp.height}`, scrollWidth: sw, ok: sw <= vp.width });
      }
    }
    await capture(page, info, "m48-preview", locale, "light", 390, 844, true);
    await capture(page, info, "m48-preview", locale, "dark", 390, 844, true);

    // System Theme verification (AR)
    if (locale === "ar") {
      await page.goto(`${base}/settings`);
      await page.locator('[data-merchant-v2="account-trigger"]').click();
      await page.locator('[data-appearance-choice="system"]').click();
      await page.keyboard.press("Escape");
      await verifyComputedTheme(page, "dark");
      await verifyComputedTheme(page, "light");
      await page.reload();
      await expect(page.locator("html")).not.toHaveAttribute("data-merchant-appearance", /light|dark/);
      await capture(page, info, "settings-hub-system", "ar", "dark", 390, 844);
      await capture(page, info, "settings-hub-system", "ar", "light", 390, 844);
    }
  }

  // Viewer & Suspended checks
  await page.context().clearCookies();
  await signIn(page, viewerEmail, "ar");
  await page.goto(`/ar/app/stores/${storeId}/settings/storefront`);
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="settings-save-button"]')).toBeDisabled();
  await capture(page, info, "storefront-viewer", "ar", "dark", 390, 844);

  await page.context().clearCookies();
  await signIn(page, ownerEmail, "ar");
  await page.goto(`/ar/app/stores/${suspendedStoreId}/settings/storefront`);
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="settings-save-button"]')).toBeDisabled();
  await capture(page, info, "storefront-suspended", "ar", "dark", 390, 844);

  // Hard assertions preventing empty reports
  expect(contrastMandatory.length).toBeGreaterThanOrEqual(40);
  expect(contrastMandatory.every((m) => m.pass)).toBe(true);
  expect(responsiveMatrix.length).toBe(80);
  expect(responsiveMatrix.every((r) => r.ok)).toBe(true);

  writeFileSync(
    info.outputPath("merchant-v2-settings-contrast.json"),
    JSON.stringify(
      {
        summary: {
          mandatoryCount: contrastMandatory.length,
          mandatoryPassed: contrastMandatory.filter((m) => m.pass).length,
          mandatoryFailed: contrastMandatory.filter((m) => !m.pass).length,
        },
        mandatory: contrastMandatory,
      },
      null,
      2,
    ),
  );
  writeFileSync(
    info.outputPath("merchant-v2-settings-responsive.json"),
    JSON.stringify(responsiveMatrix, null, 2),
  );
});
