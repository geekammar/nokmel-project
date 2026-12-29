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

test("P1: M55/M56/M72 payments policy matrix, cross-panel revision independence & DB round-trip", async ({
  page,
}, info) => {
  const storeId = await createFixtureStore("active");
  const paymentsPath = `/en/app/stores/${storeId}/settings/payments`;

  await signIn(page, ownerEmail, "en");
  await page.goto(paymentsPath);
  await waitForHydratedForm(page);

  // 1) Initial delivery: COD enabled, wallet disabled (summary shown)
  await expect(page.locator('[data-merchant-v2="m55-cod-form"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m55-eligibility-state"]')).toContainText("Available at checkout");
  await expect(page.locator('[data-merchant-v2="m56-summary"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m72-checkout-blocked"]')).toHaveCount(0);

  await captureFocused(page, info, page.locator('[data-merchant-v2="m55-cod-form"]'), "m55-cod-delivery", "en", "light");
  await captureFocused(page, info, page.locator('[data-merchant-v2="m56-wallet-form"]'), "m56-wallet-summary", "en", "dark");

  // 2) Cross-panel revision independence: save wallet while COD stays at its own revision
  await page.locator('[data-merchant-v2="m56-activate-button"]').click();
  await page.locator("#wallet-recipient-name").fill("Fixture Merchant");
  await page.locator("#wallet-recipient-phone").fill("01000000011");
  await page.locator("#wallet-instructions-ar").fill("تحويل تجريبي");
  await page.locator("#wallet-instructions-en").fill("Synthetic transfer note");
  await page.locator("#wallet-expiry").fill("36");
  await page.locator('[data-merchant-v2="m56-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="m56-saved"]')).toBeVisible();

  await captureFocused(page, info, page.locator('[data-merchant-v2="m56-wallet-form"]'), "m56-wallet-ready", "en", "light");

  const afterWallet = await withDb(async (db) => {
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
    const [wallet] = await db.select().from(manualWalletSettings).where(eq(manualWalletSettings.storeId, storeId));
    return { store, wallet };
  });
  expect(afterWallet.wallet.enabled).toBe(true);
  expect(afterWallet.wallet.expiryHours).toBe(36);
  expect(afterWallet.wallet.recipientName).toBe("Fixture Merchant");
  expect(afterWallet.wallet.revision).toBe(1);

  // COD still saves cleanly using its untouched stores.settingsRevision!
  const codRevisionBefore = afterWallet.store.settingsRevision;
  await page.locator('[data-merchant-v2="m55-cod-form"] input[type="checkbox"]').uncheck();
  await page.locator('[data-merchant-v2="m55-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="m55-saved"]')).toBeVisible();

  const afterCod = await withDb(async (db) => {
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
    const [wallet] = await db.select().from(manualWalletSettings).where(eq(manualWalletSettings.storeId, storeId));
    return { store, wallet };
  });
  expect(afterCod.store.cashOnDeliveryEnabled).toBe(false);
  expect(afterCod.store.settingsRevision).toBe(codRevisionBefore + 1);
  // Wallet revision and fields untouched by COD write
  expect(afterCod.wallet.revision).toBe(1);
  expect(afterCod.wallet.recipientPhone).toBe("01000000011");

  // 3) Disable wallet too -> M72 Checkout Blocked appears from server loadCheckoutPolicy!
  await page.locator('[data-merchant-v2="m56-wallet-form"] input[type="checkbox"]').uncheck();
  await page.locator('[data-merchant-v2="m56-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="m56-saved"]')).toBeVisible();
  await page.reload();
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="m72-checkout-blocked"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m72-checkout-blocked"]')).toHaveAttribute(
    "data-reasons",
    "no_payment_methods",
  );
  await captureFocused(page, info, page.locator('[data-merchant-v2="m72-checkout-blocked"]'), "m72-no-payment-methods", "en", "dark");

  // 4) Switch DB to pickup + COD saved enabled + wallet incomplete -> COD ineligible & M72 pickup_wallet_incomplete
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
  await expect(page.locator('[data-merchant-v2="m56-wallet-form"]')).toContainText("بيانات غير مكتملة");

  await captureFocused(page, info, page.locator('[data-merchant-v2="m55-pickup-ineligible"]'), "m55-cod-pickup-ineligible", "ar", "dark");
  await captureFocused(page, info, page.locator('[data-merchant-v2="m56-wallet-form"]'), "m56-wallet-incomplete", "ar", "light");
});

