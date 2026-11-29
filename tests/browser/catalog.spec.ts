import { mkdirSync, readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";
const png = readFileSync("tests/fixtures/catalog-product.png");

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for catalog browser tests.");

async function waitForHydration(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return Boolean(form && Object.keys(form).some((key) => key.startsWith("__reactProps$")));
  });
}

async function login(page: Page, email: string) {
  await page.goto("/en/login");
  await waitForHydration(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/en\/app$/);
}

async function openStore(page: Page, name: string) {
  await page.locator(".store-card", { hasText: name }).getByRole("link", { name: "Open store" }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+$/);
  await waitForHydration(page);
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

  await page.getByLabel("Product name in Arabic").fill("شاي المتجر أ");
  await page.getByLabel("Product name in English").fill("Store A Tea");
  await page.getByLabel("Product link").fill("a-tea");
  await page.getByLabel("Price").fill("not-a-price");
  await page.getByLabel("On-hand stock").fill("3");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.locator(".form-error")).toBeVisible();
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
  await page.goto(`/en/app/stores/${storeId}/preview`);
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
  await expect(page.getByRole("heading", { level: 3, name: "Store B Tea" })).toBeVisible();
  await expect(page.getByText("Store A Tea")).toHaveCount(0);
  await expectPhoneWidth(page);

  await page.locator(".preview-toolbar").getByRole("link", { name: "العربية" }).click();
  await expect(page).toHaveURL(/\/ar\/app\/stores\/[0-9a-f-]+\/preview$/);
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByRole("heading", { level: 1, name: "متجر ب" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "شاي المتجر ب" })).toBeVisible();
  await expectPhoneWidth(page);

  mkdirSync("docs/evidence/p02", { recursive: true });
  await page.screenshot({ path: "docs/evidence/p02/tenant-b-published-ar.png", fullPage: true });
});


test("merchant reviews the Telegram channel panel at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-a@example.test");
  await openStore(page, "Store A");
  await expect(page.getByRole("heading", { level: 2, name: "Telegram store bot" })).toBeVisible();
  await expect(page.getByText("Bot linking is disabled in this environment.")).toBeVisible();
  await expectPhoneWidth(page);

  const storeId = new URL(page.url()).pathname.split("/")[4];
  await page.goto(`/ar/app/stores/${storeId}`);
  await waitForHydration(page);
  await expect(page.getByRole("heading", { level: 2, name: "بوت المتجر على تيليجرام" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expectPhoneWidth(page);

  mkdirSync("docs/evidence/p03", { recursive: true });
  await page.screenshot({ path: "docs/evidence/p03/merchant-channel-panel-ar.png", fullPage: true });
});
