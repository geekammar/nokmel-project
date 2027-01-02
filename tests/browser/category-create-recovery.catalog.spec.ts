import { merchantStorePath } from "./fixtures/merchant-landing";
import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { CATEGORY_CREATE_EXPECTED_HEADER, CATEGORY_CREATE_RECEIPT_HEADER, CATEGORY_CREATE_TAB_PREFIX } from "../../src/shared/category-create-recovery";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";

test.skip(!process.env.E2E_DATABASE_URL, "Catalog test fixtures are required.");
test.use({ trace: "retain-on-failure" });

async function enterStore(page: Page, locale: "en" | "ar") {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 360, height: 820 });
  await page.goto(`/${locale}/login`, { waitUntil: "domcontentloaded" });
  const token = (await page.context().cookies()).find(cookie => cookie.name === PREAUTH_COOKIE)?.value;
  expect(token).toBeTruthy();
  expect((await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token! },
    data: { email: "merchant-h@example.test", password: process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple", locale },
  })).status()).toBe(200);
  await page.goto(`/${locale}/app`, { waitUntil: "domcontentloaded" });
  const path = await merchantStorePath(page, /Store H|متجر ح/);
  expect(path).toMatch(/\/app\/stores\/[a-f\d-]+$/);
  return { path: path!, endpoint: `/api/stores/${path!.split("/").at(-1)}/categories` };
}

async function storedMarkers(page: Page) {
  return page.evaluate(prefix => Object.keys(sessionStorage)
    .filter(key => key.startsWith(prefix)).map(key => [key, sessionStorage.getItem(key)]), CATEGORY_CREATE_TAB_PREFIX);
}

test("R05 category create reads before retrying identical frozen intent when the first POST never arrives", async ({ page }) => {
  const { path, endpoint } = await enterStore(page, "en");
  await page.goto(path + "/products/categories", { waitUntil: "domcontentloaded" });
  const name = `After retry ${randomUUID().slice(0, 8)}`;
  await page.getByLabel("Category name in English").fill(name);
  const methods: string[] = [];
  let body: Record<string, unknown> | undefined;
  await page.route(`**${endpoint}`, async route => {
    const request = route.request();
    methods.push(request.method());
    if (request.method() === "GET") {
      expect(request.headers()[CATEGORY_CREATE_RECEIPT_HEADER]).toBe(body?.operationKey);
      expect(request.headers()[CATEGORY_CREATE_EXPECTED_HEADER]).toBe(createHash("sha256").update(JSON.stringify([null, "", name, true])).digest("hex"));
      // Allow one transient Playwright transport reset on this receipt GET only.
      // The deliberate lost POST and explicit, same-key retry remain untouched.
      const response = await route.fetch({ maxRetries: 1 });
      expect(response.status()).toBe(200);
      expect(response.headers()["cache-control"]).toBe("no-store");
      expect(await response.json()).toEqual({ category: null });
      await route.fulfill({ response });
    } else if (!body) {
      body = request.postDataJSON();
      await route.abort("failed");
    } else {
      expect(request.postDataJSON()).toEqual(body);
      await route.continue();
    }
  });

  await page.getByRole("button", { name: "Add category", exact: true }).click();
  const check = page.getByRole("button", { name: "Check category creation" });
  const retry = page.getByRole("button", { name: "Retry adding the category" });
  await expect(check).toBeEnabled();
  await expect(page.getByLabel("Category name in English")).toHaveValue(name);
  await expect(page.getByLabel("Category name in English")).toBeDisabled();
  expect(methods).toEqual(["POST"]);
  const markers = await storedMarkers(page);
  expect(markers).toHaveLength(1);
  expect(markers[0][1]).toMatch(new RegExp(`^${body?.operationKey}\\.[a-f0-9]{64}$`));
  expect(markers[0][0]).toMatch(new RegExp(`^${CATEGORY_CREATE_TAB_PREFIX}[0-9a-f]{64}$`));
  expect(JSON.stringify(markers)).not.toContain(name);
  expect(JSON.stringify(markers)).not.toContain(path.split("/").at(-1)!);
  await check.click();
  await expect(retry).toBeEnabled();
  expect(methods).toEqual(["POST", "GET"]);
  await retry.click();
  await expect(page.locator(".entity-list").getByText(name, { exact: true })).toHaveCount(1);
  expect(methods).toEqual(["POST", "GET", "POST"]);
  expect(await storedMarkers(page)).toEqual([]);
});

