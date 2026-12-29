import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  manualWalletSettings,
  memberships,
  stores,
  storeShippingZones,
  users,
} from "../../src/db/schema";
import { CSRF_COOKIE, CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { SHIPPING_ZONE_CREATE_TAB_PREFIX } from "../../src/shared/shipping-zone-create";
import { createOrderStore, SETTINGS_FIXTURE_OWNER_EMAIL } from "./fixtures/merchant-order-store";
import {
  measureContrast,
  settleMerchantTheme,
  type ContrastMeasurement,
} from "./fixtures/merchant-v2-visual";

const databaseUrl = process.env.E2E_DATABASE_URL;
const ownerEmail = SETTINGS_FIXTURE_OWNER_EMAIL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for Merchant V2 payments/shipping tests.");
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
  property: "color" | "borderColor" = "color",
) {
  const target = page.locator(selector).first();
  await expect(
    target,
    `expected visible "${selector}" for ${meta.label} (${meta.locale} ${meta.theme})`,
  ).toBeVisible();
  const res = await measureContrast(page, selector, meta, property);
  expect(res, `missing contrast result for "${selector}" (${meta.label})`).not.toBeNull();
  if (res) {
    list.push(res);
    expect(
      res.pass,
      `${meta.label} (${property}) ratio=${res.ratio} < ${res.required} (${meta.locale} ${meta.theme}) fg=${res.foreground} bg=${res.background}`,
    ).toBe(true);
  }
}

async function captureFocused(
  page: Page,
  info: TestInfo,
  target: Locator,
  name: string,
  locale: "ar" | "en",
  theme: "light" | "dark",
  width = 390,
  height = 844,
) {
  await page.setViewportSize({ width, height });
  await verifyComputedTheme(page, theme);
  await expect(target, `expected target visible for screenshot ${name}`).toBeVisible();
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
  await page.screenshot({
    path: info.outputPath(`${name}-${locale}-${width}x${height}-${theme}.png`),
    animations: "disabled",
  });
}

async function assertNotHiddenBehindBottomNav(page: Page, target: Locator, label: string) {
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const box = await target.boundingBox();
  expect(box, `bounding box for ${label}`).not.toBeNull();
  const nav = page.locator("nav").last();
  const navBox = await nav.boundingBox();
  if (navBox && navBox.y > 0 && navBox.height > 0) {
    // At mobile viewport widths bottom nav sits at bottom; element bottom must be above nav top.
    const viewport = page.viewportSize()!;
    if (navBox.y >= viewport.height - 120) {
      expect(box!.y + box!.height, `${label} covered by bottom nav`).toBeLessThanOrEqual(navBox.y + 1);
    }
  }
}

async function createFixtureStore(status: "active" | "suspended" = "active") {
  return createOrderStore(status, [], ownerEmail);
}

async function withDb<T>(fn: (db: ReturnType<typeof createDatabase>["db"]) => Promise<T>): Promise<T> {
  const { db, close } = createDatabase(databaseUrl!);
  try {
    return await fn(db);
  } finally {
    await close();
  }
}

