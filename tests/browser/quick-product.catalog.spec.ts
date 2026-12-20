import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";

test.skip(!process.env.E2E_DATABASE_URL, "Requires the isolated, seeded catalog database.");

async function openQuickProduct(page: Page, locale: "ar" | "en" = "ar") {
  await page.goto(`/${locale}/login`);
  const token = (await page.context().cookies()).find((c) => c.name === PREAUTH_COOKIE)?.value;
  if (!token) throw Error("Missing test pre-auth cookie");
  const result = await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token },
    data: {
      email: "merchant-a@example.test",
      password: process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple",
      locale,
    },
  });
  expect(result.ok()).toBe(true);
  await page.goto(`/${locale}/app`);
  const href = await page
    .locator(".store-card", { hasText: /Store A|متجر أ/ })
    .getByRole("link", { name: locale === "ar" ? "فتح المتجر" : "Open store" })
    .getAttribute("href");
  if (!href) throw Error("Missing synthetic store");
  await page.goto(href + "/products?new=1");
}

for (const locale of ["ar", "en"] as const) {
  test(`mobile: one product content language or a deliberate description override (${locale})`, async ({ page }) => {
    test.setTimeout(90_000);
    const ar = locale === "ar";
    await page.setViewportSize({ width: 360, height: 800 });
    await openQuickProduct(page, locale);
    const name = ar ? `Jasmine ${randomUUID().slice(0, 8)}` : `عطر ${randomUUID().slice(0, 8)}`;
    const description = "A light amber blend";
    const title = page.locator("#new-product-name");
    const language = page.locator("#new-product-name-locale");
    const price = page.locator("#new-product-price");
    const text = page.locator("#new-product-description");
    const advanced = page.locator("details").filter({ has: text }).locator(":scope > summary");
    const override = page.locator("#new-product-description-locale");
    const changeDescription = page.locator("#new-product-description-language > summary");
    const currency = new Intl.DisplayNames(locale, { type: "currency" }).of("EGP");
    await expect(language).toHaveAccessibleName(ar ? "لغة محتوى المنتج" : "Product content language");
    await expect(price).toHaveAccessibleName(new RegExp(`^${ar ? "السعر" : "Price"} \\(\\s*${currency}\\s*\\)$`));
    await expect(changeDescription).toHaveCount(0);
    await title.fill(name);
    await price.fill("19.25");
    if (await page.locator("#new-product-stock").count()) await page.locator("#new-product-stock").fill("4");

    await advanced.click();
    await text.fill(description);
    await expect(override).toBeHidden();
    await language.selectOption(ar ? "en" : "ar");
    if (!ar) {
      await changeDescription.click();
      await override.selectOption("en");
      await expect(language).toHaveAccessibleName("Name language");
      await expect(changeDescription).toContainText("English");
      await override.selectOption("");
      await expect(changeDescription).toBeFocused();
      await expect(override).toBeHidden();
      await expect(language).toHaveAccessibleName("Product content language");
      await changeDescription.click();
      await override.selectOption("en");
    }

    // Normal tab recovery preserves the merchant's selections without
    // changing either original string or re-deriving locales from the UI.
    await page.reload();
    await expect(title).toHaveValue(name);
    await expect(language).toHaveValue(ar ? "en" : "ar");
    await advanced.click();
    await expect(text).toHaveValue(description);
    if (!ar) {
      await expect(override).toBeVisible();
      await expect(override).toHaveValue("en");
    }

    const [request] = await Promise.all([
      page.waitForRequest(req => req.method() === "POST" && /\/api\/stores\/[^/]+\/products$/.test(new URL(req.url()).pathname)),
      page.getByRole("button", { name: ar ? "حفظ كمسودة" : "Save as draft", exact: true }).click(),
    ]);
    expect(request.postDataJSON()).toMatchObject({
      name, description, nameLocale: ar ? "en" : "ar", descriptionLocale: "en", priceMinor: 1925,
    });
    await expect(page.locator(".badge-draft")).toBeVisible();
    await expect(page.locator("#product-name-locale")).toHaveValue(ar ? "en" : "ar");
    await expect(page.locator("#product-description-locale")).toHaveValue("en");
  });
}

