import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { CSRF_COOKIE, CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for merchant edit recovery tests.");

async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector("form, .order-actions, .channel-panel");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function login(page: Page, email: string, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  const preauth = (await page.context().cookies()).find(
    (cookie) => cookie.name === PREAUTH_COOKIE,
  )?.value;
  if (!preauth) throw new Error("The login page did not issue a pre-authentication cookie.");
  const response = await page.request.post("/api/auth/login", {
    headers: {
      origin: new URL(page.url()).origin,
      [CSRF_HEADER]: preauth,
    },
    data: { email, password, locale },
  });
  expect(response.status()).toBe(200);
  await page.goto(`/${locale}/app`);
  await expect(page).toHaveURL(new RegExp(`/${locale}/app$`));
}

async function openStore(page: Page, name: RegExp, locale: "ar" | "en") {
  const link = page.locator(".store-card", { hasText: name })
    .getByRole("link", { name: locale === "ar" ? "فتح المتجر" : "Open store" });
  const href = await link.getAttribute("href");
  if (!href) throw new Error("The store card did not expose a destination.");
  await page.goto(new URL(href, page.url()).toString(), { waitUntil: "domcontentloaded" });
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

test("R05 category edit times out, checks first and retries only the exact lost save", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-h@example.test", "en");
  await openStore(page, /Store H|متجر ح/, "en");
  const storeId = storeIdOf(page);
  await page.goto(`/en/app/stores/${storeId}/products/categories`);
  await waitForHydration(page);

  const initial = "Category " + randomUUID().slice(0, 8);
  await page.getByLabel("Category name in English").fill(initial);
  const [created] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/api/stores/${storeId}/categories`),
    page.getByRole("button", { name: "Add category", exact: true }).click(),
  ]);
  const { category: { id } } = await created.json();
  const endpoint = `/api/stores/${storeId}/categories/${id}`;
  expect((await page.request.get(endpoint)).status()).toBe(200);
  const row = page.getByRole("listitem").filter({ hasText: initial });
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = row.getByLabel("Category name in English");
  const submitted = initial + " saved";
  await edit.fill(submitted);

  const attempts: Record<string, unknown>[] = [];
  const methods: string[] = [];
  let releaseHung!: () => void;
  const hung = new Promise<void>(resolve => { releaseHung = resolve; });
  await page.route(`**${endpoint}`, async route => {
    const method = route.request().method();
    methods.push(method);
    if (method === "GET") {
      const response = await route.fetch();
      expect(response.headers()["cache-control"]).toBe("no-store");
      expect(await response.json()).toEqual({ category: { id, storeId, revision: 1 } });
      return route.fulfill({ response });
    }
    attempts.push(route.request().postDataJSON());
    const response = await route.fetch({ maxRetries: 0 });
    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data.category).toMatchObject({ nameEn: submitted, revision: 1, replayed: attempts.length > 1 });
    if (attempts.length === 1) {
      await hung;
      await route.abort("failed").catch(() => { /* The timeout already aborted the browser request. */ });
    } else await route.fulfill({ response });
  });
  await row.getByRole("button", { name: "Save", exact: true }).click();
  try {
    await expect(row.getByText("The save wasn’t confirmed.", { exact: false })).toBeVisible({ timeout: 24_000 });
  } finally {
    releaseHung();
  }
  const check = row.getByRole("button", { name: "Check saved version", exact: true });
  const retry = row.getByRole("button", { name: "Retry save", exact: true });
  await expect(edit).toHaveValue(submitted);
  await edit.fill(submitted + " newer local edit");
  await expect(check).toBeDisabled();
  await expect(row.getByRole("link", { name: "Open saved version in a new tab" })).toHaveAttribute("target", "_blank");
  expect(methods).toEqual(["POST"]);
  await edit.fill(submitted);
  await expect(retry).toHaveCount(0);
  await check.click();
  await expect(retry).toBeEnabled();
  expect(methods).toEqual(["POST", "GET"]);
  await retry.click();
  await expect(row.getByText(submitted, { exact: true })).toBeVisible();
  await expect(row.getByText("Saved.", { exact: true })).toBeVisible();
  expect(methods).toEqual(["POST", "GET", "POST"]);
  expect(attempts[1]).toEqual(attempts[0]);
});

test("R05 shipping edit keeps the draft for review after lost acknowledgment and a later saved fee", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-d@example.test", "en");
  await openStore(page, /Store D|متجر د/, "en");
  const storeId = storeIdOf(page);
  const settings = `/en/app/stores/${storeId}/settings/shipping`;
  const csrf = (await page.context().cookies()).find(cookie => cookie.name === CSRF_COOKIE)?.value;
  expect(csrf).toBeTruthy();
  const headers = { origin: new URL(page.url()).origin, [CSRF_HEADER]: csrf! };
  const nameEn = "Recovery " + randomUUID().slice(0, 8);
  const command = { nameAr: "مجموعة اختبار", nameEn, feeMinor: 2000, destinations: [], enabled: true };
  const created = await page.request.post(`/api/stores/${storeId}/zones`, {
    data: { ...command, operationKey: randomUUID() }, headers,
  });
  expect(created.status()).toBe(201);
  const { zone: { id } } = await created.json();
  const endpoint = `/api/stores/${storeId}/zones/${id}`;
  const initial = await page.request.get(endpoint);
  expect(initial.status()).toBe(200);
  expect(initial.headers()["cache-control"]).toBe("no-store");
  expect(await initial.json()).toEqual({ zone: { id, storeId, revision: 0 } });
  await page.goto(settings);
  await waitForHydration(page);
  const fee = page.locator(`#zone-fee-${id}`);
  const row = page.locator(".zone-row").filter({ has: fee });
  await page.locator(".shipping-zone-disclosure").filter({ has: fee }).locator("summary").click();
  await expect(fee).toBeVisible();
  await fee.fill("25.00");
  const attempts: Record<string, unknown>[] = [];
  const methods: string[] = [];
  await page.route(`**${endpoint}`, async route => {
    const method = route.request().method();
    methods.push(method);
    if (method === "GET") {
      const response = await route.fetch();
      expect(await response.json()).toEqual({ zone: { id, storeId, revision: 1 } });
      return route.fulfill({ response });
    }
    attempts.push(route.request().postDataJSON());
    const response = await route.fetch({ maxRetries: 0 });
    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data.zone).toMatchObject(attempts.length === 1
      ? { feeMinor: 2500, revision: 1, replayed: false }
      : { feeMinor: 3000, revision: 2, replayed: true });
    if (attempts.length === 1) await route.abort("failed");
    else await route.fulfill({ response });
  });
  await row.getByRole("button", { name: "Save group", exact: true }).click();
  await expect(row.getByText("The save wasn’t confirmed.", { exact: false })).toBeVisible({ timeout: 20_000 });
  expect(methods).toEqual(["POST"]);
  const retry = row.getByRole("button", { name: "Retry save", exact: true });
  await expect(retry).toHaveCount(0);
  await row.getByRole("button", { name: "Check saved version", exact: true }).click();
  await expect(retry).toBeEnabled();
  expect(methods).toEqual(["POST", "GET"]);
  // The fresh read cannot authorize overwriting a later concurrent update.
  const later = await page.request.post(endpoint, {
    data: { ...command, feeMinor: 3000, expectedRevision: 1, operationKey: randomUUID() }, headers,
  });
  expect(later.status()).toBe(200);
  await retry.click();
  await expect(row.getByText("Review the latest saved version", { exact: false })).toBeVisible();
  await expect(fee).toHaveValue("25.00");
  await expect(row.getByText("Shipping group saved.", { exact: true })).toHaveCount(0);
  const [review] = await Promise.all([
    page.context().waitForEvent("page"), row.getByRole("link", { name: "Open saved version in a new tab" }).click(),
  ]);
  await expect(review).toHaveURL(settings);
  await expect(review.locator(`#zone-fee-${id}`)).toHaveValue("30.00");
  await expect(fee).toHaveValue("25.00");
  await expect(row.getByRole("button", { name: "Save group", exact: true })).toBeDisabled();
  expect(methods).toEqual(["POST", "GET", "POST"]);
  expect(attempts[1]).toEqual(attempts[0]);
  await review.close();
});