test("R05 inline creation recovers a committed category after remount, without changing or resending the product draft", async ({ page, browser }) => {
  const { path, endpoint } = await enterStore(page, "ar");
  const productPath = path + "/products?new=1";
  await page.goto(productPath, { waitUntil: "domcontentloaded" });
  const productName = `منتج اختبار ${randomUUID().slice(0, 5)}`;
  const categoryName = `قسم اختبار ${randomUUID().slice(0, 5)}`;
  await page.getByLabel("اسم المنتج", { exact: true }).fill(productName);
  await page.getByLabel("السعر").fill("150.00");
  const category = page.locator("#new-product-category");
  const previous = await category.inputValue();
  const details = page.locator(".advanced-options > summary").filter({ hasText: "تفاصيل إضافية" });
  const trigger = page.getByRole("button", { name: "أضف قسمًا هنا" });
  const name = page.getByLabel("اسم القسم بالعربية");
  const check = page.getByRole("button", { name: "تحقّق من إضافة القسم" });
  const dialog = page.getByRole("dialog", { name: "قسم جديد" });
  let key = "";
  let confirmedId = "";
  const methods: string[] = [];
  await page.route(`**${endpoint}`, async route => {
    const request = route.request();
    methods.push(request.method());
    if (request.method() === "POST") {
      key = request.postDataJSON().operationKey;
      const response = await route.fetch({ maxRetries: 0 });
      expect(response.status()).toBe(201);
      confirmedId = (await response.json()).category.id;
      return route.abort("failed");
    }
    expect(request.headers()[CATEGORY_CREATE_RECEIPT_HEADER]).toBe(key);
    expect(request.url()).not.toContain(key);
    const response = await route.fetch();
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect((await response.json()).category).toMatchObject({ id: confirmedId, nameAr: categoryName });
    return route.fulfill({ response });
  });
  await expect(details.locator("..")).not.toHaveAttribute("open", "");
  await expect(category).toBeVisible();
  await trigger.click();
  await name.fill(categoryName);
  await dialog.getByRole("button", { name: "إضافة قسم", exact: true }).click();
  await expect(check).toBeEnabled();
  await expect(category).toHaveValue(previous);
  expect(methods).toEqual(["POST"]);
  const anon = await browser.newContext({ baseURL: new URL(page.url()).origin });
  expect((await anon.request.get(endpoint, { headers: { [CATEGORY_CREATE_RECEIPT_HEADER]: key } })).status()).toBe(403);
  await anon.close();
  expect((await page.request.get(endpoint)).status()).toBe(400);
  await expect((await page.request.get(endpoint, { headers: { [CATEGORY_CREATE_RECEIPT_HEADER]: randomUUID() } })).json()).resolves.toEqual({ category: null });
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByLabel("اسم المنتج", { exact: true })).toHaveValue(productName);
  await expect(page.getByLabel("السعر")).toHaveValue("150.00");
  await expect(category).toHaveValue(previous);
  await expect(details.locator("..")).not.toHaveAttribute("open", "");
  await expect(category).toBeVisible();
  await trigger.click();
  await expect(name).toHaveValue("");
  await expect(check).toBeEnabled();
  expect(methods).toEqual(["POST"]); // Reload and opening do not read or write automatically.
  await check.click();
  await expect(dialog.getByText("القسم المحفوظ حاليًا:", { exact: false })).toContainText(categoryName);
  await expect(category).toHaveValue(previous);
  await dialog.getByRole("button", { name: "استخدم القسم المحفوظ" }).click();
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(category).toHaveValue(confirmedId);
  await expect(category.locator("option:checked")).toHaveText(categoryName);
  await expect(page.getByLabel("اسم المنتج", { exact: true })).toHaveValue(productName);
  await expect(page.getByLabel("السعر")).toHaveValue("150.00");
  await expect(page).toHaveURL(productPath);
  expect(methods).toEqual(["POST", "GET", "GET"]);
  expect(await storedMarkers(page)).toEqual([]);
});

