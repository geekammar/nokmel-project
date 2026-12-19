import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";

test.skip(!process.env.E2E_DATABASE_URL, "Requires the isolated, seeded catalog database.");

test("mobile: retry confirmed draft and lost publication without a second product", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ar/login");
  const token = (await page.context().cookies()).find((c) => c.name === PREAUTH_COOKIE)?.value;
  if (!token) throw Error("Missing test pre-auth cookie");
  const result = await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token },
    data: {
      email: "merchant-a@example.test",
      password: process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple",
      locale: "ar",
    },
  });
  expect(result.ok()).toBe(true);
  await page.goto("/ar/app");
  const href = await page
    .locator(".store-card", { hasText: /Store A|متجر أ/ })
    .getByRole("link", { name: "فتح المتجر" })
    .getAttribute("href");
  if (!href) throw Error("Missing synthetic store");
  await page.goto(href + "/products?new=1");
  const title = "شاي " + randomUUID().slice(0, 8);
  await page.getByLabel("اسم المنتج", { exact: true }).fill(title);
  await page.locator("#new-product-price").fill("15.00");
  const stock = page.locator("#new-product-stock");
  if (await stock.count()) await stock.fill("4");
  await expect(page.locator("#new-product-slug")).toBeHidden();
  // An English description can belong to an Arabic name, independent of the interface.
  await page.locator("details").filter({ has: page.locator("#new-product-name-locale") }).locator("summary").click();
  await page.locator("#new-product-description").fill("Loose black tea");
  await page.locator("#new-product-name-locale").selectOption("en");
  await page.locator("#new-product-description-locale").selectOption("en");
  await page.locator("#new-product-name-locale").selectOption("ar");
  await expect(page.locator("#new-product-description-locale")).toHaveValue("en");
  let creates = 0;
  const ids: string[] = [],
    keys: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).pathname.endsWith("/products")) creates++;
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
  await page.reload();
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