test("P1: M55/M56/M72 payments policy matrix, live router.refresh(), incomplete-wallet warning & DB round-trip", async ({
  page,
}, info) => {
  const storeId = await createFixtureStore("active");
  const paymentsPath = `/en/app/stores/${storeId}/settings/payments`;

  await signIn(page, ownerEmail, "en");
  await page.goto(paymentsPath);
  await waitForHydratedForm(page);

  // 1) Unsaved COD disable while wallet is disabled: saved state stays Enabled, draft pause warning shows
  await expect(page.locator('[data-merchant-v2="m55-cod-form"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m55-eligibility-state"]')).toContainText("Available at checkout");
  await expect(page.locator('[data-merchant-v2="m56-summary"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m72-checkout-blocked"]')).toHaveCount(0);

  await page.locator('[data-merchant-v2="m55-cod-form"] input[type="checkbox"]').uncheck();
  await expect(page.locator('[data-merchant-v2="m55-saved-state"]')).toContainText("Enabled");
  await expect(page.locator('[data-merchant-v2="m55-eligibility-state"]')).toContainText("Available at checkout");
  await expect(page.locator('[data-merchant-v2="m55-no-methods"]')).toContainText("Draft impact:");
  await expect(page.locator('[data-merchant-v2="m72-checkout-blocked"]')).toHaveCount(0);
  await captureFocused(page, info, page.locator('[data-merchant-v2="m55-cod-form"]'), "m55-cod-draft-pause", "en", "dark");

  // 2) Save COD off -> M72 Checkout Blocked appears via router.refresh() WITHOUT manual page.reload()!
  await page.locator('[data-merchant-v2="m55-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="m55-saved"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m72-checkout-blocked"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m72-checkout-blocked"]')).toHaveAttribute(
    "data-reasons",
    "no_payment_methods",
  );
  await captureFocused(page, info, page.locator('[data-merchant-v2="m72-checkout-blocked"]'), "m72-no-payment-methods", "en", "dark");

  // 3) Delivery + wallet enabled-but-incomplete + COD disabled: honest warning (NO false blocked claim)
  await withDb(async (db) => {
    await db
      .insert(manualWalletSettings)
      .values({
        storeId,
        enabled: true,
        recipientName: "",
        recipientPhone: "",
        instructionsAr: "",
        instructionsEn: "",
        expiryHours: 24,
        revision: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoNothing();
  });
  await page.reload();
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="m55-wallet-incomplete-only"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m55-no-methods"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m72-checkout-blocked"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m56-wallet-form"]')).toContainText("Incomplete details");
  await captureFocused(page, info, page.locator('[data-merchant-v2="m56-wallet-form"]'), "m56-wallet-incomplete", "en", "light");

  // 4) Complete wallet & save -> independent wallet.revision increments, stores.settingsRevision untouched
  const beforeComplete = await withDb(async (db) => {
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
    return store.settingsRevision;
  });
  await page.locator("#wallet-recipient-name").fill("Fixture Merchant");
  await page.locator("#wallet-recipient-phone").fill("01000000011");
  await page.locator("#wallet-instructions-ar").fill("تحويل تجريبي");
  await page.locator("#wallet-instructions-en").fill("Synthetic transfer note");
  await page.locator("#wallet-expiry").fill("36");
  await page.locator('[data-merchant-v2="m56-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="m56-saved"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m56-wallet-form"]')).toContainText("Ready for orders");
  await expect(page.locator('[data-merchant-v2="m55-wallet-incomplete-only"]')).toHaveCount(0);

  const afterComplete = await withDb(async (db) => {
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
    const [wallet] = await db.select().from(manualWalletSettings).where(eq(manualWalletSettings.storeId, storeId));
    return { store, wallet };
  });
  expect(afterComplete.store.settingsRevision).toBe(beforeComplete);
  expect(afterComplete.wallet.revision).toBe(2);
  expect(afterComplete.wallet.expiryHours).toBe(36);

  // 5) Re-enable COD -> saves on stores.settingsRevision without touching wallet.revision
  await page.locator('[data-merchant-v2="m55-cod-form"] input[type="checkbox"]').check();
  await page.locator('[data-merchant-v2="m55-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="m55-saved"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m55-eligibility-state"]')).toContainText("Available at checkout");
  const afterCod = await withDb(async (db) => {
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
    const [wallet] = await db.select().from(manualWalletSettings).where(eq(manualWalletSettings.storeId, storeId));
    return { store, wallet };
  });
  expect(afterCod.store.cashOnDeliveryEnabled).toBe(true);
  expect(afterCod.store.settingsRevision).toBe(beforeComplete + 1);
  expect(afterCod.wallet.revision).toBe(2);

  // 6) Pickup + COD saved enabled + wallet incomplete -> M72 pickup_wallet_incomplete & COD ineligible
  await withDb(async (db) => {
    await db
      .update(stores)
      .set({ fulfillmentMethod: "pickup", cashOnDeliveryEnabled: true })
      .where(eq(stores.id, storeId));
    await db
      .update(manualWalletSettings)
      .set({ enabled: true, recipientName: "", recipientPhone: "" })
      .where(eq(manualWalletSettings.storeId, storeId));
  });
  await page.goto(`/ar/app/stores/${storeId}/settings/payments`);
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="m72-checkout-blocked"]')).toHaveAttribute(
    "data-reasons",
    "pickup_wallet_incomplete",
  );
  await expect(page.locator('[data-merchant-v2="m55-pickup-ineligible"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m55-saved-state"]')).toContainText("مفعّل");
  await expect(page.locator('[data-merchant-v2="m55-eligibility-state"]')).toContainText("غير متاح للاستلام");
  await expect(page.locator('[data-merchant-v2="m55-cod-form"] input[type="checkbox"]')).toBeDisabled();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m55-pickup-ineligible"]'), "m55-cod-pickup-ineligible", "ar", "dark");
});

