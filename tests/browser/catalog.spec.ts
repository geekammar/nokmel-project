import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";
const png = readFileSync("tests/fixtures/catalog-product.png");

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for catalog browser tests.");

async function waitForHydration(page: Page) {
  // Content-based wait only: `networkidle` never settles during the dev
  // server's initial compile-reload cycle and makes the suite flaky.
  await page.waitForFunction(() => {
    const root = document.querySelector("form, .order-actions, .channel-panel");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function login(page: Page, email: string) {
  await page.goto("/en/login");
  await waitForHydration(page);
  const submit = page.getByRole("button", { name: "Sign in" });
  await expect(submit).toBeEnabled();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await submit.click();
  await expect(page).toHaveURL(/\/en\/app$/);
}

async function openStore(page: Page, name: string) {
  await page.locator(".store-card", { hasText: name }).getByRole("link", { name: "Open store" }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+$/);
  await page.waitForFunction(() => {
    const root = document.querySelector(".store-nav");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function expectPhoneWidth(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
}

test("merchant saves and publishes a product on a phone without losing invalid input", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-a@example.test");
  await openStore(page, "Store A");
  await expect(page.getByRole("heading", { level: 1, name: "Store A" })).toBeVisible();
  await expectPhoneWidth(page);

  await page.getByRole("link", { name: "Products", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/products$/);
  await waitForHydration(page);
  await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible();

  await page.getByLabel("Product name in Arabic").fill("شاي المتجر أ");
  await page.getByLabel("Product name in English").fill("Store A Tea");
  await page.getByLabel("Product link").fill("a-tea");
  await page.getByLabel("Price").fill("not-a-price");
  await page.getByLabel("On-hand stock").fill("3");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.locator(".field-error")).toBeVisible();
  await expect(page.getByLabel("Product name in English")).toHaveValue("Store A Tea");
  await expect(page.getByLabel("Product link")).toHaveValue("a-tea");
  await expect(page.getByLabel("On-hand stock")).toHaveValue("3");

  await page.getByLabel("Price").fill("120.00");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/products\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { level: 1, name: "Store A Tea" })).toBeVisible();
  await waitForHydration(page);
  await expectPhoneWidth(page);

  await page.locator('input[type="file"]').setInputFiles({
    name: "a-tea.png",
    mimeType: "image/png",
    buffer: png,
  });
  await expect(page.locator(".media-preview")).toBeVisible();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Product saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish product" }).click();
  await expect(page.locator(".badge-published")).toHaveText("Published");

  const storeId = new URL(page.url()).pathname.split("/")[4];
  await page.goto(`/en/app/stores/${storeId}/preview?lang=en`);
  await expect(page.getByRole("heading", { level: 1, name: "Store A" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Store A Tea" })).toBeVisible();
  await expect(page.getByText("Store B Tea")).toHaveCount(0);
  await expectPhoneWidth(page);

  mkdirSync("docs/evidence/p02", { recursive: true });
  await page.screenshot({ path: "docs/evidence/p02/tenant-a-published.png", fullPage: true });
});

test("the second tenant publishes separately in Arabic on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-b@example.test");
  await openStore(page, "Store B");
  await page.getByRole("link", { name: "Preview store" }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/preview$/);

  // The dashboard stays English while the customer view opens in the store's
  // default language (Arabic for Store B).
  await expect(page.getByRole("link", { name: "Back to store setup" })).toBeVisible();
  await expect(page.getByText("Preview language: العربية")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "متجر ب" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "شاي المتجر ب" })).toBeVisible();
  await expect(page.getByText("Store B Tea")).toHaveCount(0);
  await expectPhoneWidth(page);

  await page.locator(".preview-toolbar").getByRole("link", { name: "Preview in English" }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/preview\?lang=en$/);
  await expect(page.getByRole("link", { name: "Back to store setup" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Store B" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Store B Tea" })).toBeVisible();
  await expect(page.getByText("شاي المتجر ب")).toHaveCount(0);
  await expectPhoneWidth(page);

  mkdirSync("docs/evidence/p02", { recursive: true });
  await page.screenshot({ path: "docs/evidence/p02/tenant-b-published-ar.png", fullPage: true });
});


test("merchant reviews the Telegram channel panel at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-a@example.test");
  await openStore(page, "Store A");
  await page.getByRole("link", { name: "More", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/settings$/);
  await page.getByRole("link", { name: "Telegram bots" }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/settings\/telegram$/);
  await waitForHydration(page);
  await expect(page.getByRole("heading", { level: 2, name: "Telegram store bot" })).toBeVisible();
  await expect(page.getByText("Bot linking is disabled in this environment.")).toBeVisible();
  await expectPhoneWidth(page);

  const storeId = new URL(page.url()).pathname.split("/")[4];
  await page.goto(`/ar/app/stores/${storeId}/settings/telegram`);
  await waitForHydration(page);
  await expect(page.getByRole("heading", { level: 2, name: "بوت المتجر على تيليجرام" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expectPhoneWidth(page);

  mkdirSync("docs/evidence/p03", { recursive: true });
  await page.screenshot({ path: "docs/evidence/p03/merchant-channel-panel-ar.png", fullPage: true });
});

test("merchant fulfills a COD order on a phone in English and Arabic", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-a@example.test");
  await openStore(page, "Store A");
  await page.getByRole("link", { name: "Orders", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/orders$/);
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  const attention = page.locator(
    'section[aria-labelledby="attention-title"] li',
    { hasText: "Accept the order" },
  );
  await expect(attention).toHaveCount(1);
  await expectPhoneWidth(page);

  await attention.getByRole("link", { name: "Open order" }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/orders\/[0-9a-f-]+$/);
  const storeId = new URL(page.url()).pathname.split("/")[4];
  await waitForHydration(page);
  await expect(page.locator(".order-next strong")).toHaveText("Accept the order");
  await page.getByRole("button", { name: "Accept the order" }).click();
  await expect(page.locator(".order-next strong")).toHaveText("Start preparing");
  await page.getByRole("button", { name: "Start preparing" }).click();
  await expect(page.locator(".order-next strong")).toHaveText("Ship the order");
  await page.getByLabel("Carrier (optional)").fill("Aramex");
  await page.getByLabel("Tracking number (optional)").fill("E2E-TRACK-1");
  await page.getByRole("button", { name: "Confirm shipment" }).click();
  await expect(page.locator(".order-next strong")).toHaveText("Confirm delivery");
  await expect(page.locator(".badge-order-shipped")).toHaveText("Shipped");
  await page.reload();
  await waitForHydration(page);
  await expect(page.getByText("Aramex", { exact: true })).toBeVisible();
  await expect(page.getByText("E2E-TRACK-1", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Record failed delivery" }).click();
  await page.getByLabel("Reason").fill("Synthetic failed delivery attempt.");
  await page.getByRole("button", { name: "Record failure" }).click();
  await expect(page.locator(".badge-order-delivery_failed")).toHaveText("Delivery failed");
  await expect(page.locator(".order-next strong")).toHaveText("Retry delivery");
  await page.getByLabel("Carrier (optional)").fill("Aramex Retry");
  await page.getByLabel("Tracking number (optional)").fill("E2E-TRACK-2");
  await page.getByRole("button", { name: "Retry delivery" }).click();
  await expect(page.locator(".badge-order-shipped")).toHaveText("Shipped");
  await page.reload();
  await waitForHydration(page);
  await expect(page.getByText("Aramex Retry", { exact: true })).toBeVisible();
  await expect(page.getByText("E2E-TRACK-2", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Confirm delivery" }).click();
  await expect(page.locator(".order-next strong")).toHaveText("Collect COD");
  await page.getByRole("button", { name: "Collect COD" }).click();
  // Fulfillment and payment no longer share the "COD collected" wording.
  await expect(page.locator(".badge-order-collected")).toHaveText("Completed");
  await expect(page.locator(".badge-payment-cod_collected")).toHaveText("COD collected");
  await expect(page.locator(".order-next strong")).toHaveText("No action is required.");
  await expectPhoneWidth(page);

  await page.goto(`/ar/app/stores/${storeId}/orders`);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "الطلبات" })).toBeVisible();
  const collectedCard = page.locator(".order-card", { hasText: "تم تحصيل COD" });
  await expect(collectedCard).toContainText("اكتمل الطلب وتحصيل COD");
  await expectPhoneWidth(page);

  mkdirSync("docs/evidence/p05", { recursive: true });
  await page.screenshot({ path: "docs/evidence/p05/merchant-orders-ar.png", fullPage: true });
});


test("merchant configures Vodafone Cash and reviews transfer proof on a phone in both languages", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-a@example.test");
  await openStore(page, "Store A");
  await page.getByRole("link", { name: "More", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/settings$/);
  await page.getByRole("link", { name: "Payments" }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/settings\/payments$/);
  await waitForHydration(page);
  await expect(
    page.getByRole("heading", { level: 2, name: "Vodafone Cash — manual transfer" }),
  ).toBeVisible();
  await expect(page.getByLabel("Enable Vodafone Cash payments")).toBeChecked();
  await expect(page.getByLabel("Transfer recipient name")).toHaveValue("Nokmel Wallet");
  await expect(page.getByLabel("Recipient wallet number")).toHaveValue("01000000000");
  await expectPhoneWidth(page);

  const storeId = new URL(page.url()).pathname.split("/")[4];
  await page.goto(`/ar/app/stores/${storeId}/settings/payments`);
  await waitForHydration(page);
  await expect(
    page.getByRole("heading", { level: 2, name: "فودافون كاش — تحويل يدوي" }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expectPhoneWidth(page);

  await page.goto(`/en/app/stores/${storeId}/orders`);
  const attention = page.locator(
    'section[aria-labelledby="attention-title"] li',
    { hasText: "Review transfer proof" },
  );
  await expect(attention).toHaveCount(1);
  await attention.getByRole("link", { name: "Open order" }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/orders\/[0-9a-f-]+$/);
  const orderId = new URL(page.url()).pathname.split("/")[6];
  await waitForHydration(page);
  await expect(page.getByRole("heading", { level: 2, name: "Transfer proof review" })).toBeVisible();
  await expect(
    page.getByText("Waiting for merchant review. The order is not paid yet.").first(),
  ).toBeVisible();
  await expect(page.getByText("01100000009")).toBeVisible();
  await page.getByLabel("Decision reason").fill("Transfer matched in the store wallet.");
  await page.getByRole("button", { name: "Verify transfer" }).click();
  await expect(page.getByText("The transfer review decision was recorded.")).toBeVisible();
  await expect(page.locator(".badge", { hasText: "Transfer verified" }).first()).toBeVisible();
  await expect(page.locator(".order-next strong")).toHaveText("Accept the order");
  await expectPhoneWidth(page);

  await page.goto(`/ar/app/stores/${storeId}/orders/${orderId}`);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 2, name: "مراجعة إثبات التحويل" })).toBeVisible();
  await expect(page.getByText("تم التحقق من التحويل").first()).toBeVisible();
  await expectPhoneWidth(page);

  mkdirSync("docs/evidence/p06", { recursive: true });
  await page.screenshot({ path: "docs/evidence/p06/merchant-wallet-review-ar.png", fullPage: true });
});

test("appearance overrides the device and persists across reload and locale", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  await login(page, "merchant-a@example.test");
  await openStore(page, "Store A");
  const settings = new URL(page.url()).pathname + "/settings";
  await page.goto(settings);
  const root = page.locator("html");
  await expect.poll(() => root.evaluate((element) => getComputedStyle(element).colorScheme)).toBe("dark");
  await expect.poll(() => page.getByRole("radio", { name: "Light" }).evaluate(
    (element) => Object.keys(element).some((key) => key.startsWith("__reactProps$")),
  )).toBe(true);
  await page.getByRole("radio", { name: "Light" }).check();
  await expect(root).toHaveAttribute("data-theme", "light");
  await expect.poll(() => root.evaluate((element) => getComputedStyle(element).colorScheme)).toBe("light");
  await page.reload();
  await expect(page.getByRole("radio", { name: "Light" })).toBeChecked();
  await page.goto(settings.replace(/^\/en/, "/ar"));
  await expect(page.getByRole("radio", { name: "فاتح" })).toBeChecked();
  await page.getByRole("radio", { name: "داكن" }).check();
  await expect(root).toHaveAttribute("data-theme", "dark");
  await page.getByRole("radio", { name: "حسب الجهاز" }).check();
  await expect(root).not.toHaveAttribute("data-theme");
  await expectPhoneWidth(page);
});