test("P1: M57–M62 delivery pricing, Arabic digits, delivery→pickup→delivery preservation, zones & conflicts", async ({
  page,
}, info) => {
  const storeId = await createFixtureStore("active");
  // Enable wallet so pickup switch succeeds in PostgreSQL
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
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
    const zones = await db.select().from(storeShippingZones).where(eq(storeShippingZones.storeId, storeId));
    return { store, zones };
  });
  const flatRateZone = fixedRow.zones.find((z) => z.flatRate);
  expect(flatRateZone?.feeMinor).toBe(1250);

  // 2) Switch to Area mode + other area inquiry (conversations disabled notice)
  await page.locator('input[name="pricing-mode"][value="area"]').check();
  await page.locator(".shipping-other-area > summary").click();
  await page.locator('input[name="other-area-policy"][value="inquiry"]').check();
  await expect(page.locator('[data-merchant-v2="m61-conversations-disabled"]')).toBeVisible();
  await page.locator('[data-merchant-v2="shipping-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="shipping-saved"]')).toBeVisible();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m61-other-area"]'), "m61-other-area-inquiry", "ar", "dark");

  // 3) Create two independent zones with the EXACT same fee (25.00 EGP) + test conflict error
  await page.locator('[data-merchant-v2="m59-add-zone-trigger"]').click();
  await page.locator("#new-zone-ar").fill("القاهرة");
  await page.locator("#new-zone-en").fill("Cairo");
  await page.locator("#new-zone-destinations").fill("المعادي");
  await page.locator("#new-zone-destinations").press("Enter");
  await page.locator("#new-zone-fee").fill("25.00");
  await page.locator('[data-merchant-v2="m60-submit-zone"]').click();
  await expect(page.locator('[data-merchant-v2="m59-zone-row"]')).toHaveCount(1);

  // Duplicate destination should fail with 409 and focus #new-zone-destinations
  await page.locator("#new-zone-ar").fill("الجيزة");
  await page.locator("#new-zone-en").fill("Giza");
  await page.locator("#new-zone-destinations").fill("المعادي");
  await page.locator("#new-zone-destinations").press("Enter");
  await page.locator("#new-zone-fee").fill("25.00");
  await page.locator('[data-merchant-v2="m60-submit-zone"]').click();
  await expect(page.locator('[data-merchant-v2="m60-add-zone-form"] .form-error')).toBeVisible();
  await expect(page.locator("#new-zone-destinations")).toBeFocused();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m60-add-zone-form"]'), "m60-zone-conflict", "ar", "light");

  // Resolve conflict with distinct destination, keep identical 25.00 fee
  await page.locator("#new-zone-destinations").locator("..").locator(".destination-tag-remove").click();
  await page.locator("#new-zone-destinations").fill("الدقي");
  await page.locator("#new-zone-destinations").press("Enter");
  await page.locator('[data-merchant-v2="m60-submit-zone"]').click();
  await expect(page.locator('[data-merchant-v2="m59-zone-row"]')).toHaveCount(2);
  await captureFocused(page, info, page.locator('[data-merchant-v2="m59-groups-section"]'), "m59-zones-list", "ar", "dark");

  // 4) delivery -> pickup -> delivery preserves both zones AND pickup instructions
  await page.locator('input[name="fulfillment-method"][value="pickup"]').check();
  await page.locator("#pickup-instructions-ar").fill("الاستلام من الفرع الرئيسي");
  await page.locator("#pickup-instructions-en").fill("Pick up at the main branch");
  await page.locator("#pickup-name-requirement").selectOption("optional");
  await page.locator("#pickup-phone-requirement").selectOption("hidden");
  await page.locator('[data-merchant-v2="shipping-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="shipping-saved"]')).toBeVisible();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m62-pickup-section"]'), "m62-pickup-settings", "ar", "dark");

  await page.locator('input[name="fulfillment-method"][value="delivery"]').check();
  await page.locator('[data-merchant-v2="shipping-save-button"]').click();
  await expect(page.locator('[data-merchant-v2="shipping-saved"]')).toBeVisible();

  const preserved = await withDb(async (db) => {
    const [store] = await db.select().from(stores).where(eq(stores.id, storeId));
    const zones = await db
      .select()
      .from(storeShippingZones)
      .where(eq(storeShippingZones.storeId, storeId));
    return { store, zones: zones.filter((z) => !z.flatRate) };
  });
  expect(preserved.store.fulfillmentMethod).toBe("delivery");
  expect(preserved.store.pickupInstructionsAr).toBe("الاستلام من الفرع الرئيسي");
  expect(preserved.store.pickupInstructionsEn).toBe("Pick up at the main branch");
  expect(preserved.store.pickupCustomerNameRequirement).toBe("optional");
  expect(preserved.store.pickupCustomerPhoneRequirement).toBe("hidden");
  expect(preserved.store.otherAreaShippingFeeMinor).toBeNull();
  expect(preserved.zones).toHaveLength(2);
  expect(preserved.zones.every((z) => z.feeMinor === 2500)).toBe(true);

  // 5) Unconfigured/broken default pointer (pricingMode === null) fails closed as M72
  await withDb(async (db) => {
    const disabledId = preserved.zones[0].id;
    await db
      .update(storeShippingZones)
      .set({ enabled: false })
      .where(eq(storeShippingZones.id, disabledId));
    await db
      .update(stores)
      .set({ telegramDefaultZoneId: disabledId })
      .where(eq(stores.id, storeId));
  });
  await page.reload();
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="m58-unconfigured"]')).toBeVisible();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m58-unconfigured"]'), "m58-unconfigured-null", "ar", "light");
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

  // Viewer cannot mutate payments or shipping on storeA
  await signIn(page, viewerEmail, "en");
  await page.goto(`/en/app/stores/${storeA}/settings/payments`);
  await expect(page.locator('[data-merchant-v2="m55-cod-form"] input[type="checkbox"]')).toBeDisabled();
  await expect(page.locator('[data-merchant-v2="m55-save-button"]')).toHaveCount(0);

  await page.goto(`/en/app/stores/${storeA}/settings/shipping`);
  await expect(page.locator('[data-merchant-v2="shipping-save-button"]')).toBeDisabled();

  // Cross-store API isolation: viewer of storeA cannot access storeB zones/wallet
  const csrf = (await page.context().cookies()).find((c) => c.name === CSRF_COOKIE)!.value;
  const origin = new URL(page.url()).origin;
  const crossGet = await page.request.get(`/api/stores/${storeB}/wallet`);
  expect([403, 404]).toContain(crossGet.status());
  const crossPost = await page.request.post(`/api/stores/${storeB}/cash-on-delivery`, {
    headers: { origin, [CSRF_HEADER]: csrf },
    data: { enabled: false, expectedRevision: 0, operationKey: randomUUID() },
  });
  expect([403, 404]).toContain(crossPost.status());

  // Suspended store owner sees read-only on both pages
  await signIn(page, otherEmail, "en");
  await page.goto(`/en/app/stores/${storeB}/settings/payments`);
  await expect(page.locator('[data-merchant-v2="m55-cod-form"] input[type="checkbox"]')).toBeDisabled();
  await page.goto(`/en/app/stores/${storeB}/settings/shipping`);
  await expect(page.locator('[data-merchant-v2="shipping-save-button"]')).toBeDisabled();
});

