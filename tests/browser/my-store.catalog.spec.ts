import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  categories, channelConnections, inventory, memberships, notificationBots, products,
  productSkus, stores, storeShippingZones, users,
} from "../../src/db/schema";
import { channelCopy } from "../../src/i18n/channel";
import { dashboardCopy } from "../../src/i18n/dashboard";
import { myStoreCopy } from "../../src/i18n/my-store";
import { notificationsCopy } from "../../src/i18n/notifications";
import { paymentsCopy } from "../../src/i18n/payments";
import { salesProcessCopy } from "../../src/i18n/sales-process";
import { shippingFulfillmentCopy } from "../../src/i18n/shipping-fulfillment";
import { CSRF_COOKIE, CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { appearanceStorageKey } from "../../src/ui/appearance-preference";
import { createOrderStore, SETTINGS_FIXTURE_OWNER_EMAIL } from "./fixtures/merchant-order-store";

const databaseUrl = process.env.E2E_DATABASE_URL;
const email = SETTINGS_FIXTURE_OWNER_EMAIL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for My store browser tests.");

async function fixtureStore(
  status: "draft" | "active" | "suspended", bot?: "verified" | "unverified", withNotifications = false,
) {
  if (!databaseUrl) throw new Error("E2E database is required.");
  const { db, close } = createDatabase(databaseUrl);
  try {
    return await db.transaction(async (tx) => {
      const [owner] = await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
      if (!owner) throw new Error("Catalog merchant fixture is missing.");
      const storeId = randomUUID();
      await tx.insert(stores).values({
        id: storeId, status, createdBy: owner.id,
        name: "Fixture Shop", nameEn: "Fixture Shop", nameAr: "متجر تجريبي",
      });
      await tx.insert(memberships).values({ storeId, userId: owner.id, role: "owner" });
      const providerBotId = String(BigInt(`0x${storeId.slice(0, 12).replaceAll("-", "")}`));
      const botUsername = `fixture_${providerBotId}_bot`;
      if (bot) {
        await tx.insert(channelConnections).values({
          storeId, provider: "telegram", status: "active", botUsername, providerBotId,
          activatedAt: new Date(), providerVerifiedAt: bot === "verified" ? new Date() : null,
          botTokenCiphertext: "fixture", webhookSecretHash: "fixture",
          webhookSecretCiphertext: "fixture", webhookUrl: "https://example.test/webhook",
          linkedByUserId: owner.id,
        });
      }
      if (withNotifications) {
        await tx.insert(notificationBots).values({
          storeId, status: "active", createdByUserId: owner.id, botUsername, providerBotId,
          activatedAt: new Date(), providerVerifiedAt: new Date(),
          botTokenCiphertext: "fixture", webhookSecretHash: "fixture",
          webhookSecretCiphertext: "fixture", webhookUrl: "https://example.test/notifications",
        });
      }
      return { storeId, buyerLink: `https://t.me/${botUsername}` };
    });
  } finally {
    await close();
  }
}

async function signIn(page: Page, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  const token = (await page.context().cookies()).find((cookie) => cookie.name === PREAUTH_COOKIE)?.value;
  if (!token) throw new Error("Missing pre-authentication cookie.");
  const response = await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token },
    data: { email, password, locale },
  });
  expect(response.status()).toBe(200);
}