test("P1: M57–M62 pricing, saved default vs draft release, M61 no-duplicate disclosure, M62 clean border & M58 unconfigured", async ({
  page,
}, info) => {
  const storeId = await createFixtureStore("active");
  await withDb(async (db) => {
    await db
      .insert(manualWalletSettings)
      .values({
        storeId,
        enabled: true,
        recipientName: "Pickup Fixture",
        recipientPhone: "01000000022",
        instructionsAr: "تعليمات",
        instructionsEn: "Instructions",
        expiryHours: 24,
        revision: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .onConflictDoNothing();
  });

  await signIn(page, ownerEmail, "ar");
  const shippingPath = `/ar/app/stores/${storeId}/settings/shipping`;
  await page.goto(shippingPath);
  await waitForHydratedForm(page);

  // 1) Fixed fee with Arabic digits ١٢٫٥٠ -> exact 1250 minor units in DB
  await page.locator('input[name="pricing-mode"][value="fixed"]').check();
  await page.locator("#fixed-fee").fill("١٢٫٥٠");
  await page.locator('[data-merchant-v2="shipping-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="shipping-saved"]')).toBeVisible();
  const fixedRow = await withDb(async (db) => {
    const zones = await db.select().from(storeShippingZones).where(eq(storeShippingZones.storeId, storeId));
    return zones.find((z) => z.flatRate);
  });
  expect(fixedRow?.feeMinor).toBe(1250);

  // 2) Area mode + other area inquiry: open disclosure -> NO duplicate outside notice; closed -> 1 outside notice
  await page.locator('input[name="pricing-mode"][value="area"]').check();
  const otherAreaDetails = page.locator(".shipping-other-area");
  if ((await otherAreaDetails.getAttribute("open")) === null) {
    await otherAreaDetails.locator("> summary").click();
  }
  await page.locator('input[name="other-area-policy"][value="inquiry"]').check();
  await expect(page.locator('[data-merchant-v2="m61-inquiry-notice"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m61-conversations-disabled"]')).toHaveCount(0);
  await captureFocused(page, info, page.locator('[data-merchant-v2="m61-other-area"]'), "m61-other-area-inquiry-open", "ar", "dark");

  await page.locator('[data-merchant-v2="shipping-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="shipping-saved"]')).toBeVisible();
  // After save, draft.dirty becomes false and disclosure collapses -> single outside notice renders
  await expect(page.locator('[data-merchant-v2="m61-conversations-disabled"]')).toHaveCount(1);
  await captureFocused(page, info, page.locator('[data-merchant-v2="m61-other-area"]'), "m61-other-area-inquiry-closed", "ar", "dark");

  // 3) Create two independent zones with identical 25.00 fee; test conflict error focus
  await page.locator('[data-merchant-v2="m59-add-zone-trigger"]').click();
  await page.locator("#new-zone-ar").fill("القاهرة");
  await page.locator("#new-zone-en").fill("Cairo");
  await page.locator("#new-zone-destinations").fill("المعادي");
  await page.locator("#new-zone-destinations").press("Enter");
  await page.locator("#new-zone-fee").fill("25.00");
  await page.locator('[data-merchant-v2="m60-submit-zone"]').click();
  await expect(page.locator('[data-merchant-v2="m59-zone-row"]')).toHaveCount(1);

  await page.locator("#new-zone-ar").fill("الجيزة");
  await page.locator("#new-zone-en").fill("Giza");
  await page.locator("#new-zone-destinations").fill("المعادي");
  await page.locator("#new-zone-destinations").press("Enter");
  await page.locator("#new-zone-fee").fill("25.00");
  await page.locator('[data-merchant-v2="m60-submit-zone"]').click();
  await expect(page.locator('[data-merchant-v2="m60-add-zone-form"] .form-error')).toBeVisible();
  await expect(page.locator("#new-zone-destinations")).toBeFocused();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m60-add-zone-form"]'), "m60-zone-conflict", "ar", "light");

  // Resolve conflict with distinct destination
  await page.locator("#new-zone-destinations").locator("..").locator(".destination-tag-remove").click();
  await page.locator("#new-zone-destinations").fill("الدقي");
  await page.locator("#new-zone-destinations").press("Enter");
  await page.locator('[data-merchant-v2="m60-submit-zone"]').click();
  await expect(page.locator('[data-merchant-v2="m59-zone-row"]')).toHaveCount(2);

  // 4) M59 Saved default group vs unsaved releaseGroup draft (flag-off mandatory default)
  const zonesInDb = await withDb(async (db) => {
    const rows = await db
      .select()
      .from(storeShippingZones)
      .where(eq(storeShippingZones.storeId, storeId));
    return rows.filter((z) => !z.flatRate);
  });
  const cairoZone = zonesInDb.find((z) => z.nameEn === "Cairo")!;
  await withDb(async (db) => {
    await db.update(stores).set({ telegramDefaultZoneId: cairoZone.id }).where(eq(stores.id, storeId));
  });
  await page.reload();
  await waitForHydratedForm(page);
  const cairoRow = page.locator(`[data-zone-id="${cairoZone.id}"]`);
  await expect(cairoRow.locator('[data-merchant-v2="m59-zone-saved-default"]')).toContainText("المجموعة الافتراضية");
  await expect(cairoRow.locator('[data-merchant-v2="m59-zone-draft-removal"]')).toHaveCount(0);

  // Toggle releaseGroup (unsaved): saved badge remains truthful, draft removal badge appears separately!
  const releaseCheckbox = page.getByRole("checkbox", {
    name: "السماح للمشتري باختيار منطقته بدلًا من ذلك",
  });
  await releaseCheckbox.check();
  await expect(page.locator('[data-merchant-v2="m59-release-pending"]')).toBeVisible();
  await expect(cairoRow.locator('[data-merchant-v2="m59-zone-saved-default"]')).toContainText("المجموعة الافتراضية");
  await expect(cairoRow.locator('[data-merchant-v2="m59-zone-draft-removal"]')).toBeVisible();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m59-groups-section"]'), "m59-saved-default-vs-draft", "ar", "light");
  // Uncheck -> draft removal clears cleanly
  await releaseCheckbox.uncheck();
  await expect(cairoRow.locator('[data-merchant-v2="m59-zone-draft-removal"]')).toHaveCount(0);

  // 5) delivery -> pickup -> delivery preserves both zones AND pickup instructions; M62 clean border (no legacy nested box)
  await page.locator('input[name="fulfillment-method"][value="pickup"]').check();
  await page.locator("#pickup-instructions-ar").fill("الاستلام من الفرع الرئيسي");
  await page.locator("#pickup-instructions-en").fill("Pick up at the main branch");
  await page.locator("#pickup-name-requirement").selectOption("optional");
  await page.locator("#pickup-phone-requirement").selectOption("hidden");
  await page.locator('[data-merchant-v2="shipping-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="shipping-saved"]')).toBeVisible();
  const paymentBoxBorderTop = await page
    .locator('[data-merchant-v2="m62-wallet-status"]')
    .evaluate((el) => getComputedStyle(el).borderRightWidth);
  expect(paymentBoxBorderTop).toBe("0px");
  await captureFocused(page, info, page.locator('[data-merchant-v2="m62-pickup-section"]'), "m62-pickup-settings", "ar", "dark");

  await page.locator('input[name="fulfillment-method"][value="delivery"]').check();
  await page.locator('[data-merchant-v2="shipping-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="shipping-saved"]')).toBeVisible();

  // 6) Broken default pointer (pricingMode === null) under flag-off CI: M58 unconfigured shown;
  // M72 shipping_unavailable is intentionally NOT emitted when STAGING_OPTIONAL_DELIVERY_AREA is off.
  await withDb(async (db) => {
    await db.update(storeShippingZones).set({ enabled: false }).where(eq(storeShippingZones.id, cairoZone.id));
    await db.update(stores).set({ telegramDefaultZoneId: cairoZone.id }).where(eq(stores.id, storeId));
  });
  await page.reload();
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="m58-unconfigured"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m72-checkout-blocked"]')).toHaveCount(0);
  await captureFocused(page, info, page.locator('[data-merchant-v2="m58-unconfigured"]'), "m58-unconfigured-null", "ar", "light");
});