test("mobile: retry confirmed draft and lost publication without a second product", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await openQuickProduct(page);
  const title = "شاي " + randomUUID().slice(0, 8);
  await page.getByLabel("اسم المنتج", { exact: true }).fill(title);
  await page.locator("#new-product-price").fill("12,50");
  const stock = page.locator("#new-product-stock");
  if (await stock.count()) await stock.fill("٤");
  await expect(page.locator("#new-product-slug")).toBeHidden();
  // An English description can belong to an Arabic name, independent of the interface.
  await page.locator("details").filter({ has: page.locator("#new-product-description") }).locator(":scope > summary").click();
  await page.locator("#new-product-description").fill("Loose black tea");
  await page.locator("#new-product-name-locale").selectOption("ar");
  await page.locator("#new-product-description-language > summary").click();
  await page.locator("#new-product-description-locale").selectOption("en");
  await expect(page.locator("#new-product-description-locale")).toHaveValue("en");
  const sale = page.getByRole("checkbox", { name: "متاح للبيع", exact: true });
  const featured = page.getByRole("checkbox", { name: "أبرز المنتج في العروض", exact: true });
  await expect(sale).toBeChecked();
  await expect(featured).not.toBeChecked();
  await sale.uncheck();
  await featured.check();
  let creates = 0;
  const ids: string[] = [],
    keys: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname.endsWith("/products")) {
      creates++;
      expect(req.postDataJSON()).toMatchObject({ priceMinor: 1250, saleEnabled: false, featuredOffer: true });
      if (req.postDataJSON().onHand !== undefined) expect(req.postDataJSON().onHand).toBe(4);
    }
  });
  await page.route("**/api/stores/*/products/*/publish", async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    const data = (await response.json()) as { product: { id: string } };
    ids.push(data.product.id);
    keys.push(route.request().postDataJSON().operationKey);
    if (ids.length === 1) return route.abort();
    await route.fulfill({ response });
  });
  await page.getByRole("button", { name: "إضافة المنتج ونشره" }).click();
  await expect(page.getByText("تم حفظ المنتج. أعد محاولة النشر أو افتح المنتج لمراجعته.")).toBeVisible();
  // A tab reload must resume the already saved product using the original revision/key.
  const saved = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find((entry) => entry.startsWith("nokmel:quick-product:") && entry.endsWith(":recovery"));
    return key ? JSON.parse(sessionStorage.getItem(key) ?? "null") : null;
  });
  expect(saved).toMatchObject({
    version: 2,
    attempt: { input: { saleEnabled: false, featuredOffer: true }, saved: { id: ids[0], revision: 0 } },
  });
  await page.reload();
  await page.locator("details").filter({ has: page.locator("#new-product-description") }).locator(":scope > summary").click();
  await expect(sale).not.toBeChecked();
  await expect(featured).toBeChecked();
  await page.getByRole("button", { name: "إعادة المحاولة" }).click();
  await expect(page.locator(".badge-published")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("اسم المنتج", { exact: true })).toHaveValue(title);
  await expect(page.locator("#product-description")).toHaveValue("Loose black tea");
  await expect(page.locator("#product-description-locale")).toHaveValue("en");
  await expect(page.locator("#product-name-locale")).toHaveValue("ar");
  expect(creates).toBe(1);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
  expect(keys[0]).toBeTruthy();
  expect(keys[0]).toBe(keys[1]);
});

test("does not replay or publish a mismatched legacy price checkpoint", async ({ page }) => {
  test.setTimeout(90_000);
  await openQuickProduct(page);
  await page.locator("#new-product-name").fill("سعر تجريبي");
  await page.locator("#new-product-price").fill("12,50");
  await expect.poll(() => page.evaluate(() => Object.keys(sessionStorage).some(key =>
    key.startsWith("nokmel:quick-product:") && sessionStorage.getItem(key)?.includes("12,50")))).toBeTruthy();
  await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(key => key.startsWith("nokmel:quick-product:") &&
      sessionStorage.getItem(key)?.includes("12,50"))!;
    sessionStorage.setItem(key + ":recovery", JSON.stringify({
      intent: "publish", createKey: crypto.randomUUID(), publishKey: crypto.randomUUID(),
      input: { name: "سعر تجريبي", nameLocale: "ar", description: "", descriptionLocale: "ar", priceMinor: 125000, imageMediaIds: [] },
    }));
  });
  const writes: string[] = [];
  page.on("request", req => { if (req.method() === "POST" && /\/products(?:$|\/)/.test(req.url())) writes.push(req.url()); });
  await page.reload();
  await expect(page.getByText(/سعر المحاولة السابقة مختلف/)).toBeVisible();
  await expect(page.getByRole("button", { name: "إعادة المحاولة" })).toBeDisabled();
  await page.locator("form.product-create-form, .product-create-actions").last().evaluate(el =>
    el.closest("form")?.requestSubmit());
  expect(writes).toEqual([]);
  await page.getByRole("button", { name: /راجعت المنتجات/ }).click();
  await expect(page.locator("#new-product-price")).toHaveValue("12,50");
  await expect(page.locator("#new-product-price")).toBeEditable();
});