async function checkWidth(page: Page, width: number) {
  await page.setViewportSize({ width, height: 880 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

for (const locale of ["ar", "en"] as const) {
  for (const appearance of ["light", "dark"] as const) {
    test(`My store groups and keyboard navigation: ${locale}, ${appearance}`, async ({ page }, info) => {
      test.setTimeout(60_000);
      const copy = myStoreCopy[locale];
      const { storeId, buyerLink } = await fixtureStore("active", "verified");
      await page.addInitScript(({ key, mode }) => localStorage.setItem(key, mode), {
        key: appearanceStorageKey, mode: appearance,
      });
      await signIn(page, locale);
      const path = `/${locale}/app/stores/${storeId}/settings`;
      await page.goto(path);
      await expect(page.locator("html")).toHaveAttribute("data-merchant-appearance", appearance);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      const hub = page.locator("main");
      await expect(hub.getByRole("heading", { level: 1 })).toHaveText(dashboardCopy[locale].settings.title);
      await expect(hub.getByRole("heading", { name: locale === "ar" ? "متجر تجريبي" : "Fixture Shop" })).toBeVisible();
      await expect(hub.getByRole("region", { name: copy.customerExperience })).toBeVisible();
      await expect(hub.getByRole("region", { name: copy.salesOperations })).toContainText(copy.inventoryOn);
      const channels = hub.getByRole("region", { name: copy.channels });
      await expect(channels.getByRole("link", { name: `${copy.storeBot} ${copy.linked}` })).toHaveAttribute(
        "href", `${path}/telegram?return=storefront#channel-title`,
      );
      await expect(channels.getByRole("link", { name: `${copy.notificationBot} ${copy.unlinked}` })).toHaveAttribute(
        "href", `${path}/telegram?return=merchant#notifications-title`,
      );

      const preview = hub.getByRole("link", { name: copy.previewStore });
      await expect(preview).toHaveAttribute("href", path.replace(/settings$/, "preview"));
      const open = hub.getByRole("link", { name: copy.openStore });
      await expect(open).toHaveAttribute("href", buyerLink);
      const share = hub.getByText(copy.shareStore, { exact: true });
      const shareButton = hub.getByRole("button", { name: channelCopy[locale].copyStoreLink });
      await preview.focus();
      await page.keyboard.press("Tab");
      await expect(open).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(share).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(hub.getByLabel(channelCopy[locale].storeLinkLabel)).toHaveValue(buyerLink);
      await expect(shareButton).toBeVisible();

      for (const width of [320, 360, 1280]) {
        await checkWidth(page, width);
        if (process.env.MXF_CAPTURE === "1") {
          await page.screenshot({ path: info.outputPath(`hub-${locale}-${appearance}-${width}.png`), fullPage: true });
        }
      }
      await channels.getByRole("link", { name: `${copy.notificationBot} ${copy.unlinked}` }).click();
      await expect(page).toHaveURL(`${path}/telegram?return=merchant#notifications-title`);
      await expect(page.locator("#notifications-title")).toBeVisible();
      await hub.getByRole("link", { name: copy.back }).click();
      await expect(page).toHaveURL(path);
    });
  }
}

test("appearance follows actual AR/EN client navigation and system reset", async ({ page }) => {
  test.setTimeout(60_000);
  const { storeId } = await fixtureStore("active");
  await page.setViewportSize({ width: 360, height: 640 });
  await signIn(page, "ar");
  await page.goto(`/ar/app/stores/${storeId}/settings`);
  const root = page.locator("html");
  const trigger = page.locator('[data-merchant-v2="account-trigger"]');
  const sheet = page.locator("dialog[open]");
  let locale: "ar" | "en" = "ar";
  async function openAccount() {
    if (!(await sheet.isVisible())) {
      await trigger.click();
    }
    await expect(sheet.getByRole("radiogroup")).toBeVisible();
  }
  for (const mode of ["dark", "light", "system"] as const) {
    await openAccount();
    await sheet.locator(`[data-appearance-choice="${mode}"]`).click();
    for (let direction = 0; direction < 2; direction++) {
      await openAccount();
      locale = locale === "ar" ? "en" : "ar";
      await sheet.locator(`a[lang="${locale}"]`).click();
      await expect(page).toHaveURL(`/${locale}/app/stores/${storeId}/settings`);
      await expect(root).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
      if (mode === "system") await expect(root).not.toHaveAttribute("data-merchant-appearance", /.+/);
      else {
        await expect(root).toHaveAttribute("data-merchant-appearance", mode);
        await expect(root).toHaveCSS("color-scheme", mode);
      }
      await openAccount();
      await expect(sheet.locator(`[data-appearance-choice="${mode}"]`)).toHaveAttribute("aria-checked", "true");
      expect(await page.evaluate(key => localStorage.getItem(key), appearanceStorageKey))
        .toBe(mode === "system" ? null : mode);
    }
  }
});

test("pickup eligibility, independent contact fields and inventory re-enable review", async ({ page }) => {
  test.setTimeout(90_000);
  const sales = salesProcessCopy.en;
  const shipping = shippingFulfillmentCopy.en;
  const copy = myStoreCopy.en;
  const { storeId } = await fixtureStore("active");
  const path = `/en/app/stores/${storeId}/settings`;
  await signIn(page, "en");
  await page.goto(path);
  await expect(page.getByText(copy.noBuyerLink)).toBeVisible();
  await expect(page.getByRole("link", { name: copy.openStore })).toHaveCount(0);
  await expect(page.getByText(copy.shareStore)).toHaveCount(0);
  await page.getByRole("link", { name: /Shipping & fulfillment/ }).click();
  await expect(page).toHaveURL(`${path}/shipping`, { timeout: 20_000 });

  const method = page.getByRole("group", { name: shipping.methodTitle });
  const delivery = method.getByRole("radio", { name: /^Delivery/ });
  const pickup = method.getByRole("radio", { name: /Store pickup/ });
  const save = page.getByRole("button", { name: shipping.save, exact: true });
  await expect(delivery).toBeChecked();

  // Area-based pricing shows the group editor and the Other-area policy.
  const pricing = page.getByRole("group", { name: shipping.pricingTitle });
  await expect(pricing.getByRole("radio", { name: /^Shipping fee by area/ })).toBeChecked();
  await expect(page.getByRole("button", { name: "Add a shipping group" })).toBeVisible();
  await expect(pricing.getByRole("radio", { name: /^Free shipping/ })).toBeVisible();
  await checkWidth(page, 320);

  // Pickup requires a ready wallet and hides delivery-only controls.
  await pickup.check();
  await expect(page.getByText(shipping.walletDisabled)).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add a shipping group" })).toHaveCount(0);
  await page.getByRole("link", { name: shipping.managePayments }).click();

  const wallet = paymentsCopy.en.wallet;
  await page.getByRole("button", { name: wallet.activate }).click();
  await page.getByLabel(wallet.recipientName).fill("Fixture Recipient");
  await page.getByLabel(wallet.recipientPhone).fill("01000000009");
  await page.getByRole("button", { name: wallet.save }).click();
  await expect(page.getByText(wallet.saved)).toBeVisible();

  await page.goto(`${path}/shipping`);
  await pickup.check();
  await expect(page.getByText(shipping.walletReady)).toBeVisible();
  await page.getByLabel(shipping.pickupInstructionsAr).fill("الاستلام من الباب الرئيسي");
  await page.getByLabel(shipping.pickupInstructionsEn).fill("Pick up at the front door");
  await page.locator("#pickup-name-requirement").selectOption("optional");
  await page.locator("#pickup-phone-requirement").selectOption("hidden");
  await save.click();
  await expect(page.getByText(shipping.saved)).toBeVisible();

  // Delivery name and inventory stay on the sales-process page.
  await page.goto(`${path}/fulfillment`);
  await page.locator("#delivery-name-requirement").selectOption("hidden");
  const inventory = page.getByLabel(sales.inventoryEnabled);
  await inventory.uncheck();
  await page.getByRole("button", { name: sales.save, exact: true }).click();
  await expect(page.getByText(sales.saved)).toBeVisible();
  await page.reload();
  await expect(page.locator("#delivery-name-requirement")).toHaveValue("hidden");
  await expect(page.getByLabel(sales.inventoryEnabled)).not.toBeChecked();

  // The saved pickup configuration persists on the canonical page.
  await page.goto(`${path}/shipping`);
  await expect(pickup).toBeChecked();
  await expect(page.locator("#pickup-name-requirement")).toHaveValue("optional");
  await expect(page.locator("#pickup-phone-requirement")).toHaveValue("hidden");

  // Switching back to delivery restores the saved area pricing and groups.
  await delivery.check();
  await expect(pricing.getByRole("radio", { name: /^Shipping fee by area/ })).toBeChecked();
  await expect(page.getByRole("button", { name: "Add a shipping group" })).toBeVisible();

  // Inventory re-enable requires the explicit review.
  await page.goto(`${path}/fulfillment`);
  await page.getByLabel(sales.inventoryEnabled).check();
  await page.getByRole("button", { name: sales.save, exact: true }).click();
  await expect(page.locator("main").getByRole("alert")).toContainText(/review/i);
  await page.getByLabel(sales.inventoryReviewConfirm).check();
  await page.getByRole("button", { name: sales.save, exact: true }).click();
  await expect(page.getByText(sales.saved)).toBeVisible();

  // Pickup again hides the pricing and group controls.
  await page.goto(`${path}/shipping`);
  await pickup.check();
  await expect(page.getByRole("button", { name: "Add a shipping group" })).toHaveCount(0);

  await page.goto(`${path}/payments`);
  await expect(page.getByText(copy.codDeliveryOnly)).toBeVisible();
  await expect(page.getByLabel(paymentsCopy.en.cod.enabled)).toBeDisabled();
  await page.getByLabel(wallet.enabled).uncheck();
  await expect(page.getByText(copy.pickupBlocked)).toBeVisible();
  await page.getByRole("button", { name: wallet.save }).click();
  await expect(page.getByText(wallet.saved)).toBeVisible();
  await page.goto(path);
  await expect(page.getByRole("link", { name: /^Payments/ })).toContainText(copy.pickupBlocked);
  await expect(page.getByRole("link", { name: /Shipping & fulfillment/ })).toBeVisible();
});

for (const locale of ["ar", "en"] as const) {
  test(`${locale}: read-only saved stock review is paginated and store-scoped while tracking is off`, async ({ page }) => {
    test.setTimeout(75_000);
    const { storeId } = await fixtureStore("active");
    const otherStore = await createOrderStore("active", [], "merchant-e@example.test");
    const { db, close } = createDatabase(databaseUrl!);
    try {
      await db.transaction(async (tx) => {
        await tx.update(stores).set({ inventoryTrackingEnabled: false })
          .where(eq(stores.id, storeId));
        const [store] = await tx.select({ createdBy: stores.createdBy }).from(stores).where(eq(stores.id, storeId));
        const [category] = await tx.insert(categories).values({
          storeId, slug: "saved-stock-fixture", nameAr: "قسم تجريبي", nameEn: "Fixture category",
        }).returning();
        const seeds = Array.from({ length: 21 }, (_, i) => ({
          id: randomUUID(), skuId: randomUUID(), n: i + 1,
        }));
        await tx.insert(products).values(seeds.map(({ id, n }) => ({
          id, storeId, categoryId: category.id, createdBy: store.createdBy,
          slug: `stock-review-${n}`,
          nameAr: `منتج تجريبي ${n}`, nameEn: `Stock fixture ${n}`,
          updatedAt: new Date(Date.UTC(2026, 0, n)),
        })));
        await tx.insert(productSkus).values(seeds.map(({ id, skuId, n }) => ({
          id: skuId, storeId, productId: id, priceMinor: 100, code: `STOCK-${n}`,
        })));
        await tx.insert(inventory).values(seeds.map(({ skuId, n }) => ({ skuId, storeId, onHand: n })));
      });
      await db.update(stores).set({ inventoryTrackingEnabled: false }).where(eq(stores.id, otherStore));

      const path = `/${locale}/app/stores/${storeId}/settings/fulfillment`;
      const sales = salesProcessCopy[locale];
      const copy = sales.inventoryStockReview;
      const ar = locale === "ar";
      const productName = (n: number) => ar ? `منتج تجريبي ${n}` : `Stock fixture ${n}`;
      const number = new Intl.NumberFormat(ar ? "ar-EG" : "en-EG");
      await page.setViewportSize({ width: 360, height: 640 });
      await signIn(page, locale);
      const posts: string[] = [];
      page.on("request", request => {
        const pathname = new URL(request.url()).pathname;
        // Next's development error-overlay request is not an application write.
        if (request.method() === "POST" && pathname !== "/__nextjs_original-stack-frames") posts.push(pathname);
      });
      await page.goto(path);
      const review = page.getByRole("region", { name: copy.title });
      await expect(review).toHaveCount(0);
      const quantity = page.getByLabel(sales.quantityEnabled);
      await page.waitForFunction(() => {
        const root = document.querySelector(".sales-process-form");
        return Boolean(root && Object.keys(root).some(key => key.startsWith("__reactProps$")));
      });
      const wasChecked = await quantity.isChecked();
      await quantity.setChecked(!wasChecked);

      await page.getByRole("link", { name: copy.open }).click();
      await expect(review.getByText(copy.explanation)).toBeVisible();
      await expect(review.locator("dt")).toHaveCount(20);
      await expect(review.getByText(productName(21), { exact: true }).locator("../..").locator("dd"))
        .toContainText(`${copy.savedQuantity} ${number.format(21)}`);
      await expect(review.getByText(productName(1), { exact: true })).toHaveCount(0);
      await expect(review.getByRole("textbox")).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
      expect(await quantity.isChecked()).toBe(!wasChecked);

      await review.getByRole("link", { name: copy.next }).click();
      await expect(review.locator("dt")).toHaveCount(1);
      await expect(review.getByText(productName(1), { exact: true })).toBeVisible();
      expect(await quantity.isChecked()).toBe(!wasChecked);
      await review.getByRole("link", { name: copy.close }).click();
      await expect(review).toHaveCount(0);
      expect(await quantity.isChecked()).toBe(!wasChecked);
      expect(posts).toEqual([]);

      await page.goto(`${path}?stockReview=1&stockReviewCursor=invalid`);
      await expect(page).toHaveURL(new RegExp(`${path}\\?stockReview=1#inventory-review$`));
      await expect(review.locator("dt")).toHaveCount(20);
      const foreign = `/${locale}/app/stores/${otherStore}/settings/fulfillment?stockReview=1`;
      expect((await page.goto(foreign))?.status()).toBe(404);
      await expect(review).toHaveCount(0);
      await db.update(stores).set({ inventoryTrackingEnabled: true }).where(eq(stores.id, storeId));
      await page.goto(`${path}?stockReview=1`);
      await expect(review).toHaveCount(0);
      await expect(page.getByRole("link", { name: copy.open })).toHaveCount(0);
    } finally {
      await close();
    }
  });
}

test("R01: a legacy NULL Other-area policy stays an inquiry across pricing transitions and reloads", async ({ page }) => {
  test.setTimeout(90_000);
  const shipping = shippingFulfillmentCopy.en;
  const { storeId } = await fixtureStore("active");
  const path = `/en/app/stores/${storeId}/settings`;
  await signIn(page, "en");
  await page.goto(`${path}/shipping`);

  const pricing = page.getByRole("group", { name: "Shipping pricing" });
  const otherArea = page.getByRole("group", { name: "Other-area policy" });
  const inquiry = otherArea.getByRole("radio", { name: /^Ask about availability/ });
  const save = page.getByRole("button", { name: shipping.save, exact: true });

  // The fixture store has no Other-area fee (legacy NULL): the inquiry choice
  // is preselected, never free.
  await expect(pricing.getByRole("radio", { name: /^Shipping fee by area/ })).toBeChecked();
  const otherAreaDetails = page.locator(".shipping-other-area");
  await expect(otherAreaDetails).not.toHaveAttribute("open", "");
  await otherAreaDetails.locator("summary").click();
  await expect(inquiry).toBeVisible();
  await expect(inquiry).toBeChecked();

  // inquiry -> fixed -> reload -> area: NULL is preserved, never converted.
  await pricing.getByRole("radio", { name: /^Fixed shipping fee/ }).check();
  await page.getByLabel("Fixed shipping fee (EGP)").fill("40");
  await save.click();
  await expect(page.getByText(shipping.saved)).toBeVisible();
  await page.reload();
  await expect(pricing.getByRole("radio", { name: /^Fixed shipping fee/ })).toBeChecked();
  await pricing.getByRole("radio", { name: /^Shipping fee by area/ }).check();
  await expect(inquiry).toBeChecked();

  // Repeated area saves with the policy untouched keep the inquiry.
  await save.click();
  await expect(page.getByText(shipping.saved)).toBeVisible();
  await page.reload();
  await expect(pricing.getByRole("radio", { name: /^Shipping fee by area/ })).toBeChecked();
  await otherAreaDetails.locator("summary").click();
  await expect(inquiry).toBeChecked();

  // inquiry -> free -> reload -> area: still inquiry.
  await pricing.getByRole("radio", { name: /^Free shipping/ }).check();
  await save.click();
  await expect(page.getByText(shipping.saved)).toBeVisible();
  await page.reload();
  await expect(pricing.getByRole("radio", { name: /^Free shipping/ })).toBeChecked();
  await pricing.getByRole("radio", { name: /^Shipping fee by area/ }).check();
  await expect(inquiry).toBeChecked();
});

test("unverified, draft and suspended storefronts never offer customer open or share", async ({ page }) => {
  test.setTimeout(60_000);
  const copy = myStoreCopy.en;
  await signIn(page, "en");
  const cases = [
    { status: "active", bot: "unverified", notice: copy.noBuyerLink },
    { status: "draft", bot: "verified", notice: copy.draft },
    { status: "suspended", bot: "verified", notice: copy.suspended },
  ] as const;
  for (const { status, bot, notice } of cases) {
    const { storeId } = await fixtureStore(status, bot);
    const path = `/en/app/stores/${storeId}/settings`;
    await page.goto(path);
    await expect(page.getByText(notice)).toBeVisible();
    await expect(page.getByRole("link", { name: copy.openStore })).toHaveCount(0);
    await expect(page.getByText(copy.shareStore)).toHaveCount(0);
    const help = page.locator("#section-help");
    await expect(help.getByRole("link", { name: copy.deliveryHelp })).toHaveCount(0);
    if (status === "suspended") {
      await expect(help).toContainText(copy.suspendedHelp);
      await expect(help.getByRole("link")).toHaveCount(0);
    } else if (status === "draft") {
      await expect(help.getByRole("link", { name: copy.setupHelp })).toHaveAttribute(
        "href", `/en/app/stores/${storeId}#home-setup-title`,
      );
    }
    if (bot === "unverified") {
      await expect(page.getByRole("link", {
        name: `${copy.storeBot} ${copy.connectionNeedsAttention}`,
      })).toBeVisible();
    }
    await page.goto(`${path}/telegram?return=storefront#channel-title`);
    await expect(page.getByLabel(channelCopy.en.storeLinkLabel)).toHaveCount(0);
    if (bot === "unverified") {
      await expect(page.locator(".channel-panel").getByRole("status")).toContainText(copy.connectionNeedsAttention);
    }
    if (status === "suspended") {
      await expect(page.getByText(copy.suspended)).toBeVisible();
      await expect(page.getByRole("button", { name: "Disconnect store bot" })).toHaveCount(0);
      await page.goto(`${path}/fulfillment`);
      await expect(page.locator("#delivery-name-requirement")).toBeDisabled();
      await expect(page.getByRole("button", { name: salesProcessCopy.en.save })).toBeDisabled();
      await page.goto(`${path}/shipping`);
      await expect(page.getByRole("button", { name: "Add a shipping group" })).toHaveCount(0);
    }
  }
});

for (const locale of ["ar", "en"] as const) {
  test(`existing group is named, preserved on save, and only changed explicitly: ${locale}`, async ({ page }) => {
    const { storeId } = await fixtureStore("active");
    const { db, close } = createDatabase(databaseUrl!);
    const copy = shippingFulfillmentCopy[locale];
    const path = `/${locale}/app/stores/${storeId}/settings`;
    try {
      const [group] = await db.insert(storeShippingZones)
        .values({ storeId, nameAr: "القاهرة", nameEn: "Cairo", feeMinor: 2_500 })
        .returning({ id: storeShippingZones.id });
      await db.update(stores).set({ telegramDefaultZoneId: group.id, otherAreaShippingFeeMinor: 1_500 }).where(eq(stores.id, storeId));
      await signIn(page, locale);
      await page.setViewportSize({ width: 360, height: 800 });
      await page.goto(path);
      const name = locale === "ar" ? "القاهرة" : "Cairo";
      await page.getByRole("link").filter({ hasText: myStoreCopy[locale].shippingGroup }).filter({ hasText: name }).click();
      await expect(page).toHaveURL(`${path}/shipping`, { timeout: 20_000 });
      await expect(page.locator('input[value="area"]')).toBeChecked();
      await expect(page.getByText(copy.currentGroup, { exact: false })).toBeVisible();
      await expect(page.locator(".shipping-other-area")).toHaveCount(0);
      await expect(page.locator("#fixed-fee")).toHaveCount(0);
      await checkWidth(page, 360);
      await db.update(storeShippingZones).set({ feeMinor: 3_000 }).where(eq(storeShippingZones.id, group.id));
      const save = page.getByRole("button", { name: copy.save, exact: true });
      async function saveForm() {
        const done = page.waitForResponse(r => r.url().endsWith(`/api/stores/${storeId}/shipping-fulfillment`) && r.request().method() === "POST");
        await save.click();
        expect((await done).status()).toBe(200);
      }
      // Abandon an incomplete edit to a now-hidden field; other settings must still save.
      const release = page.getByRole("checkbox", { name: copy.letBuyersChoose });
      await release.check();
      await page.locator("#other-area-fee").fill("");
      await release.uncheck();
      await saveForm();
      const [unchanged] = await db.select().from(stores).where(eq(stores.id, storeId));
      expect(unchanged.telegramDefaultZoneId).toBe(group.id);
      expect(unchanged.otherAreaShippingFeeMinor).toBe(1_500);
      await page.reload();
      if (locale === "ar") {
        // Replacing a group by a flat rate at the SAME fee is an explicit choice.
        await page.locator('input[name="pricing-mode"][value="fixed"]').check();
        await page.locator("#fixed-fee").fill("30");
        await saveForm();
        await page.reload();
        await expect(page.locator("#fixed-fee")).toHaveValue(/^30(?:\.00)?$/);
      } else {
        await page.getByRole("checkbox", { name: copy.letBuyersChoose }).check();
        await expect(page.locator(".shipping-other-area > summary")).toContainText(copy.otherAreaTitle);
        await saveForm();
        await page.reload();
        await expect(page.getByRole("checkbox", { name: copy.letBuyersChoose })).toHaveCount(0);
      }
      const [updated] = await db.select().from(stores).where(eq(stores.id, storeId));
      if (locale === "en") expect(updated.telegramDefaultZoneId).toBeNull();
      else expect(updated.telegramDefaultZoneId).not.toBe(group.id);
      const [original] = await db.select().from(storeShippingZones).where(eq(storeShippingZones.id, group.id));
      expect(original).toMatchObject({ enabled: true, feeMinor: 3_000 });
    } finally {
      await close();
    }
  });
}

for (const locale of ["ar", "en"] as const) {
  test(`Help opens existing alert delivery history for a linked assistant: ${locale}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const { storeId } = await fixtureStore("active", undefined, true);
    const path = `/${locale}/app/stores/${storeId}/settings`;
    const copy = myStoreCopy[locale];
    const appearance = locale === "ar" ? "dark" : "light";
    await page.addInitScript(({ key, value }) => localStorage.setItem(key, value), {
      key: appearanceStorageKey, value: appearance,
    });
    await signIn(page, locale);
    await page.goto(path);
    const help = page.locator("#section-help");
    // Help is a directly discoverable section, not a second navigation hub.
    await expect(page.getByRole("navigation", { name: copy.settingsSections })).toHaveCount(0);
    await help.scrollIntoViewIfNeeded();
    await expect(help.getByRole("heading", { name: copy.help })).toBeVisible();
    await expect(help.getByRole("link", { name: copy.activeHelp })).toHaveAttribute("href", path.replace(/\/settings$/, ""));
    const diagnostics = help.getByRole("link", { name: copy.deliveryHelp });
    for (const width of [320, 390, 1280]) {
      await checkWidth(page, width);
      await expect(diagnostics).toBeVisible();
      if (process.env.MXF_CAPTURE === "1") await help.screenshot({ path: info.outputPath(`help-${locale}-${width}.png`) });
    }
    const target = `${path}/telegram?return=delivery-status#notification-delivery-status`;
    await expect(diagnostics).toHaveAttribute("href", target);
    await diagnostics.click();
    await expect(page).toHaveURL(target, { timeout: 20_000 });
    const delivery = page.getByRole("heading", { name: notificationsCopy[locale].deliveryTitle });
    await expect(delivery).toBeVisible();
    await expect(page.locator(".notification-details")).toHaveAttribute("open", "");
    await expect(page.getByRole("heading", { name: notificationsCopy[locale].eventsTitle })).toBeVisible();
  });
}


for (const newer of [false, true]) {
  test(`R05 Sales Process retains the draft after lost acknowledgement (newer save: ${newer})`, async ({ page }) => {
    test.setTimeout(90_000);
    const { storeId } = await fixtureStore("active");
    const sales = salesProcessCopy.en;
    const path = `/en/app/stores/${storeId}/settings/fulfillment`;
    const endpoint = `/api/stores/${storeId}/sales-process`;
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, "en");
    await page.goto(path);
    await page.waitForFunction(() => {
      const form = document.querySelector(".sales-process-form");
      return Boolean(form && Object.keys(form).some(key => key.startsWith("__reactProps$")));
    });
    const tracking = page.getByLabel(sales.inventoryEnabled);
    const quantity = page.getByLabel(sales.quantityEnabled);
    const originalQuantity = await quantity.isChecked();
    await expect(tracking).toBeChecked();
    await tracking.uncheck();

    const sequence: string[] = [];
    const payloads: Record<string, unknown>[] = [];
    await page.route(`**${endpoint}`, async route => {
      const method = route.request().method();
      sequence.push(method);
      if (method === "POST") payloads.push(route.request().postDataJSON());
      const response = await route.fetch({ maxRetries: 0 });
      expect(response.status()).toBe(200);
      const data = await response.json();
      if (method === "GET") {
        expect(response.headers()["cache-control"]).toBe("no-store");
        expect(data.settings).toEqual({ id: storeId, storeId, revision: newer ? 2 : 1 });
      } else {
        expect(data).toMatchObject({ replayed: payloads.length > 1, settings: { inventoryTrackingEnabled: false, revision: 1 } });
      }
      if (method === "POST" && payloads.length === 1) await route.abort("failed");
      else await route.fulfill({ response });
    });

    await page.getByRole("button", { name: sales.save, exact: true }).click();
    const check = page.getByRole("button", { name: "Check saved version", exact: true });
    await expect(check).toBeEnabled();
    await quantity.setChecked(!originalQuantity);
    await expect(check).toBeDisabled();
    expect(sequence).toEqual(["POST"]);
    await quantity.setChecked(originalQuantity);

    if (newer) {
      const csrf = (await page.context().cookies()).find(cookie => cookie.name === CSRF_COOKIE)?.value;
      if (!csrf) throw new Error("Missing Sales Process CSRF cookie.");
      const result = await page.request.post(endpoint, {
        headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: csrf },
        data: {
          deliveryCustomerNameRequirement: "hidden", quantitySelectionEnabled: !originalQuantity,
          inventoryTrackingEnabled: false, expectedRevision: 1, operationKey: randomUUID(),
        },
      });
      expect(result.status()).toBe(200);
    }

    await check.click();
    await expect.poll(() => sequence).toEqual(["POST", "GET"]);
    if (newer) {
      await expect(page.getByText("Review the latest saved version", { exact: false })).toBeVisible();
      await expect(page.getByRole("button", { name: sales.save, exact: true })).toBeDisabled();
      await expect(page.getByText(sales.saved, { exact: true })).toHaveCount(0);
      expect(await quantity.isChecked()).toBe(originalQuantity);
      await expect(tracking).not.toBeChecked();
    } else {
      await expect(page.getByText(sales.saved, { exact: true })).toHaveCount(0);
      await page.getByRole("button", { name: "Retry save", exact: true }).click();
      await expect(page.getByText(sales.saved, { exact: true })).toBeVisible();
      expect(sequence).toEqual(["POST", "GET", "POST"]);
      expect(payloads[1]).toEqual(payloads[0]);
    }
  });
}
