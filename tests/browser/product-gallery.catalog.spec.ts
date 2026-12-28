import { merchantLanding, openMerchantStore } from "./fixtures/merchant-landing";
import { openProductDetails } from "./fixtures/product-details";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { CSRF_COOKIE, CSRF_HEADER } from "../../src/shared/cookies";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for catalog browser tests.");
test.describe.configure({ timeout: 60_000 });

const png = readFileSync("tests/fixtures/catalog-product.png");
const cover = readFileSync("tests/fixtures/catalog-cover.png");
const file = (name: string, buffer = png) => ({ name, mimeType: "image/png", buffer });
const uploadPath = /\/api\/stores\/[^/]+\/media$/;
const galleryFor = (page: Page) => page.getByRole("region", { name: "Product images" });
const thumbnails = (page: Page) => page.locator(".media-preview");
const order = (page: Page) => thumbnails(page).evaluateAll((images) => images.map((img) => img.getAttribute("src")));

async function signIn(page: Page, tenant: "a" | "b") {
  await page.goto("/en/login");
  await waitForForm(page, "form");
  await page.getByLabel("Email").fill(`merchant-${tenant}@example.test`);
  await page.getByLabel("Password").fill(process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(merchantLanding("en"));
  await openMerchantStore(page, `Store ${tenant.toUpperCase()}`);
  await expect(page).toHaveURL(/\/en\/app\/stores\/[^/]+$/);
  return new URL(page.url()).pathname;
}

async function waitForForm(page: Page, selector: string) {
  await page.waitForFunction((selector) => {
    const form = document.querySelector(selector);
    return form && Object.keys(form).some((key) => key.startsWith("__reactProps$"));
  }, selector);
}

async function fillProduct(page: Page, slug: string) {
  await waitForForm(page, "#new-product-name");
  await page.getByLabel("Product name", { exact: true }).fill("Gallery fixture");
  await openProductDetails(page);
  await page.getByLabel("Product link").fill(slug);
  await page.getByLabel("Price").fill("22.50");
  await page.locator("#new-product-stock").fill("3");
}

async function captureGallery(gallery: Locator, info: TestInfo, name: string) {
  await expect.poll(() => gallery.locator("img").evaluateAll((images: HTMLImageElement[]) =>
    images.every((image) => image.complete && image.naturalWidth > 0),
  )).toBe(true);
  const path = info.outputPath(`${name}.png`);
  await gallery.screenshot({ path });
  await info.attach(name, { path, contentType: "image/png" });
}

test("mobile create reserves slot order, recovers partial uploads and fences keyboard and rapid saves", async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const store = await signIn(page, "a");
  await page.goto(`${store}/products?new=1`);
  await fillProduct(page, `gallery-mobile-${randomUUID().slice(0, 8)}`);
  const gallery = galleryFor(page);
  const picker = gallery.locator('input[multiple]');
  const create = page.getByRole("button", { name: "Save as draft" });
  await expect(gallery.getByText("0 / 6")).toBeVisible();
  await picker.setInputFiles(Array.from({ length: 7 }, (_, index) => file(`over-${index}.png`)));
  await expect(gallery.getByRole("alert")).toContainText("available slots");
  await expect(create).toBeEnabled();

  const releaseFirst = Promise.withResolvers<void>();
  const uploaded = new Map<string, string>();
  let lostResponseKey: string | undefined;
  let retryReplayed = false;
  let uploadRequests = 0;
  await page.route(uploadPath, async (route) => {
    uploadRequests++;
    const { filename, operationKey } = route.request().postDataJSON();
    if (filename === "first.png") await releaseFirst.promise;
    const response = await route.fetch();
    if (response.ok()) uploaded.set(filename, `/api/media/${(await response.json()).media.id}`);
    if (filename === "retry.png" && !lostResponseKey) {
      lostResponseKey = operationKey;
      await route.abort();
      return;
    }
    if (filename === "retry.png") retryReplayed = lostResponseKey === operationKey && response.status() === 200;
    await route.fulfill({ response });
  });
  let createRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/products")) createRequests++;
  });
  const oversized = Buffer.from(png);
  oversized.writeUInt32BE(9000, 16);
  try {
    await picker.setInputFiles([file("first.png"), file("second.png", cover), file("retry.png"), file("discard.png", oversized)]);
    await expect(gallery.getByRole("button", { name: "Product image 1, Uploading" })).toBeVisible();
    await expect(gallery.getByRole("button", { name: "Product image 2, Primary" })).toBeVisible();
    await expect(gallery.getByRole("button", { name: "Product image 3, Upload failed" })).toBeVisible();
    await expect(gallery.getByRole("button", { name: "Product image 4, Upload failed" })).toBeVisible();
    await expect(create).toBeDisabled();
    const name = page.getByLabel("Product name", { exact: true });
    await name.fill("Gallery edited during upload");
    await name.press("Enter");
    await create.evaluate((button: HTMLButtonElement) => button.form!.requestSubmit());
    expect(createRequests).toBe(0);
  } finally {
    releaseFirst.resolve();
  }
  await expect(gallery.getByRole("button", { name: "Product image 1, Primary" })).toBeVisible();
  await expect(create).toBeDisabled();
  await gallery.getByRole("button", { name: "Product image 3, Upload failed" }).press("Enter");
  const retry = gallery.getByRole("button", { name: "Retry upload" });
  await retry.press("Enter");
  await expect(gallery.getByText("3 / 6")).toBeVisible();
  expect(retryReplayed).toBe(true);
  await gallery.getByRole("button", { name: "Product image 4, Upload failed" }).click();
  await expect(gallery.getByRole("alert")).toContainText("The file is invalid");
  await gallery.getByRole("button", { name: "Discard selection" }).click();
  await expect(create).toBeEnabled();
  const original = ["first.png", "second.png", "retry.png"].map((name) => uploaded.get(name));
  expect(await order(page)).toEqual(original);
  // A return to an unsaved draft restores confirmed upload IDs and order, not the files.
  const beforeReloadUploads = uploadRequests;
  await page.reload();
  await waitForForm(page, "#new-product-name");
  await expect(page.getByLabel("Product name", { exact: true })).toHaveValue("Gallery edited during upload");
  await expect(thumbnails(page)).toHaveCount(3);
  expect(await order(page)).toEqual(original);
  expect(uploadRequests).toBe(beforeReloadUploads);
  await expect(page.getByLabel("Product name", { exact: true })).toHaveValue("Gallery edited during upload");
  await create.evaluate((button: HTMLButtonElement) => {
    const form = button.form!;
    form.requestSubmit(button);
    form.requestSubmit(button);
  });
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]+$/);
  expect(createRequests).toBe(1);
  await expect(page.locator(".badge-draft")).toHaveText("Draft");
  const productPath = new URL(page.url()).pathname;
  await page.reload();
  await expect(thumbnails(page)).toHaveCount(3);
  expect(await order(page)).toEqual(original);
  await expect(gallery.getByRole("button", { name: "Product image 1, Primary" })).toBeVisible();

  await page.goto(productPath.replace(/^\/en\//, "/ar/"));
  await waitForForm(page, "#product-name");
  const rtl = page.getByRole("region", { name: "صور المنتج" });
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await rtl.getByRole("button", { name: "صورة المنتج ٢", exact: true }).press("Enter");
  await expect(rtl.getByRole("heading", { name: "صورة المنتج ٢" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(rtl.getByRole("button", { name: "أغلق المعاينة" })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(rtl.getByRole("button", { name: "انقل للأمام" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(rtl.getByRole("button", { name: "صورة المنتج ١, رئيسية" })).toBeVisible();
  expect(await order(page)).toEqual([original[1], original[0], original[2]]);
  await captureGallery(rtl, info, "mobile-ar-gallery");
});

test("desktop edit replaces in place, reorders, removes the primary and rejects cross-store media", async ({ page, browser }, info) => {
  const store = await signIn(page, "a");
  await page.goto(`${store}/products`);
  await page.getByRole("link", { name: "Add product", exact: true }).click();
  await fillProduct(page, `gallery-desktop-${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: "Save as draft" }).click();
  await expect(page).toHaveURL(/\/products\/[0-9a-f-]+$/);
  const productPath = new URL(page.url()).pathname;
  const gallery = galleryFor(page);
  const save = page.getByRole("button", { name: "Save changes" });
  await waitForForm(page, "#product-name");
  await expect(gallery.getByText("0 / 6")).toBeVisible();
  await gallery.locator('input[multiple]').setInputFiles(file("single.png"));
  await expect(gallery.getByRole("button", { name: "Product image 1, Primary" })).toBeVisible();
  await save.click();
  await expect(page.getByText("Product saved.")).toBeVisible({ timeout: 20_000 });
  const [single] = await order(page);
  await page.reload();
  await expect(thumbnails(page)).toHaveCount(1);
  await waitForForm(page, "#product-name");
  expect(await order(page)).toEqual([single]);

  await gallery.locator('input[multiple]').setInputFiles([file("b.png", cover), file("c.png")]);
  await expect(gallery.getByText("3 / 6")).toBeVisible();
  const [a, b, c] = await order(page);
  await gallery.getByRole("button", { name: "Product image 3", exact: true })
    .dragTo(gallery.getByRole("button", { name: "Product image 1, Primary" }));
  expect(await order(page)).toEqual([c, a, b]);
  await gallery.getByRole("button", { name: "Product image 3", exact: true }).click();
  await gallery.getByRole("button", { name: "Make primary" }).click();
  expect(await order(page)).toEqual([b, c, a]);
  await gallery.getByRole("button", { name: "Move later" }).click();
  expect(await order(page)).toEqual([c, b, a]);

  const releaseReplacement = Promise.withResolvers<void>();
  let saveRequests = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === productPath.replace(/^\/en\/app/, "/api")) {
      saveRequests++;
    }
  });
  await page.route(uploadPath, async (route) => {
    const { filename } = route.request().postDataJSON();
    if (filename === "replacement.png") await releaseReplacement.promise;
    if (filename === "disabled.png") {
      await route.fulfill({ status: 503, json: { error: { code: "upload_disabled" } } });
    } else {
      await route.continue();
    }
  });
  try {
    await gallery.locator('input[type=file]:not([multiple])').setInputFiles(file("replacement.png"));
    await expect(gallery.getByRole("progressbar", { name: "Uploading" })).toBeVisible();
    await expect(gallery.getByRole("img", { name: "Product image 2" })).toHaveAttribute("src", b!);
    await expect(save).toBeDisabled();
    await page.getByLabel("Product name", { exact: true }).fill("Gallery replacement fixture");
    await page.getByLabel("Product name", { exact: true }).press("Enter");
    await save.evaluate((button: HTMLButtonElement) => button.form!.requestSubmit());
    await expect(page.getByText("Product saved.")).toHaveCount(0);
  } finally {
    releaseReplacement.resolve();
  }
  await expect(save).toBeEnabled();
  const [, replacement] = await order(page);
  expect(replacement).not.toBe(b);
  expect(await order(page)).toEqual([c, replacement, a]);

  await gallery.locator('input[type=file]:not([multiple])').setInputFiles(file("disabled.png"));
  await expect(gallery.getByRole("button", { name: "Add images" })).toHaveCount(0);
  await expect(gallery.getByRole("alert")).toHaveText("Image uploads are not enabled in this environment yet.");
  await expect(gallery.getByRole("img", { name: "Product image 2" })).toHaveAttribute("src", replacement!);
  await gallery.getByRole("button", { name: "Keep current image" }).click();
  await expect(gallery.getByRole("button", { name: "Replace image" })).toBeDisabled();
  await gallery.getByRole("button", { name: "Close preview" }).click();
  await gallery.getByRole("button", { name: "Product image 1, Primary" }).click();
  await gallery.getByRole("button", { name: "Remove image" }).click();
  expect(await order(page)).toEqual([replacement, a]);
  await expect(gallery.getByRole("button", { name: "Product image 1, Primary" })).toBeVisible();
  await save.click();
  await expect(page.getByText("Product saved.")).toBeVisible({ timeout: 20_000 });
  expect(saveRequests).toBe(1);
  await page.reload();
  await expect(thumbnails(page)).toHaveCount(2);
  await waitForForm(page, "#product-name");
  expect(await order(page)).toEqual([replacement, a]);
  await expect(page.getByLabel("Product name", { exact: true })).toHaveValue("Gallery replacement fixture");
  await gallery.getByRole("button", { name: "Product image 1, Primary" }).click();
  await captureGallery(gallery, info, "desktop-en-gallery");

  const other = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const otherPage = await other.newPage();
    await signIn(otherPage, "b");
    const csrf = (await other.cookies()).find((cookie) => cookie.name === CSRF_COOKIE)!.value;
    expect((await other.request.get(replacement!)).status()).toBe(403);
    expect((await other.request.post(`/api/stores/${store.split("/").at(-1)}/media`, {
      headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: csrf },
      data: { kind: "product_image", filename: "foreign.png", contentType: "image/png", dataBase64: png.toString("base64"), operationKey: randomUUID() },
    })).status()).toBe(403);
    expect((await otherPage.goto(productPath))?.status()).toBe(404);
  } finally {
    await other.close();
  }
});