test("P1/P2: Scenario H navigation draft safety, storage hygiene & M60 zone create recovery banner after Hard Reload", async ({
  page,
}, info) => {
  const storeId = await createFixtureStore("active");
  const shippingPath = `/en/app/stores/${storeId}/settings/shipping`;
  const endpoint = `/api/stores/${storeId}/zones`;

  await signIn(page, ownerEmail, "en");
  await page.goto(shippingPath);
  await waitForHydratedForm(page);

  // Scenario H: unsaved shipping draft survives in-store navigation with zero silent POST
  await page.locator('input[name="pricing-mode"][value="fixed"]').check();
  await page.locator("#fixed-fee").fill("42.50");
  await expect(page.locator('[data-merchant-v2="shipping-dirty-bar"]')).toBeVisible();

  let silentPosts = 0;
  await page.route(`**/api/stores/${storeId}/shipping-fulfillment`, async (route) => {
    if (route.request().method() === "POST") silentPosts += 1;
    await route.continue();
  });
  // Navigate using SPA <Link> clicks so in-memory workspace draft survives (page.goto resets React memory).
  await page.locator(`a[href="/en/app/stores/${storeId}/settings"]`).first().click();
  await expect(page).toHaveURL(`/en/app/stores/${storeId}/settings`);
  await page.locator(`a[href="${shippingPath}"]`).first().click();
  await expect(page).toHaveURL(shippingPath);
  await waitForHydratedForm(page);
  await expect(page.locator("#fixed-fee")).toHaveValue("42.50");
  expect(silentPosts).toBe(0);

  // Switch to area mode and save so the zones panel is rendered
  await page.locator('input[name="pricing-mode"][value="area"]').check();
  await page.locator('[data-merchant-v2="shipping-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="shipping-saved"]')).toBeVisible();

  // M60: commit succeeds, response lost -> Hard Reload -> banner visible BEFORE opening Add form!
  const secretName = "ZoneSecret-" + randomUUID().slice(0, 8);
  const secretDest = "DestSecret-" + randomUUID().slice(0, 8);
  const methods: string[] = [];
  let postCount = 0;
  await page.route(`**${endpoint}`, async (route) => {
    const req = route.request();
    methods.push(req.method());
    if (req.method() === "POST") {
      postCount += 1;
      const resp = await route.fetch({ maxRetries: 0 });
      expect(resp.status()).toBe(201);
      if (postCount === 1) return route.abort("failed");
      return route.fulfill({ response: resp });
    }
    return route.continue();
  });

  await page.locator('[data-merchant-v2="m59-add-zone-trigger"]').click();
  await page.locator("#new-zone-ar").fill("منطقة استرداد");
  await page.locator("#new-zone-en").fill(secretName);
  await page.locator("#new-zone-destinations").fill(secretDest);
  await page.locator("#new-zone-destinations").press("Enter");
  await page.locator("#new-zone-fee").fill("33.00");
  await page.locator('[data-merchant-v2="m60-submit-zone"]').click();
  await expect(page.locator('[data-merchant-v2="m60-create-recovery"]')).toBeVisible();

  // Storage hygiene: proof-only marker stores zero raw names or destinations
  const rawStorage = await page.evaluate((prefix) => {
    const ss = Object.entries(sessionStorage)
      .filter(([k]) => k.startsWith(prefix))
      .map(([k, v]) => `${k}=${v}`);
    const ls = Object.entries(localStorage).map(([k, v]) => `${k}=${v}`);
    return { ss: ss.join("\n"), ls: ls.join("\n") };
  }, SHIPPING_ZONE_CREATE_TAB_PREFIX);
  expect(rawStorage.ss).toBeTruthy();
  expect(rawStorage.ss).not.toContain(secretName);
  expect(rawStorage.ss).not.toContain(secretDest);
  expect(rawStorage.ls).not.toContain(secretName);
  expect(rawStorage.ls).not.toContain(secretDest);

  // Hard Reload: recovery banner MUST appear immediately without auto-POST!
  const methodsBeforeReload = methods.length;
  await page.reload();
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="m60-recovery-detected"]')).toBeVisible();
  expect(methods.length).toBe(methodsBeforeReload);
  await captureFocused(page, info, page.locator('[data-merchant-v2="m60-recovery-detected"]'), "m60-recovery-detected-after-reload", "en", "dark");

  // Open form and verify receipt -> confirms committed zone with ZERO second POST!
  await page.locator('[data-merchant-v2="m59-add-zone-trigger"]').click();
  await page.locator('[data-merchant-v2="m60-submit-zone"]').click();
  await expect(page.getByText(/A saved shipping group from the previous attempt was found with a fee of.*33\.00/)).toBeVisible();
  expect(postCount).toBe(1);
  await expect(page.locator('[data-merchant-v2="m59-zone-row"]')).toHaveCount(1);
  await expect(page.locator('[data-merchant-v2="m60-recovery-detected"]')).toHaveCount(0);
});