for (const failure of ["denied", "quota", "ignored-write"] as const) {
  test(`no create is posted when durable draft recovery is unavailable: ${failure}`, async ({ page }) => {
    test.setTimeout(90_000);
    await openQuickProduct(page);
    await page.locator("#new-product-name").fill("قبل الحفظ");
    await page.locator("#new-product-price").fill("18");
    const stock = page.locator("#new-product-stock");
    if (await stock.count()) await stock.fill("5");
    // Limit the failure to this feature's checkpoint, not unrelated session/CSRF state.
    await page.evaluate(mode => {
      const get = Storage.prototype.getItem, set = Storage.prototype.setItem;
      Storage.prototype.getItem = function (key) {
        if (this === sessionStorage && key.endsWith(":recovery") && mode === "denied")
          throw new DOMException("test only", "SecurityError");
        return get.call(this, key);
      };
      Storage.prototype.setItem = function (key, value) {
        if (this === sessionStorage && key.endsWith(":recovery")) {
          if (mode === "quota") throw new DOMException("test only", "QuotaExceededError");
          if (mode === "ignored-write") return;
        }
        return set.call(this, key, value);
      };
    }, failure);
    let creates = 0;
    page.on("request", request => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/products")) creates++;
    });
    await page.getByRole("button", { name: "إضافة المنتج ونشره" }).click();
    await expect(page.getByText(/تعذّر حفظ تقدّم العملية في هذا التبويب/)).toBeVisible();
    await expect(page.locator("#new-product-name")).toHaveValue("قبل الحفظ");
    await expect(page.locator("#new-product-name")).toBeEnabled();
    expect(creates).toBe(0);
  });
}

test("saved draft checkpoint quota failure retains the original key and stops before publication", async ({ page }) => {
  test.setTimeout(90_000);
  await openQuickProduct(page);
  const name = "عطر " + randomUUID().slice(0, 8);
  await page.locator("#new-product-name").fill(name);
  await page.locator("#new-product-price").fill("24");
  const stock = page.locator("#new-product-stock");
  if (await stock.count()) await stock.fill("5");
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (this === sessionStorage && key.endsWith(":recovery") && JSON.parse(value).saved)
        throw new DOMException("test only", "QuotaExceededError");
      return set.call(this, key, value);
    };
  });
  const creates: string[] = [], ids: string[] = [];
  let publishes = 0;
  page.on("request", request => {
    if (request.method() !== "POST") return;
    const path = new URL(request.url()).pathname;
    if (path.endsWith("/products")) creates.push(request.postDataJSON().operationKey);
    if (path.endsWith("/publish")) publishes++;
  });
  await page.route("**/api/stores/*/products", async route => {
    const response = await route.fetch();
    const product = (await response.json()).product;
    if (product) ids.push(product.id);
    await route.fulfill({ response });
  });
  await page.getByRole("button", { name: "إضافة المنتج ونشره" }).click();
  await expect(page.getByText(/تعذّر حفظ تقدّم العملية في هذا التبويب/)).toBeVisible();
  expect(publishes).toBe(0);
  const original = await page.evaluate(() => {
    const key = Object.keys(sessionStorage).find(k => k.endsWith(":recovery"));
    return key ? JSON.parse(sessionStorage.getItem(key)!) : null;
  });
  expect(original).toMatchObject({ createKey: creates[0], intent: "publish" });
  expect(original.saved).toBeUndefined();
  await page.reload(); // Native storage works again; only the original durable identity is available.
  await page.getByRole("button", { name: "إعادة المحاولة" }).click();
  await expect(page.locator(".badge-published")).toBeVisible({ timeout: 30_000 });
  expect(creates).toEqual([original.createKey, original.createKey]);
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
  expect(publishes).toBe(1);
});