test("P2: responsive matrix (320/360/390/412/1440) & WCAG 2.2 AA contrast JSON", async ({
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
        }

        // Sample contrast at 390x844
        await page.setViewportSize({ width: 390, height: 844 });
        await verifyComputedTheme(page, theme);

        if (route === "payments") {
          const m = (label: string, required = 4.5) => ({
            label,
            theme,
            locale,
            viewport: "390x844",
            required,
          });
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
          const m = (label: string, required = 4.5) => ({
            label,
            theme,
            locale,
            viewport: "390x844",
            required,
          });
          await sampleMandatory(page, contrast, '[data-merchant-v2="m72-checkout-blocked"] h2', m("shipping m72 title"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m72-fix-payments"]', m("shipping m72 fix link"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m57-fulfillment-section"] legend', m("m57 legend"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m58-pricing-section"] h2', m("m58 heading"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m59-groups-section"] h2', m("m59 heading"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="m59-add-zone-trigger"]', m("m59 add btn"));
          await sampleMandatory(page, contrast, '[data-merchant-v2="shipping-save-button"]', m("shipping save btn"));
          // Non-text control boundary contrast (WCAG 2.2 AA >= 3.0)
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

  writeFileSync(
    info.outputPath("merchant-v2-payments-shipping-responsive.json"),
    JSON.stringify(responsive, null, 2),
  );
  writeFileSync(
    info.outputPath("merchant-v2-payments-shipping-contrast.json"),
    JSON.stringify(contrast, null, 2),
  );
  expect(responsive.every((r) => r.ok)).toBe(true);
  expect(contrast.every((c) => c.pass)).toBe(true);
});