test("P1: tenant isolation, viewer & suspended read-only enforcement", async ({ page }) => {
  const storeA = await createFixtureStore("active");
  const storeB = await createFixtureStore("suspended");
  const viewerEmail = `viewer-v2-05-${randomUUID().slice(0, 8)}@example.test`;
  const otherEmail = `other-v2-05-${randomUUID().slice(0, 8)}@example.test`;

  await withDb(async (db) => {
    const [existingOwner] = await db.select().from(users).where(eq(users.email, ownerEmail));
    const [viewer] = await db
      .insert(users)
      .values({ email: viewerEmail, passwordHash: existingOwner.passwordHash })
      .returning({ id: users.id });
    const [other] = await db
      .insert(users)
      .values({ email: otherEmail, passwordHash: existingOwner.passwordHash })
      .returning({ id: users.id });
    await db.insert(memberships).values({ userId: viewer.id, storeId: storeA, role: "viewer" });
    await db.insert(memberships).values({ userId: other.id, storeId: storeB, role: "owner" });
  });

  await signIn(page, viewerEmail, "en");
  await page.goto(`/en/app/stores/${storeA}/settings/payments`);
  await expect(page.locator('[data-merchant-v2="m55-cod-form"] input[type="checkbox"]')).toBeDisabled();
  await expect(page.locator('[data-merchant-v2="m55-save-button"]')).toHaveCount(0);

  await page.goto(`/en/app/stores/${storeA}/settings/shipping`);
  await expect(page.locator('[data-merchant-v2="shipping-save-button"]')).toBeDisabled();

  const csrf = (await page.context().cookies()).find((c) => c.name === CSRF_COOKIE)!.value;
  const origin = new URL(page.url()).origin;
  const crossGet = await page.request.get(`/api/stores/${storeB}/wallet`);
  expect([403, 404]).toContain(crossGet.status());
  const crossPost = await page.request.post(`/api/stores/${storeB}/cash-on-delivery`, {
    headers: { origin, [CSRF_HEADER]: csrf },
    data: { enabled: false, expectedRevision: 0, operationKey: randomUUID() },
  });
  expect([403, 404]).toContain(crossPost.status());

  await signIn(page, otherEmail, "en");
  await page.goto(`/en/app/stores/${storeB}/settings/payments`);
  await expect(page.locator('[data-merchant-v2="m55-cod-form"] input[type="checkbox"]')).toBeDisabled();
  await page.goto(`/en/app/stores/${storeB}/settings/shipping`);
  await expect(page.locator('[data-merchant-v2="shipping-save-button"]')).toBeDisabled();
});

