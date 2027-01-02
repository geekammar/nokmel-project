import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import { channelConnections, mediaAssets, memberships, stores, users } from "../../src/db/schema";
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
// Matches isolated synthetic pilot bot ID configured ONLY for the disposable catalog test server.
const SYNTHETIC_PILOT_BOT_ID = "999999000001";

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
  const target = page.locator(selector).first();
  await expect(target, `expected visible "${selector}" for ${meta.label} (${meta.locale} ${meta.theme})`).toBeVisible();
  const res = await measureContrast(page, selector, meta, "color");
  expect(res, `missing contrast result for "${selector}" (${meta.label})`).not.toBeNull();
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
  await target.scrollIntoViewIfNeeded();
  // Ensure bottom navigation does not cover scrolled target by nudging up slightly when scrolled.
  await page.evaluate(() => window.scrollBy(0, -100));
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
  await page.screenshot({
    path: info.outputPath(`${name}-${locale}-${width}x${height}-${theme}.png`),
    animations: "disabled",
  });
}

async function createFixtureStore(
  status: "active" | "suspended",
  opts: { withVerifiedBot?: boolean; botId?: string; classicCommandsReady?: boolean; owner?: string } = {},
) {
  const { withVerifiedBot = true, botId, classicCommandsReady = false, owner: targetOwner = ownerEmail } = opts;
  const storeId = await createOrderStore(status, [], targetOwner);
  const { db, close } = createDatabase(databaseUrl!);
  try {
    const [owner] = await db.select({ id: users.id }).from(users).where(eq(users.email, targetOwner));
    if (withVerifiedBot) {
      const providerBotId = botId ?? String(BigInt(`0x${storeId.slice(0, 12).replaceAll("-", "")}`));
      await db.insert(channelConnections).values({
        storeId,
        provider: "telegram",
        status: "active",
        botUsername: `mv2_set_${providerBotId.slice(-6)}_bot`,
        providerBotId,
        classicCommandsReady,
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

test("P1: M47 definite vs uncertain retry, discard invalidates retry, M51 Classic saved/Smart unsaved & M43->M44 link", async ({ page }, info) => {
  const { storeId } = await createFixtureStore("active", { withVerifiedBot: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, ownerEmail, "en");

  // Open via M44 deep link anchor
  await page.goto(`/en/app/stores/${storeId}/settings/storefront#store-support`);
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="m44-customer-support"]')).toBeVisible();
  await expect(page.locator("#store-support")).toBeVisible();

  // Fill identity, welcome, support, expand advanced, switch Classic -> Smart (unsaved!)
  await page.locator("#store-name-ar").fill("متجر التحديث الموحد");
  await page.locator("#store-name-en").fill("Unified Save Shop");
  await page.locator("#store-greeting-ar").fill("مرحبًا بكم في اختبار الحفظ");
  await page.locator("#store-greeting-en").fill("Welcome to unified save test");
  await page.locator("#store-support").fill("+201000000055");

  await page.locator(".advanced-options > summary").click();
  await page.locator("#store-locale").selectOption("en");
  // Before switching: saved preference = Classic
  await expect(page.locator('[data-merchant-v2="m51-saved-pref"]')).toContainText("Classic");
  await page.locator("#telegram-display").selectOption("smart");
  // Saved preference MUST STAY Classic until save succeeds!
  await expect(page.locator('[data-merchant-v2="m51-saved-pref"]')).toContainText("Classic");
  await expect(page.locator('[data-merchant-v2="m51-draft-effect"]')).toContainText("Smart");
  await expect(page.locator('[data-merchant-v2="m51-draft-effect"]')).toContainText(/Classic/i);
  await captureFocused(page, info, page.locator('[data-merchant-v2="m51-smart-mode"]'), "m51-classic-saved-smart-unsaved", "en", "dark");

  // M47 definite error (400 media_invalid) -> NO retry button!
  await page.route("**/api/stores/*/media", async (route) => {
    await route.fulfill({ status: 400, json: { error: { code: "media_invalid" } } });
  });
  await page.locator('input[type="file"]').setInputFiles("tests/fixtures/catalog-cover.png");
  await expect(page.locator('[data-merchant-v2="m47-upload-error"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m47-retry-upload"]')).toHaveCount(0);
  await page.unroute("**/api/stores/*/media");

  // M47 uncertain error (503 internal) -> Retry allowed with EXACT same operationKey!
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
  await expect(page.locator('[data-merchant-v2="m47-upload-uncertain"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m47-retry-upload"]')).toBeVisible();
  // Focused screenshot on M47 error + Retry button (fixes prior scrolled screenshot!)
  await captureFocused(page, info, page.locator('[data-merchant-v2="m47-cover-field"]'), "m47-upload-failed-retry", "en", "dark");

  await page.locator('[data-merchant-v2="m47-retry-upload"]').click();
  await expect(page.locator("img.media-preview")).toHaveAttribute("src", /11111111-1111-4111-8111-111111111111$/);
  await expect(page.locator('[data-merchant-v2="m47-pending-save"]')).toBeVisible();
  expect(uploadKeys).toHaveLength(2);
  expect(uploadKeys[1]).toBe(uploadKeys[0]);
  await page.unroute("**/api/stores/*/media");

  // Removing cover clears retry & shows removal not pending when never saved
  await page.locator('[data-merchant-v2="m47-remove-cover"]').click();
  await expect(page.locator("img.media-preview")).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m47-retry-upload"]')).toHaveCount(0);

  // Trigger another uncertain error, then click Discard -> retry button MUST disappear!
  await page.route("**/api/stores/*/media", async (route) => {
    await route.fulfill({ status: 503, json: { error: { code: "internal" } } });
  });
  await page.locator('input[type="file"]').setInputFiles("tests/fixtures/catalog-cover.png");
  await expect(page.locator('[data-merchant-v2="m47-retry-upload"]')).toBeVisible();
  await page.locator('[data-merchant-v2="settings-dirty-banner"] button').click();
  await expect(page.locator('[data-merchant-v2="m47-retry-upload"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m47-upload-uncertain"]')).toHaveCount(0);
  await page.unroute("**/api/stores/*/media");

  // Offline preserves inputs and disables save
  await page.context().setOffline(true);
  await expect(page.locator('[data-merchant-v2="settings-save-button"]')).toBeDisabled();
  await page.locator("#store-name-en").fill("Offline draft name");
  await expect(page.locator("#store-name-en")).toHaveValue("Offline draft name");
  await page.context().setOffline(false);
  await expect(page.locator('[data-merchant-v2="settings-save-button"]')).toBeEnabled();
});

test("P1: real PostgreSQL media integration (upload, pending-save, save, hard reload, preview, detach, isolation & real uncertain replay)", async ({ browser, page }, info) => {
  const { storeId } = await createFixtureStore("active", { withVerifiedBot: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, ownerEmail, "ar");
  await page.goto(`/ar/app/stores/${storeId}/settings/storefront`);
  await waitForHydratedForm(page);

  // 1. Before upload screenshot
  await captureFocused(page, info, page.locator('[data-merchant-v2="m47-cover-field"]'), "m47-before-upload", "ar", "dark");

  // 2. Real uncertain outcome AFTER server commits: forward real POST, verify 201, abort response to browser, then Retry!
  const realUploadKeys: string[] = [];
  let committedMediaId = "";
  let replayStatus = 0;
  let replayFlag: boolean | undefined;

  await page.route("**/api/stores/*/media", async (route) => {
    const reqBody = route.request().postDataJSON();
    realUploadKeys.push(reqBody.operationKey);
    const res = await route.fetch({ maxRetries: 0 });
    const data = await res.json();
    if (realUploadKeys.length === 1) {
      expect(res.status()).toBe(201);
      committedMediaId = data.media.id;
      expect(committedMediaId).toMatch(/^[0-9a-f-]{36}$/);
      // Simulate lost response after real DB commit!
      await route.abort("failed");
      return;
    }
    replayStatus = res.status();
    replayFlag = data.media.replayed;
    expect(data.media.id).toBe(committedMediaId);
    await route.fulfill({ response: res });
  });

  await page.locator('input[type="file"]').setInputFiles("tests/fixtures/catalog-cover.png");
  await expect(page.locator('[data-merchant-v2="m47-upload-uncertain"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m47-retry-upload"]')).toBeVisible();
  // Verify cover is NOT attached to store in PostgreSQL!
  const { db, close } = createDatabase(databaseUrl!);
  try {
    const [beforeSaveRow] = await db.select({ coverMediaId: stores.coverMediaId }).from(stores).where(eq(stores.id, storeId));
    expect(beforeSaveRow.coverMediaId).toBeNull();

    // Retry sends EXACT same operationKey -> server returns 200 replayed: true with EXACT SAME real mediaId!
    await page.locator('[data-merchant-v2="m47-retry-upload"]').click();
    await expect(page.locator('[data-merchant-v2="m47-pending-save"]')).toBeVisible();
    await expect(page.locator("img.media-preview")).toHaveAttribute("src", `/api/media/${committedMediaId}`);
    expect(realUploadKeys).toHaveLength(2);
    expect(realUploadKeys[1]).toBe(realUploadKeys[0]);
    expect(replayStatus).toBe(200);
    expect(replayFlag).toBe(true);
    await page.unroute("**/api/stores/*/media");

    // 1b. Permission matrix Case 1 — BEFORE saving settings: cover is private!
    // Owner can read (200); unauthorized user from another store cannot (403/404).
    const otherEmail = `mv2-other-${randomUUID().slice(0, 8)}@example.test`;
    const [existingOwner] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.email, ownerEmail));
    const [otherUser] = await db
      .insert(users)
      .values({ email: otherEmail, passwordHash: existingOwner.passwordHash })
      .returning({ id: users.id });
    const otherStoreId = await createOrderStore("active", [], otherEmail);
    const otherCtx = await browser.newContext();
    try {
      const otherPage = await otherCtx.newPage();
      await signIn(otherPage, otherEmail, "en");
      const otherCsrf = (await otherPage.context().cookies()).find((c) => c.name === CSRF_COOKIE)?.value;
      expect(otherCsrf).toBeTruthy();

      const [privateBeforeSave] = await db
        .select({ visibility: mediaAssets.visibility })
        .from(mediaAssets)
        .where(eq(mediaAssets.id, committedMediaId));
      expect(privateBeforeSave?.visibility).toBe("private");

      const ownerPrivateRes = await page.request.get(`/api/media/${committedMediaId}`);
      expect(ownerPrivateRes.status()).toBe(200);
      const otherPrivateRes = await otherPage.request.get(`/api/media/${committedMediaId}`);
      expect([403, 404]).toContain(otherPrivateRes.status());

      // 3. Screenshot: uploaded awaiting save (NOT "saved"!)
      await captureFocused(page, info, page.locator('[data-merchant-v2="m47-cover-field"]'), "m47-uploaded-pending-save", "ar", "dark");

      // Still null in DB before saving store settings!
      const [stillUnattached] = await db.select({ coverMediaId: stores.coverMediaId }).from(stores).where(eq(stores.id, storeId));
      expect(stillUnattached.coverMediaId).toBeNull();

      // 4. Fill required fields & Save store settings -> DB coverMediaId MUST match real mediaId!
      await page.locator("#store-greeting-ar").fill("أهلًا بكم في متجر الغلاف الحقيقي");
      await page.locator("#store-greeting-en").fill("Welcome to real cover store");
      await page.locator("#store-support").fill("+201000000088");
      await page.locator('[data-merchant-v2="settings-save-button"]').click();
      await expect(page.locator('[data-merchant-v2="settings-save-success"]')).toBeVisible();
      await expect(page.locator('[data-merchant-v2="m47-saved-attached"]')).toBeVisible();

      const [afterSaveRow] = await db.select({ coverMediaId: stores.coverMediaId }).from(stores).where(eq(stores.id, storeId));
      expect(afterSaveRow.coverMediaId).toBe(committedMediaId);
      const [publicAfterSave] = await db
        .select({ visibility: mediaAssets.visibility })
        .from(mediaAssets)
        .where(eq(mediaAssets.id, committedMediaId));
      expect(publicAfterSave?.visibility).toBe("public");
      await captureFocused(page, info, page.locator('[data-merchant-v2="m47-cover-field"]'), "m47-saved-attached", "ar", "dark");

      // 5. Hard Reload -> image still renders and loads!
      await page.reload();
      await waitForHydratedForm(page);
      const reloadedImg = page.locator("img.media-preview");
      await expect(reloadedImg).toHaveAttribute("src", `/api/media/${committedMediaId}`);
      await expect.poll(() => reloadedImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);

      // 6. Merchant Preview -> real cover image loads with 16:9 ratio!
      await page.goto(`/ar/app/stores/${storeId}/preview`);
      const previewImg = page.locator("img.storefront-cover");
      await expect(previewImg).toHaveAttribute("src", `/api/media/${committedMediaId}`);
      await expect.poll(() => previewImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);

      // 7. Permission matrix Cases 2, 3 & 5:
      // Case 2 — Attached public cover on ACTIVE store returns 200 to owner and other user (per read-media.ts contract)
      expect((await page.request.get(`/api/media/${committedMediaId}`)).status()).toBe(200);
      expect((await otherPage.request.get(`/api/media/${committedMediaId}`)).status()).toBe(200);

      // Case 3 — Cross-store attach attempt MUST be rejected (400 invalid_input on coverMediaId) with zero DB mutation!
      const [otherStoreBefore] = await db
        .select({ revision: stores.settingsRevision, coverMediaId: stores.coverMediaId })
        .from(stores)
        .where(eq(stores.id, otherStoreId));
      const crossAttachRes = await otherPage.request.post(`/api/stores/${otherStoreId}/settings`, {
        headers: { origin: new URL(otherPage.url()).origin, [CSRF_HEADER]: otherCsrf! },
        data: {
          nameAr: "متجر آخر",
          nameEn: "Other Store",
          greetingAr: "أهلًا",
          greetingEn: "Hello",
          supportPhone: "+201000000099",
          defaultLocale: "en",
          currency: "EGP",
          coverMediaId: committedMediaId,
          expectedRevision: otherStoreBefore.revision,
          operationKey: randomUUID(),
        },
      });
      expect(crossAttachRes.status()).toBe(400);
      const crossAttachBody = await crossAttachRes.json();
      expect(crossAttachBody.error?.code).toBe("invalid_input");
      expect(crossAttachBody.error?.field).toBe("coverMediaId");
      const [otherStoreAfter] = await db.select({ coverMediaId: stores.coverMediaId }).from(stores).where(eq(stores.id, otherStoreId));
      expect(otherStoreAfter.coverMediaId).toBeNull();
      const [origStoreStillIntact] = await db.select({ coverMediaId: stores.coverMediaId }).from(stores).where(eq(stores.id, storeId));
      expect(origStoreStillIntact.coverMediaId).toBe(committedMediaId);
      expect(otherUser.id).toBeTruthy();

      // Case 5 — Public cover on SUSPENDED store falls back to workspace read authorization!
      await db.update(stores).set({ status: "suspended" }).where(eq(stores.id, storeId));
      try {
        expect((await page.request.get(`/api/media/${committedMediaId}`)).status()).toBe(200);
        const suspendedOtherRes = await otherPage.request.get(`/api/media/${committedMediaId}`);
        expect([403, 404]).toContain(suspendedOtherRes.status());
      } finally {
        await db.update(stores).set({ status: "active" }).where(eq(stores.id, storeId));
      }

      // 8. Remove cover -> pending-save notice -> still attached in DB -> Save -> detached while media_assets row STILL exists!
      await page.goto(`/ar/app/stores/${storeId}/settings/storefront`);
      await waitForHydratedForm(page);
      await page.locator('[data-merchant-v2="m47-remove-cover"]').click();
      await expect(page.locator('[data-merchant-v2="m47-removal-pending"]')).toBeVisible();
      await captureFocused(page, info, page.locator('[data-merchant-v2="m47-cover-field"]'), "m47-removal-pending", "ar", "dark");
      const [beforeDetachRow] = await db.select({ coverMediaId: stores.coverMediaId }).from(stores).where(eq(stores.id, storeId));
      expect(beforeDetachRow.coverMediaId).toBe(committedMediaId);

      await page.locator('[data-merchant-v2="settings-save-button"]').click();
      await expect(page.locator('[data-merchant-v2="m47-detached-saved"]')).toBeVisible();
      const [afterDetachRow] = await db.select({ coverMediaId: stores.coverMediaId }).from(stores).where(eq(stores.id, storeId));
      expect(afterDetachRow.coverMediaId).toBeNull();

      // Case 4 — Detached cover reverts to private; row remains in media_assets; unauthorized user rejected again!
      const [assetAfterDetach] = await db
        .select({ id: mediaAssets.id, visibility: mediaAssets.visibility })
        .from(mediaAssets)
        .where(eq(mediaAssets.id, committedMediaId));
      expect(assetAfterDetach?.id).toBe(committedMediaId);
      expect(assetAfterDetach?.visibility).toBe("private");
      expect((await page.request.get(`/api/media/${committedMediaId}`)).status()).toBe(200);
      const otherAfterDetachRes = await otherPage.request.get(`/api/media/${committedMediaId}`);
      expect([403, 404]).toContain(otherAfterDetachRes.status());
    } finally {
      await otherCtx.close();
    }
  } finally {
    await close();
  }
});

test("P1: Save Integrity (Scenarios A, B, D), M51 Eligible / Recovery-Not-Ready / Fallback & M53 Reset Sheet", async ({ browser, page }, info) => {
  const { storeId } = await createFixtureStore("active", {
    withVerifiedBot: true,
    botId: SYNTHETIC_PILOT_BOT_ID,
    classicCommandsReady: false,
  });

  // Scenario A: Seed full non-default settings in DB, edit ONLY greetingEn, prove zero fields lost!
  const { db, close } = createDatabase(databaseUrl!);
  try {
    await db
      .update(stores)
      .set({
        nameAr: "متجر السيناريو أ",
        nameEn: "Scenario A Shop",
        greetingAr: "ترحيب أ محفوظ",
        greetingEn: "Scenario A greeting before",
        supportPhone: "+201000000066",
        defaultLocale: "en",
        categoryLayout: "expanded",
        telegramStorefrontMode: "smart",
        inquiryRecipient: "notification",
        hiddenStorefrontEntries: ["offers"],
        storefrontOrder: ["products", "categories", "cart", "offers", "contact", "search", "orders", "locale"],
        storefrontLabelOverrides: { ar: { cart: "عربتي" }, en: { cart: "Basket" } },
      })
      .where(eq(stores.id, storeId));

    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, ownerEmail, "en");
    await page.goto(`/en/app/stores/${storeId}/settings/storefront`);
    await waitForHydratedForm(page);

    // M51 with pilot bot + recoveryReady=false -> MUST show Classic badge & recovery-not-ready reason!
    await page.locator(".advanced-options > summary").click();
    await expect(page.locator('[data-merchant-v2="m51-saved-pref"]')).toContainText("Smart");
    await expect(page.locator('[data-merchant-v2="m51-status-badge"]')).toContainText("Classic display");
    await expect(page.locator('[data-merchant-v2="m51-fallback-reason"]')).toContainText(/recovery commands/i);
    await captureFocused(page, info, page.locator('[data-merchant-v2="m51-smart-mode"]'), "m51-recovery-not-ready", "en", "dark");

    // Change ONLY greetingEn, save, hard reload -> ALL non-default fields remain intact!
    await page.locator("#store-greeting-en").fill("Scenario A greeting AFTER");
    await page.locator('[data-merchant-v2="settings-save-button"]').click();
    await expect(page.locator('[data-merchant-v2="settings-save-success"]')).toBeVisible();

    const [savedA] = await db.select().from(stores).where(eq(stores.id, storeId));
    expect(savedA.greetingEn).toBe("Scenario A greeting AFTER");
    expect(savedA.nameAr).toBe("متجر السيناريو أ");
    expect(savedA.nameEn).toBe("Scenario A Shop");
    expect(savedA.greetingAr).toBe("ترحيب أ محفوظ");
    expect(savedA.supportPhone).toBe("+201000000066");
    expect(savedA.defaultLocale).toBe("en");
    expect(savedA.categoryLayout).toBe("expanded");
    expect(savedA.telegramStorefrontMode).toBe("smart");
    expect(savedA.inquiryRecipient).toBe("notification");
    expect(savedA.hiddenStorefrontEntries).toEqual(["offers"]);
    expect(savedA.storefrontOrder).toEqual(["products", "categories", "cart", "offers", "contact", "search", "orders", "locale"]);
    expect(savedA.storefrontLabelOverrides).toEqual({ ar: { cart: "عربتي" }, en: { cart: "Basket" } });

    // Flip classicCommandsReady = true -> M51 becomes REALLY Smart eligible via storefrontPresentation!
    await db
      .update(channelConnections)
      .set({ classicCommandsReady: true })
      .where(eq(channelConnections.storeId, storeId));
    await page.reload();
    await waitForHydratedForm(page);
    await page.locator(".advanced-options > summary").click();
    await expect(page.locator('[data-merchant-v2="m51-status-badge"]')).toContainText("Smart eligible");
    await expect(page.locator('[data-merchant-v2="m51-buyer-classic-note"]')).toBeVisible();
    await captureFocused(page, info, page.locator('[data-merchant-v2="m51-smart-mode"]'), "m51-smart-eligible", "en", "dark");

    // Capture M53 Reset All BottomSheet confirmation!
    await page.locator('[data-merchant-v2="m53-reset-all-btn"]').click();
    await expect(page.locator('[data-merchant-v2="m53-reset-all-confirm"]')).toBeVisible();
    await capture(page, info, "m53-reset-confirmation", "en", "dark", 390, 844);
    await page.locator('[data-merchant-v2="m53-reset-all-cancel"]').click();

    // Scenario D: Navigation preserves unsaved draft (Settings -> Preview -> Settings -> Hub -> Settings)
    await page.locator("#store-name-en").fill("Scenario D Unsaved");
    await page.locator(`a[href="/en/app/stores/${storeId}/preview"]`).first().click();
    await expect(page).toHaveURL(`/en/app/stores/${storeId}/preview`);
    await page.goBack();
    await waitForHydratedForm(page);
    await expect(page.locator("#store-name-en")).toHaveValue("Scenario D Unsaved");

    // Scenario B: Concurrent update in two independent tabs -> 409 protects newer revision!
    const ctx2 = await browser.newContext();
    try {
      await ctx2.addInitScript(() => localStorage.setItem("nokmel-merchant-appearance", "system"));
      const page2 = await ctx2.newPage();
      await page2.setViewportSize({ width: 390, height: 844 });
      await signIn(page2, ownerEmail, "en");
      await page2.goto(`/en/app/stores/${storeId}/settings/storefront`);
      await waitForHydratedForm(page2);

      // Page 1 saves first
      await page.locator("#store-name-en").fill("Tab 1 Winner");
      await page.locator('[data-merchant-v2="settings-save-button"]').click();
      await expect(page.locator('[data-merchant-v2="settings-save-success"]')).toBeVisible();

      // Bring the second document forward before waiting for visual animation frames.
      await page2.bringToFront();
      // Page 2 tries saving stale revision -> MUST NOT overwrite Tab 1 Winner!
      const postKeys: string[] = [];
      page2.on("request", (req) => {
        if (req.method() === "POST" && req.url().endsWith("/settings")) {
          postKeys.push(req.postDataJSON().operationKey);
        }
      });
      await page2.locator("#store-name-en").fill("Tab 2 Stale");
      await page2.locator('[data-merchant-v2="settings-save-button"]').click();
      await expect(page2.getByRole("alert").filter({ hasText: /latest saved version/i })).toBeVisible();
      await expect(page2.locator('[data-merchant-v2="settings-save-button"]')).toBeDisabled();
      expect(postKeys).toHaveLength(1);
      // Avoid awaiting unbounded animation promises in the second browser context.
      // Keep the same real conflict assertion, computed theme, geometry and screenshot.
      await test.step("Capture concurrent revision conflict", async () => {
        await page2.emulateMedia({ colorScheme: "dark" });
        await expect(page2.locator("body")).toHaveCSS("background-color", "rgb(18, 26, 41)");
        await page2.locator('[data-merchant-v2="settings-save-button"]').scrollIntoViewIfNeeded();
        await expect.poll(() => page2.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        await page2.screenshot({ path: info.outputPath("concurrent-revision-error-en-390x844-dark.png"), animations: "disabled", timeout: 15_000 });
      });

      const [afterConflict] = await db.select({ nameEn: stores.nameEn }).from(stores).where(eq(stores.id, storeId));
      expect(afterConflict.nameEn).toBe("Tab 1 Winner");
      await page2.close();
    } finally {
      await ctx2.close();
    }
    await page.bringToFront();

    // Uncertain save recovery screenshot (commit succeeded, response lost)
    await page.route(`**/api/stores/${storeId}/settings`, async (route) => {
      if (route.request().method() === "POST") {
        const res = await route.fetch({ maxRetries: 0 });
        expect(res.status()).toBe(200);
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    await page.locator("#store-greeting-en").fill("Uncertain outcome test");
    await page.locator('[data-merchant-v2="settings-save-button"]').click();
    await expect(page.getByRole("alert").filter({ hasText: /wasn’t confirmed/i })).toBeVisible();
    await captureFocused(page, info, page.locator('[data-merchant-v2="settings-save-button"]'), "uncertain-save-recovery", "en", "dark");
    await page.unroute(`**/api/stores/${storeId}/settings`);
  } finally {
    await close();
  }
});

test("captures full Settings Hub, M44-M54 visual matrix, expanded WCAG contrast JSON, responsive JSON, viewer/suspended & system theme", async ({ page }, info) => {
  const { storeId } = await createFixtureStore("active", { withVerifiedBot: true });
  const { storeId: suspendedStoreId } = await createFixtureStore("suspended", { withVerifiedBot: false });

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
        inventoryTrackingEnabled: false,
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
    // Open first M53 label row so inputs are visible for contrast checks
    await page.locator(".storefront-label-row > summary").first().click();

    await page.setViewportSize({ width: 390, height: 844 });
    for (const theme of ["light", "dark"] as const) {
      await verifyComputedTheme(page, theme);
      await sampleMandatory(page, contrastMandatory, "#store-name-ar", { label: "m46 name input", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, "#store-support", { label: "m44 support input", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m47-upload-trigger"]', { label: "m47 upload trigger", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m51-saved-pref"] dd', { label: "m51 saved pref", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m51-status-badge"] > span', { label: "m51 status badge", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m51-fallback-reason"]', { label: "m51 fallback reason", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, ".storefront-order-row:nth-child(2) button:first-of-type", { label: "m52 reorder btn", theme, locale, viewport: "390x844", required: 3.0 });
      await sampleMandatory(page, contrastMandatory, ".storefront-order-row:first-child label span", { label: "m52 required label", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, ".storefront-label-row input", { label: "m53 text input", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="settings-save-button"]', { label: "settings save btn", theme, locale, viewport: "390x844", required: 4.5 });
    }
    await captureFocused(page, info, page.locator('[data-merchant-v2="m51-smart-mode"]'), "m51-smart-fallback", locale, "dark");

    // 3. M50 Sales Process & Inventory (tracking off -> check box to reveal review confirm!)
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

    // Reveal M50 inventory review confirmation checkbox so contrast JSON covers it!
    const trackingToggle = page.locator('[data-merchant-v2="m50-sales-process-form"] input[type="checkbox"]').nth(1);
    await trackingToggle.check();
    await expect(page.locator('[data-merchant-v2="m50-inventory-review-confirm"]')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    for (const theme of ["light", "dark"] as const) {
      await verifyComputedTheme(page, theme);
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m50-fulfillment-method"]', { label: "m50 fulfillment chip", theme, locale, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m50-inventory-review-confirm"] span', { label: "m50 inventory review confirm", theme, locale, viewport: "390x844", required: 4.5 });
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
    await page.setViewportSize({ width: 390, height: 844 });
    for (const theme of ["light", "dark"] as const) {
      await verifyComputedTheme(page, theme);
      await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m48-store-preview"] h1, [data-merchant-v2="m48-store-preview"] h2', { label: "m48 preview heading", theme, locale, viewport: "390x844", required: 4.5 });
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

  // Viewer & Suspended checks (including M47 upload disabled!)
  await page.context().clearCookies();
  await signIn(page, viewerEmail, "ar");
  await page.goto(`/ar/app/stores/${storeId}/settings/storefront`);
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="settings-save-button"]')).toBeDisabled();
  await expect(page.locator('[data-merchant-v2="m47-cover-field"] input[type="file"]')).toBeDisabled();
  await capture(page, info, "storefront-viewer", "ar", "dark", 390, 844);

  await page.context().clearCookies();
  await signIn(page, ownerEmail, "ar");
  await page.goto(`/ar/app/stores/${suspendedStoreId}/settings/storefront`);
  await waitForHydratedForm(page);
  await expect(page.locator('[data-merchant-v2="settings-save-button"]')).toBeDisabled();
  await expect(page.locator('[data-merchant-v2="m47-cover-field"] input[type="file"]')).toBeDisabled();
  await capture(page, info, "storefront-suspended", "ar", "dark", 390, 844);

  // Hard assertions preventing empty reports
  expect(contrastMandatory.length).toBeGreaterThanOrEqual(72);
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

test("M52 touch drag, keyboard and tap ordering share the existing save contract", async ({ page }, info) => {
  const { storeId } = await createFixtureStore("active");
  const initial = ["products", "cart", "offers", "categories", "contact", "search", "orders", "locale"];
  const { db, close } = createDatabase(databaseUrl!);
  try {
    // This test exercises the full settings save contract, which requires both greetings.
    const greetingAr = "أهلًا بكم في متجر الاختبار";
    const greetingEn = "Welcome to the test store";
    await db.update(stores).set({ storefrontOrder: initial, supportPhone: "+201000000066", greetingAr, greetingEn }).where(eq(stores.id, storeId));
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, ownerEmail, "en");
    await page.goto(`/en/app/stores/${storeId}/settings/storefront`);
    await waitForHydratedForm(page);
    await page.locator(".advanced-options > summary").click();
    const list = page.locator('[data-merchant-v2="storefront-reorder-list"]');
    const rows = list.locator("[data-storefront-entry]");
    const order = () => rows.evaluateAll((elements) => elements.map((element) => element.getAttribute("data-storefront-entry")));
    const row = (entry: string) => list.locator(`[data-storefront-entry="${entry}"]`);
    const handle = (entry: string) => row(entry).locator('[data-merchant-v2="storefront-drag-handle"]');
    await expect.poll(order).toEqual(initial);
    await expect(row("products").getByRole("checkbox")).toBeDisabled();
    await expect(row("cart").getByRole("checkbox")).toBeDisabled();

    // Genuine browser touch pointer events; drop Offers over Cart.
    await row("cart").evaluate((element) => element.scrollIntoView({ block: "center" }));
    const from = await handle("offers").boundingBox();
    const to = await handle("cart").boundingBox();
    expect(from).not.toBeNull();
    expect(to).not.toBeNull();
    const session = await page.context().newCDPSession(page);
    try {
      await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
      const x = from!.x + from!.width / 2;
      const y = from!.y + from!.height / 2;
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: (y + to!.y + to!.height / 2) / 2 }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: to!.y + to!.height / 2 }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally {
      await session.send("Emulation.setTouchEmulationEnabled", { enabled: false });
      await session.detach();
    }
    await expect.poll(order).toEqual(["products", "offers", "cart", "categories", "contact", "search", "orders", "locale"]);

    // Keyboard change and explicit tap/select alternative.
    await handle("offers").focus();
    await handle("offers").press("ArrowUp");
    await expect.poll(order).toEqual(["offers", "products", "cart", "categories", "contact", "search", "orders", "locale"]);
    await handle("categories").press("Enter");
    const position = row("categories").getByRole("combobox", { name: "Move to position" });
    await expect(position).toHaveValue("4");
    await position.selectOption({ label: "2" });
    const finalOrder = ["offers", "categories", "products", "cart", "contact", "search", "orders", "locale"];
    await expect.poll(order).toEqual(finalOrder);
    await row("offers").getByRole("checkbox").uncheck();
    await expect(row("products").getByRole("checkbox")).toBeChecked();
    await expect(row("cart").getByRole("checkbox")).toBeChecked();

    // Nothing persists until explicit Save; then verify database, reload and RTL.
    const [before] = await db.select({ order: stores.storefrontOrder }).from(stores).where(eq(stores.id, storeId));
    expect(before.order).toEqual(initial);
    const save = page.waitForResponse((response) => response.url().endsWith(`/api/stores/${storeId}/settings`) && response.request().method() === "POST");
    await page.locator('[data-merchant-v2="settings-save-button"]').click();
    expect((await save).status()).toBe(200);
    await expect(page.locator('[data-merchant-v2="settings-save-success"]')).toBeVisible();
    await expect.poll(async () => {
      const [saved] = await db.select({ order: stores.storefrontOrder, hidden: stores.hiddenStorefrontEntries, greetingAr: stores.greetingAr, greetingEn: stores.greetingEn }).from(stores).where(eq(stores.id, storeId));
      return { order: saved.order, hidden: saved.hidden.includes("offers"), greetingAr: saved.greetingAr, greetingEn: saved.greetingEn };
    }).toEqual({ order: finalOrder, hidden: true, greetingAr, greetingEn });
    await page.goto(`/ar/app/stores/${storeId}/settings/storefront`);
    await waitForHydratedForm(page);
    await page.locator(".advanced-options > summary").click();
    await expect.poll(order).toEqual(finalOrder);
    await expect(row("offers").getByRole("checkbox")).not.toBeChecked();
    await verifyComputedTheme(page, "dark");
    await row("cart").evaluate((element) => element.scrollIntoView({ block: "center" }));
    await page.screenshot({ path: info.outputPath("m52-drag-reorder-ar-390x844-dark.png"), animations: "disabled" });
  } finally {
    await close();
  }
});

test("text presets are previewed locally, respect manual labels and save through the real settings contract", async ({ page }, info) => {
  const { storeId } = await createFixtureStore("active");
  const { db, close } = createDatabase(databaseUrl!);
  try {
    await db.update(stores).set({
      nameAr: "متجر القوالب", nameEn: "Preset fixture",
      greetingAr: "أهلًا بكم", greetingEn: "Welcome",
      supportPhone: "+201000000066",
      // Preserve a deliberately non-default, already canonical menu on preset save.
      // An empty persisted menu is normalized by the existing settings contract.
      storefrontOrder: ["products", "categories", "offers", "search", "cart", "orders", "contact", "locale"],
      hiddenStorefrontEntries: ["offers"],
      storefrontLabelOverrides: { en: { browse: "My custom shop" } },
    }).where(eq(stores.id, storeId));
    const [before] = await db.select().from(stores).where(eq(stores.id, storeId));
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, ownerEmail, "en");
    await page.goto(`/en/app/stores/${storeId}/settings/storefront?customize=labels#storefront-labels-title`);
    await waitForHydratedForm(page);
    const editor = page.locator('[data-merchant-v2="m53-labels-editor"]');
    const course = editor.locator('[data-storefront-preset="courses"]');
    await expect(course).toBeVisible();
    let posts = 0;
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith(`/api/stores/${storeId}/settings`)) posts += 1;
    });
    await course.click();
    await page.locator('[data-merchant-v2="preset-replace-cancel"]').click();
    await expect(editor.locator(".telegram-preview")).toContainText("My custom shop");
    await course.click();
    await page.locator('[data-merchant-v2="preset-replace-confirm"]').click();
    await expect(course).toHaveAttribute("aria-pressed", "true");
    await expect(editor.locator(".telegram-preview")).toContainText("All courses");
    await editor.locator(".storefront-label-preview").getByRole("button", { name: "العربية", exact: true }).click();
    await expect(editor.locator(".telegram-preview")).toContainText("كل الدورات");
    await editor.locator(".storefront-label-preview").getByRole("button", { name: "Product", exact: true }).click();
    await expect(editor.locator(".telegram-preview")).toContainText("أضف الدورة للسلة");
    expect(posts).toBe(0);
    const [unsaved] = await db.select().from(stores).where(eq(stores.id, storeId));
    expect(unsaved.storefrontLabelOverrides).toEqual(before.storefrontLabelOverrides);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await captureFocused(page, info, course, "storefront-preset-courses", "en", "dark");
    const response = page.waitForResponse((r) => r.url().endsWith(`/api/stores/${storeId}/settings`) && r.request().method() === "POST");
    await page.locator('[data-merchant-v2="quick-label-save"]').click();
    expect((await response).status()).toBe(200);
    await expect(page.locator('[data-merchant-v2="settings-save-success"]')).toBeVisible();
    expect(posts).toBe(1);
    const [saved] = await db.select().from(stores).where(eq(stores.id, storeId));
    expect(saved.storefrontLabelOverrides?.ar?.browse).toBe("كل الدورات");
    expect(saved.storefrontLabelOverrides?.en?.browse).toBe("All courses");
    expect(saved.storefrontOrder).toEqual(before.storefrontOrder);
    expect(saved.hiddenStorefrontEntries).toEqual(before.hiddenStorefrontEntries);
    expect(saved.greetingEn).toBe(before.greetingEn);
    await page.goto(`/ar/app/stores/${storeId}/settings/storefront?customize=labels#storefront-labels-title`);
    await waitForHydratedForm(page);
    await expect(course).toHaveAttribute("aria-pressed", "true");
    await expect(editor.locator(".telegram-preview")).toContainText("كل الدورات");
    await captureFocused(page, info, course, "storefront-preset-courses", "ar", "light", 320, 640);
  } finally {
    await close();
  }
});