test("R05 category cancel after lost acknowledgment requires fresh data before editing again", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-h@example.test", "en");
  await openStore(page, /Store H|متجر ح/, "en");
  const storeId = storeIdOf(page);
  const categoriesPath = `/en/app/stores/${storeId}/products/categories`;
  const endpoint = `/api/stores/${storeId}/categories`;
  const csrf = (await page.context().cookies()).find(cookie => cookie.name === CSRF_COOKIE)?.value;
  expect(csrf).toBeTruthy();
  const initial = "Cancel recovery " + randomUUID().slice(0, 8);
  const created = await page.request.post(endpoint, {
    data: { nameEn: initial, operationKey: randomUUID() },
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: csrf! },
  });
  expect(created.status()).toBe(201);
  const { category: { id } } = await created.json();
  const target = `${endpoint}/${id}`;
  expect((await page.request.get(target)).status()).toBe(200);
  await page.goto(categoriesPath);
  await waitForHydration(page);

  const row = page.getByRole("listitem").filter({ hasText: initial });
  await row.getByRole("button", { name: "Edit", exact: true }).click();
  const submitted = initial + " saved";
  await row.getByLabel("Category name in English").fill(submitted);
  let writes = 0;
  page.context().on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === target) writes++;
  });
  await page.route(`**${target}`, async route => {
    const res = await route.fetch({ maxRetries: 0 });
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ category: { nameEn: submitted, revision: 1, replayed: false } });
    await route.abort("failed");
  });
  await row.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row.getByText("The save wasn’t confirmed.", { exact: false })).toBeVisible({ timeout: 20_000 });
  await row.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(row.getByLabel("Category name in English")).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
  await expect(row.getByRole("button", { name: "Disable", exact: true })).toBeDisabled();
  await expect(row.getByText("Draft closed.", { exact: false })).toBeVisible();
  expect(writes).toBe(1);

  const [latest] = await Promise.all([
    page.context().waitForEvent("page"),
    row.getByRole("link", { name: "Open saved version in a new tab" }).click(),
  ]);
  await expect(latest).toHaveURL(categoriesPath);
  await waitForHydration(latest);
  const freshRow = latest.getByRole("listitem").filter({ hasText: submitted });
  const edit = freshRow.getByRole("button", { name: "Edit", exact: true });
  await edit.click();
  await expect(freshRow.getByLabel("Category name in English")).toHaveValue(submitted);
  // Ordinary cancellation of an unsent edit still permits using the row.
  await freshRow.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(edit).toBeEnabled();
  await expect(row.getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
  expect(writes).toBe(1);
  await latest.close();
});