test("P2: expanded responsive (320/360/390/412/1440), bottom-nav safety, touch targets & WCAG 2.2 AA contrast JSON (incl. transient/recovery states)", async ({
  page,
}, info) => {
  const storeId = await createFixtureStore("active");
  await withDb(async (db) => {
    await db.insert(storeShippingZones).values({
      storeId,
      nameAr: "مدينة نصر",
      nameEn: "Nasr City",
      feeMinor: 3000,
      destinations: ["مدينة نصر", "مصر الجديدة"],
      enabled: true,
      flatRate: false,
      revision: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db
      .update(stores)
      .set({ fulfillmentMethod: "delivery", cashOnDeliveryEnabled: false })
      .where(eq(stores.id, storeId));
  });

  const viewports = [
    [320, 640],
    [360, 560],
    [390, 844],
    [412, 915],
    [1440, 900],
  ] as const;

  const responsive: Array<{
    route: string;
    locale: "ar" | "en";
    theme: "light" | "dark";
    viewport: string;
    scrollWidth: number;
    ok: boolean;
  }> = [];
  const contrast: ContrastMeasurement[] = [];
  const touchTargets: Array<{ label: string; width: number; height: number; ok: boolean }> = [];

  for (const locale of ["ar", "en"] as const) {
    await signIn(page, ownerEmail, locale);
    for (const route of ["payments", "shipping"] as const) {
      await page.goto(`/${locale}/app/stores/${storeId}/settings/${route}`);
      await waitForHydratedForm(page);
      for (const theme of ["light", "dark"] as const) {
        for (const [width, height] of viewports) {
          await page.setViewportSize({ width, height });
          await verifyComputedTheme(page, theme);
          const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
          const ok = scrollWidth <= width;
          responsive.push({
            route,
            locale,
            theme,
            viewport: `${width}x${height}`,
            scrollWidth,
            ok,
          });
          expect(ok, `overflow ${route} ${locale} ${theme} ${width}x${height}: ${scrollWidth}`).toBe(true);
          if (height <= 640) {
            const primarySelector =
              route === "payments"
                ? '[data-merchant-v2="m56-activate-button"]'
                : '[data-merchant-v2="shipping-save-button"]';
            await assertNotHiddenBehindBottomNav(page, page.locator(primarySelector), `${route} primary ${width}x${height}`);
          }
        }

        await page.setViewportSize({ width: 390, height: 844 });
        await verifyComputedTheme(page, theme);
        const m = (label: string, required = 4.5) => ({
          label,
          theme,
          locale,
          viewport: "390x844",
          required,
        });

        if (route === "payments") {
          await sampleMandatory(page, contrast, '[data-merchant-v2="m72-checkout-blocked"] h2', m("m72 blocked title"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m72-checkout-blocked"] li', m("m72 blocked reason"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m55-cod-form"] h2', m("m55 heading"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m55-cod-form"] label.check-field', m("m55 checkbox label"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m56-wallet-form"] h2', m("m56 heading"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m56-activate-button"]', m("m56 activate btn"));
          await sampleMandatory(
            page,
            contrast,
            '[data-merchant-v2="m55-cod-form"] label.check-field',
            m("m55 checkbox row border", 3.0),
            "borderColor",
          );
          await captureFocused(page, info, page.locator('[data-merchant-v2="payments-page"]'), "payments-board", locale, theme);
        } else {
          await sampleMandatory(page, contrast, '[data-merchant-v2="m72-checkout-blocked"] h2', m("shipping m72 title"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m72-fix-payments"]', m("shipping m72 fix link"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m57-fulfillment-section"] legend', m("m57 legend"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m58-pricing-section"] h2', m("m58 heading"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m59-groups-section"] h2', m("m59 heading"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m59-add-zone-trigger"]', m("m59 add btn"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="shipping-save-button"]', m("shipping save btn"));
          await sampleMandatory(
            page,
            contrast,
            '[data-merchant-v2="m57-fulfillment-section"] label.sales-process-option',
            m("m57 option tile border", 3.0),
            "borderColor",
          );
          await sampleMandatory(
            page,
            contrast,
            '[data-merchant-v2="m59-add-zone-trigger"]',
            m("m59 add btn border", 3.0),
            "borderColor",
          );
          await captureFocused(page, info, page.locator('[data-merchant-v2="m57-fulfillment-section"]'), "shipping-board", locale, theme);
        }
      }
    }
  }

  // Dedicated transient & recovery state contrast + touch-target checks (AR/EN × Light/Dark)
  const recoveryStore = await createFixtureStore("active");
  await withDb(async (db) => {
    await db.update(stores).set({ fulfillmentMethod: "pickup", cashOnDeliveryEnabled: true }).where(eq(stores.id, recoveryStore));
    await db.insert(manualWalletSettings).values({
      storeId: recoveryStore,
      enabled: true,
      recipientName: "",
      recipientPhone: "",
      instructionsAr: "",
      instructionsEn: "",
      expiryHours: 24,
      revision: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    }).onConflictDoNothing();
  });

  await signIn(page, ownerEmail, "en");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/en/app/stores/${recoveryStore}/settings/payments`);
  await waitForHydratedForm(page);

  for (const theme of ["light", "dark"] as const) {
    await verifyComputedTheme(page, theme);
    const m = (label: string, required = 4.5) => ({ label, theme, locale: "en" as const, viewport: "390x844", required });
    await sampleMandatory(page, contrast, '[data-merchant-v2="m55-pickup-ineligible"] strong', m("m55 pickup ineligible title"));
    await sampleMandatory(page, contrast, '[data-merchant-v2="m55-pickup-ineligible"] a', m("m55 pickup ineligible link"));
    await sampleMandatory(page, contrast, '[data-merchant-v2="m56-wallet-form"] [data-merchant-v2="m56-readiness-state"]', m("m56 incomplete readiness text"));
    await sampleMandatory(page, contrast, '[data-merchant-v2="m56-wallet-form"] [role="alert"]', m("m56 incomplete notice text"));
  }

  // Trigger real COD recovery on a delivery store & measure contrast
  const codRecStore = await createFixtureStore("active");
  await page.goto(`/en/app/stores/${codRecStore}/settings/payments`);
  await waitForHydratedForm(page);
  await page.route(`**/api/stores/${codRecStore}/cash-on-delivery`, async (route) => {
    if (route.request().method() === "POST") return route.abort("failed");
    return route.continue();
  });
  await page.locator('[data-merchant-v2="m55-cod-form"] input[type="checkbox"]').uncheck();
  await page.locator('[data-merchant-v2="m55-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="m55-recovery"] .form-error')).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await verifyComputedTheme(page, theme);
    const m = (label: string, required = 4.5) => ({ label, theme, locale: "en" as const, viewport: "390x844", required });
    await sampleMandatory(page, contrast, '[data-merchant-v2="m55-recovery"] .form-error', m("cod recovery alert"));
    await sampleMandatory(page, contrast, '[data-merchant-v2="m55-recovery"] a', m("cod recovery link"));
  }
  await page.goto(`/en/app/stores/${recoveryStore}/settings/payments`);
  await waitForHydratedForm(page);

  // Trigger real Wallet recovery notice and measure contrast + capture screenshot
  await page.route(`**/api/stores/${recoveryStore}/wallet`, async (route) => {
    if (route.request().method() === "POST") return route.abort("failed");
    return route.continue();
  });
  await page.locator("#wallet-recipient-name").fill("Recovery Test");
  await page.locator("#wallet-recipient-phone").fill("01000000099");
  await page.locator('[data-merchant-v2="m56-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="m56-recovery"] .form-error')).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await verifyComputedTheme(page, theme);
    const m = (label: string, required = 4.5) => ({ label, theme, locale: "en" as const, viewport: "390x844", required });
    await sampleMandatory(page, contrast, '[data-merchant-v2="m56-recovery"] .form-error', m("wallet recovery alert"));
    await sampleMandatory(page, contrast, '[data-merchant-v2="m56-recovery"] a', m("wallet recovery link"));
    await assertNotHiddenBehindBottomNav(page, page.locator('[data-merchant-v2="m56-recovery"]'), `wallet recovery (${theme})`);
  }
  await captureFocused(page, info, page.locator('[data-merchant-v2="m56-recovery"]'), "wallet-recovery", "en", "dark");
  const recoveryLinkBox = await page.locator('[data-merchant-v2="m56-recovery"] a').boundingBox();
  if (recoveryLinkBox) {
    touchTargets.push({
      label: "wallet recovery link",
      width: Math.round(recoveryLinkBox.width),
      height: Math.round(recoveryLinkBox.height),
      ok: recoveryLinkBox.height >= 44,
    });
  }

  // Trigger real Shipping recovery notice (switch to delivery store with broken default -> unconfigured M58 + recovery!)
  const shipRecStore = await createFixtureStore("active");
  let disabledZoneId = "";
  await withDb(async (db) => {
    const [z] = await db
      .insert(storeShippingZones)
      .values({
        storeId: shipRecStore,
        nameAr: "معطّلة",
        nameEn: "Disabled",
        feeMinor: 2000,
        destinations: ["المعادي"],
        enabled: false,
        flatRate: false,
        revision: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning({ id: storeShippingZones.id });
    disabledZoneId = z.id;
    await db.update(stores).set({ telegramDefaultZoneId: disabledZoneId }).where(eq(stores.id, shipRecStore));
  });
  await page.goto(`/en/app/stores/${shipRecStore}/settings/shipping`);
  await waitForHydratedForm(page);
  for (const theme of ["light", "dark"] as const) {
    await verifyComputedTheme(page, theme);
    const m = (label: string, required = 4.5) => ({ label, theme, locale: "en" as const, viewport: "390x844", required });
    await sampleMandatory(page, contrast, '[data-merchant-v2="m58-unconfigured"] strong', m("m58 unconfigured title"));
  }
  await page.route(`**/api/stores/${shipRecStore}/shipping-fulfillment`, async (route) => {
    if (route.request().method() === "POST") return route.abort("failed");
    return route.continue();
  });
  await page.locator('input[name="pricing-mode"][value="free"]').check();
  await page.locator('[data-merchant-v2="shipping-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="shipping-recovery"] .form-error')).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await verifyComputedTheme(page, theme);
    const m = (label: string, required = 4.5) => ({ label, theme, locale: "en" as const, viewport: "390x844", required });
    await sampleMandatory(page, contrast, '[data-merchant-v2="shipping-recovery"] .form-error', m("shipping recovery alert"));
    await sampleMandatory(page, contrast, '[data-merchant-v2="shipping-recovery"] a', m("shipping recovery link"));
  }
  await captureFocused(page, info, page.locator('[data-merchant-v2="shipping-recovery"]'), "shipping-concurrent-recovery", "en", "dark");

  // Also measure M61 other-area inquiry + M60 zone conflict + M60 recovery banner contrast (Light & Dark)
  const zoneRecStore = await createFixtureStore("active");
  await withDb(async (db) => {
    await db.insert(storeShippingZones).values({
      storeId: zoneRecStore,
      nameAr: "مدينة نصر",
      nameEn: "Nasr City",
      feeMinor: 2500,
      destinations: ["Nasr City"],
      enabled: true,
      flatRate: false,
      revision: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });
  await page.goto(`/en/app/stores/${zoneRecStore}/settings/shipping`);
  await waitForHydratedForm(page);
  await page.locator('input[name="pricing-mode"][value="area"]').check();
  const otherAreaDetails = page.locator(".shipping-other-area");
  if ((await otherAreaDetails.getAttribute("open")) === null) {
    await otherAreaDetails.locator("> summary").click();
  }
  await page.locator('input[name="other-area-policy"][value="inquiry"]').check();
  await page.locator('[data-merchant-v2="m59-add-zone-trigger"]').click();
  await page.locator("#new-zone-ar").fill("مصر الجديدة");
  await page.locator("#new-zone-en").fill("Heliopolis");
  await page.locator("#new-zone-destinations").fill("Nasr City");
  await page.locator("#new-zone-destinations").press("Enter");
  await page.locator("#new-zone-fee").fill("25.00");
  await page.locator('[data-merchant-v2="m60-submit-zone"]').click();
  await expect(page.locator('[data-merchant-v2="m60-add-zone-form"] .form-error')).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await verifyComputedTheme(page, theme);
    const m = (label: string, required = 4.5) => ({ label, theme, locale: "en" as const, viewport: "390x844", required });
    await sampleMandatory(page, contrast, '[data-merchant-v2="m61-inquiry-notice"]', m("m61 inquiry notice text"));
    await sampleMandatory(page, contrast, '[data-merchant-v2="m60-add-zone-form"] .form-error', m("m60 zone conflict error"));
    await sampleMandatory(page, contrast, '[data-merchant-v2="m60-add-zone-form"] .destination-tags', m("m60 conflict input box border", 3.0), "borderColor");
  }
  const chipRemove = await page.locator("#new-zone-destinations").locator("..").locator(".destination-tag-remove").boundingBox();
  if (chipRemove) {
    touchTargets.push({
      label: "destination chip remove",
      width: Math.round(chipRemove.width),
      height: Math.round(chipRemove.height),
      ok: chipRemove.width >= 44 && chipRemove.height >= 44,
    });
  }
  // Abort zone create POST to trigger proof-only recovery banner and measure its contrast
  await page.locator("#new-zone-destinations").locator("..").locator(".destination-tag-remove").click();
  await page.locator("#new-zone-destinations").fill("Heliopolis");
  await page.locator("#new-zone-destinations").press("Enter");
  await page.route(`**/api/stores/${zoneRecStore}/zones`, async (route) => {
    if (route.request().method() === "POST") return route.abort("failed");
    return route.continue();
  });
  await page.locator('[data-merchant-v2="m60-submit-zone"]').click();
  await expect(page.locator('[data-merchant-v2="m60-create-recovery"]')).toBeVisible();
  await page.reload();
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="m60-recovery-detected"]')).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await verifyComputedTheme(page, theme);
    const m = (label: string, required = 4.5) => ({ label, theme, locale: "en" as const, viewport: "390x844", required });
    await sampleMandatory(page, contrast, '[data-merchant-v2="m60-recovery-detected"]', m("m60 recovery banner text"));
  }

  writeFileSync(
    info.outputPath("merchant-v2-payments-shipping-r1-responsive.json"),
    JSON.stringify(responsive, null, 2),
  );
  writeFileSync(
    info.outputPath("merchant-v2-payments-shipping-r1-contrast.json"),
    JSON.stringify(contrast, null, 2),
  );
  writeFileSync(
    info.outputPath("merchant-v2-payments-shipping-r1-touch-targets.json"),
    JSON.stringify(touchTargets, null, 2),
  );
  expect(responsive.every((r) => r.ok)).toBe(true);
  expect(contrast.every((c) => c.pass)).toBe(true);
  expect(touchTargets.every((t) => t.ok)).toBe(true);
});