test("R05 reload with no receipt requires manually re-entering the original; only a later click retries the same key", async ({ page }) => {
  const { path, endpoint } = await enterStore(page, "en");
  await page.goto(path + "/products/categories", { waitUntil: "domcontentloaded" });
  const name = page.getByLabel("Category name in English");
  const add = page.getByRole("button", { name: "Add category", exact: true });
  const check = page.getByRole("button", { name: "Check category creation" });
  const original = `Uncommitted category ${randomUUID().slice(0, 8)}`;
  const methods: string[] = [];
  let originalKey = "";
  await page.route(`**${endpoint}`, async route => {
    const request = route.request();
    methods.push(request.method());
    if (request.method() === "POST" && !originalKey) {
      originalKey = request.postDataJSON().operationKey;
      return route.abort("failed");
    }
    if (request.method() === "POST") {
      expect(request.postDataJSON()).toEqual({ nameAr: "", nameEn: original, enabled: true, operationKey: originalKey });
      return route.continue();
    }
    expect(request.method()).toBe("GET");
    expect(request.headers()[CATEGORY_CREATE_RECEIPT_HEADER]).toBe(originalKey);
    // The lost write is the only fault injected here. Observe an actual
    // same-scope, no-store receipt read rather than infer it from a UI timeout.
    const response = await route.fetch({ maxRetries: 0 });
    await route.fulfill({ response });
  });
  await name.fill(original);
  await add.click();
  await expect(check).toBeEnabled();
  await page.reload({ waitUntil: "domcontentloaded" });
  // The server render never emits Check: its enabled state follows restoration
  // of the opaque marker by the hydrated editor in this fresh document.
  await expect(name).toHaveValue("");
  await expect(check).toBeEnabled();
  expect(methods).toEqual(["POST"]);
  const [receipt] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "GET" &&
      new URL(response.url()).pathname === endpoint),
    check.click(),
  ]);
  expect(receipt.status()).toBe(200);
  expect(receipt.headers()["cache-control"]).toBe("no-store");
  expect(await receipt.json()).toEqual({ category: null });
  await expect(page.getByText(/Enter the original details/)).toBeVisible();
  await expect(add).toHaveCount(0);
  await name.fill("Wrong category");
  const verify = page.getByRole("button", { name: "Verify original details" });
  await verify.click();
  await expect(page.getByText(/don’t match the first attempt/)).toBeVisible();
  expect(methods).toEqual(["POST", "GET"]);
  await name.fill(original);
  await verify.click();
  const retry = page.getByRole("button", { name: "Retry adding the category" });
  await expect(retry).toBeEnabled();
  await expect(name).toBeDisabled();
  expect(methods).toEqual(["POST", "GET", "GET"]);
  await retry.click();
  await expect(page.locator(".entity-list").getByText(original, { exact: true })).toHaveCount(1);
  expect(methods).toEqual(["POST", "GET", "GET", "POST"]);
  expect(await storedMarkers(page)).toEqual([]);
});

test("R05 same-key mismatched committed content is review-only even after reload", async ({ page }) => {
  const { path, endpoint } = await enterStore(page, "en");
  const productPath = path + "/products?new=1";
  await page.goto(productPath, { waitUntil: "domcontentloaded" });
  const original = `Original input ${randomUUID().slice(0, 8)}`;
  const unrelated = `Different saved category ${randomUUID().slice(0, 8)}`;
  const product = page.getByLabel("Product name", { exact: true });
  await product.fill("Retained product draft");
  const select = page.locator("#new-product-category");
  const value = await select.inputValue();
  const details = page.locator(".advanced-options > summary").filter({ hasText: "Additional details" });
  const trigger = page.getByRole("button", { name: "Add a category here" });
  const dialog = page.getByRole("dialog", { name: "New category" });
  const methods: string[] = [];
  await page.route(`**${endpoint}`, async route => {
    const request = route.request();
    methods.push(request.method());
    if (request.method() === "POST") {
      const response = await route.fetch({
        postData: { ...request.postDataJSON(), nameEn: unrelated }, maxRetries: 0,
      });
      expect(response.status()).toBe(201);
      return route.abort("failed");
    }
    const response = await route.fetch();
    if (request.headers()[CATEGORY_CREATE_EXPECTED_HEADER]) expect(response.status()).toBe(409);
    else expect(response.status()).toBe(200);
    return route.fulfill({ response });
  });
  await expect(details.locator("..")).not.toHaveAttribute("open", "");
  await expect(select).toBeVisible();
  await trigger.click();
  await dialog.getByLabel("Category name in English").fill(original);
  await dialog.getByRole("button", { name: "Add category" }).click();
  await dialog.getByRole("button", { name: "Check category creation" }).click();
  const review = dialog.getByText(/couldn’t confirm this exact attempt/);
  await expect(review).toBeVisible();
  await expect(select).toHaveValue(value);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(details.locator("..")).not.toHaveAttribute("open", "");
  await expect(select).toBeVisible();
  await trigger.click();
  await dialog.getByRole("button", { name: "Check category creation" }).click();
  await expect(review).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Use saved category" })).toHaveCount(0);
  await expect(select).toHaveValue(value);
  await expect(product).toHaveValue("Retained product draft");
  expect(methods).toEqual(["POST", "GET", "GET"]);
});
