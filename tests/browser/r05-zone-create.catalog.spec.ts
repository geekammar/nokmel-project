import { merchantStorePath } from "./fixtures/merchant-landing";
import { createHash, randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { canonicalShippingZoneCreateValues, SHIPPING_ZONE_CREATE_DIGEST_HEADER, SHIPPING_ZONE_CREATE_KEY_HEADER, SHIPPING_ZONE_CREATE_TAB_PREFIX, type ShippingZoneCreateValues } from "../../src/shared/shipping-zone-create";

async function clickInView(button: Locator) {
  await button.evaluate(node => node.scrollIntoView({ block: "center" }));
  await button.click();
}

function commandDigest(values: ShippingZoneCreateValues) {
  return createHash("sha256").update(canonicalShippingZoneCreateValues(values)).digest("hex");
}

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for merchant shipping creation recovery.");

async function navigateToMerchantPage(page: Page, destination: string, reload = false) {
  const target = new URL(destination, page.url()).href;
  try {
    if (reload) await page.reload({ waitUntil: "commit" });
    else await page.goto(target, { waitUntil: "commit" });
  } catch (error) {
    // A resumed merchant shell can finish the same navigation itself. Never
    // accept an aborted navigation unless the exact intended page is loaded.
    if (!(error instanceof Error) || !error.message.includes("net::ERR_ABORTED")) throw error;
  }
  await expect(page).toHaveURL(target);
}

async function openShipping(page: Page, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  const preauth = (await page.context().cookies()).find(cookie => cookie.name === PREAUTH_COOKIE)?.value;
  if (!preauth) throw new Error("Expected the sign-in page pre-authentication cookie.");
  const login = await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: preauth },
    data: { email: "merchant-d@example.test", password: process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple", locale },
  });
  expect(login.status()).toBe(200);
  await page.goto(`/${locale}/app`, {waitUntil:"domcontentloaded"});
  const href = await merchantStorePath(page, /Store D|متجر د/);
  if (!href) throw new Error("Expected an authorized store.");
  const store = new URL(href, page.url()).pathname;
  const endpoint = `/api/stores/${store.split("/")[4]}/zones`;
  // Warm the exact existing GET/POST route so an intentional lost
  // acknowledgment is not confused with a cold development compilation.
  const empty = await page.request.get(endpoint, { headers: { [SHIPPING_ZONE_CREATE_KEY_HEADER]: randomUUID(), [SHIPPING_ZONE_CREATE_DIGEST_HEADER]: "0".repeat(64) } });
  expect(empty.status()).toBe(200);
  expect(await empty.json()).toEqual({ receipt: { status: "missing" } });
  await navigateToMerchantPage(page, store + "/settings/shipping");
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return Boolean(form && Object.keys(form).some(key => key.startsWith("__reactProps$")));
  });
  await page.getByRole("button", { name: locale === "ar" ? "إضافة مجموعة شحن" : "Add a shipping group", exact: true }).click();
  return endpoint;
}

test("R05 shipping group create reads the committed original fee after a lost acknowledgment, without another write", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const endpoint = await openShipping(page, "en");
  const name = "Recovery " + randomUUID().slice(0, 8);
  const fee = page.locator("#new-zone-fee");
  await page.locator("#new-zone-ar").fill("منطقة اختبار");
  await page.locator("#new-zone-en").fill(name);
  await fee.fill("25.00");
  const methods: string[] = [];
  let key = "";
  let digest = "";
  await page.route(`**${endpoint}`, async route => {
    const request = route.request();
    methods.push(request.method());
    const response = await route.fetch({ maxRetries: 0 });
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      key = body.operationKey;
      digest = commandDigest(body);
      expect(response.status()).toBe(201);
      expect(await response.json()).toMatchObject({ zone: { nameEn: name, feeMinor: 2500, revision: 0, replayed: false } });
      return route.abort("failed");
    }
    expect(request.headers()[SHIPPING_ZONE_CREATE_KEY_HEADER]).toBe(key);
    expect(request.headers()[SHIPPING_ZONE_CREATE_DIGEST_HEADER]).toBe(digest);
    expect(new URL(request.url()).search).toBe("");
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(await response.json()).toMatchObject({ receipt: { status: "saved", feeMinor: 2500 } });
    return route.fulfill({ response });
  });
  await clickInView(page.getByRole("button", { name: "Add group", exact: true }));
  await expect(page.getByText("The add wasn’t confirmed.", { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(fee).toBeDisabled();
  await expect(fee).toHaveValue("25.00");
  await expect(page.getByRole("button", { name: "Add group", exact: true })).toHaveCount(0);
  expect(methods).toEqual(["POST"]);

  await clickInView(page.getByRole("button", { name: "Check saved version", exact: true }));
  await expect(page.getByText(/Shipping group saved with a verified fee of.*25\.00/u)).toBeVisible();
  await expect(page.locator(".zone-row").locator(`input[value="${name}"]`)).toHaveCount(1);
  const row = page.locator(".zone-row").filter({ has: page.locator(`input[value="${name}"]`) });
  await page.locator(".shipping-zone-disclosure").filter({ has: row }).locator("summary").click();
  await expect(row.getByLabel("Shipping fee", { exact: true })).toHaveValue("25.00");
  await expect(fee).toHaveValue("");
  await expect(fee).toBeEnabled();
  expect(methods).toEqual(["POST", "GET"]);
});

test("R05 shipping group create checks a missing receipt then retries only the exact original Arabic form", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const endpoint = await openShipping(page, "ar");
  const name = "Recovery " + randomUUID().slice(0, 8);
  const fee = page.locator("#new-zone-fee");
  await page.locator("#new-zone-ar").fill("مجموعة اختبار");
  await page.locator("#new-zone-en").fill(name);
  await fee.fill("٢٥٫٥٠");
  const methods: string[] = [];
  const payloads: Record<string, unknown>[] = [];
  await page.route(`**${endpoint}`, async route => {
    const request = route.request();
    methods.push(request.method());
    if (request.method() === "POST") {
      payloads.push(request.postDataJSON());
      if (payloads.length === 1) return route.abort("failed");
      const response = await route.fetch({ maxRetries: 0 });
      expect(response.status()).toBe(201);
      expect(await response.json()).toMatchObject({ zone: { nameEn: name, feeMinor: 2550, revision: 0, replayed: false } });
      return route.fulfill({ response });
    }
    expect(request.headers()[SHIPPING_ZONE_CREATE_KEY_HEADER]).toBe(payloads[0].operationKey);
    expect(request.headers()[SHIPPING_ZONE_CREATE_DIGEST_HEADER])
      .toBe(commandDigest(payloads[0] as unknown as ShippingZoneCreateValues));
    const response = await route.fetch();
    expect(await response.json()).toEqual({ receipt: { status: "missing" } });
    return route.fulfill({ response });
  });
  await clickInView(page.getByRole("button", { name: "إضافة مجموعة", exact: true }));
  const retry = page.getByRole("button", { name: "إعادة إضافة نفس المجموعة", exact: true });
  await expect(page.getByText("لم يتأكد حفظ المجموعة.", { exact: false })).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(fee).toBeDisabled();
  await expect(fee).toHaveValue("٢٥٫٥٠");
  await clickInView(page.getByRole("button", { name: "تحقّق من آخر نسخة", exact: true }));
  await expect(retry).toBeEnabled();
  expect(methods).toEqual(["POST", "GET"]);
  await clickInView(retry);
  await expect(page.getByText("تأكد حفظ مجموعة الشحن برسوم", { exact: false })).toBeVisible();
  const row = page.locator(".zone-row").filter({ has: page.locator(`input[value="${name}"]`) });
  await expect(row).toHaveCount(1);
  await page.locator(".shipping-zone-disclosure").filter({ has: row }).locator("summary").click();
  await expect(row.getByLabel("رسوم الشحن", { exact: true })).toHaveValue("25.50");
  expect(methods).toEqual(["POST", "GET", "POST"]);
  expect(payloads[1]).toEqual(payloads[0]);
});

for (const acknowledgedConflict of [false, true]) {
  test(`R05 shipping group create refuses different destinations at the same fee (explicit conflict: ${acknowledgedConflict})`, async ({ page }) => {
    test.setTimeout(120_000);
    const endpoint = await openShipping(page, "en");
    const name = "Recovery mismatch " + randomUUID().slice(0, 8);
    const intended = "Intended destination " + randomUUID().slice(0, 8);
    const modified = "Different destination " + randomUUID().slice(0, 8);
    await page.locator("#new-zone-ar").fill("منطقة اختبار");
    await page.locator("#new-zone-en").fill(name);
    const destination = page.locator("#new-zone-destinations");
    await destination.fill(intended);
    await destination.press("Enter");
    await page.locator("#new-zone-fee").fill("25.00");
    const methods: string[] = [];
    await page.route(`**${endpoint}`, async route => {
      const method = route.request().method();
      methods.push(method);
      if (method === "GET") {
        const status = await route.fetch();
        expect(await status.json()).toEqual({ receipt: { status: "review" } });
        return route.fulfill({ response: status });
      }
      const command = route.request().postDataJSON();
      // Synthetic fixture: the authenticated operation receipt is for a
      // different valid destination, even though its fee and key agree.
      const persisted = await route.fetch({ postData: { ...command, destinations: [modified] } });
      expect(persisted.status()).toBe(201);
      if (!acknowledgedConflict) return route.abort("failed");
      const rejected = await route.fetch({ postData: command });
      expect(rejected.status()).toBe(409);
      expect(await rejected.json()).toEqual({ error: { code: "conflict" } });
      return route.fulfill({ response: rejected });
    });
    await clickInView(page.getByRole("button", { name: "Add group", exact: true }));
    const check = page.getByRole("button", { name: "Check saved version", exact: true });
    if (!acknowledgedConflict) {
      await expect(check).toBeEnabled();
      await clickInView(check);
    }
    await expect(page.getByText("Couldn’t confirm this group with the original values.", { exact: false })).toBeVisible();
    await expect(check).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Retry adding the same group", exact: true })).toHaveCount(0);
    await expect(page.getByText(/verified fee of/)).toHaveCount(0);
    await expect(page.getByText(intended, { exact: true })).toBeVisible();
    expect(methods).toEqual(acknowledgedConflict ? ["POST"] : ["POST", "GET"]);
  });
}

for (const scenario of ["missing", "committed", "different"] as const) {
  test(`R05 shipping group hard reload checks the original commitment (${scenario})`, async ({ page }) => {
    test.setTimeout(120_000);
    const endpoint = await openShipping(page, "en");
    const name = "Reload recovery " + randomUUID().slice(0, 8);
    const originalName = page.locator("#new-zone-en");
    const fee = page.locator("#new-zone-fee");
    await page.locator("#new-zone-ar").fill("منطقة اختبار");
    await originalName.fill(name);
    await fee.fill("37.25");
    const methods: string[] = [];
    const submitted: (ShippingZoneCreateValues & { operationKey: string })[] = [];
    await page.route(`**${endpoint}`, async route => {
      const request = route.request();
      methods.push(request.method());
      if (request.method() === "POST") {
        const payload = request.postDataJSON();
        submitted.push(payload);
        if (submitted.length > 1) {
          const result = await route.fetch();
          expect(result.status()).toBe(201);
          expect(payload.operationKey).toBe(submitted[0].operationKey);
          expect(commandDigest(payload)).toBe(commandDigest(submitted[0]));
          return route.fulfill({ response: result });
        }
        if (scenario !== "missing") {
          const result = await route.fetch(scenario === "different" ? { postData: { ...payload, nameEn: name + " changed" } } : {});
          expect(result.status()).toBe(201);
        }
        return route.abort("failed");
      }
      expect(request.headers()[SHIPPING_ZONE_CREATE_KEY_HEADER]).toBe(submitted[0].operationKey);
      expect(request.headers()[SHIPPING_ZONE_CREATE_DIGEST_HEADER])
        .toBe(methods.filter(item => item === "GET").length === 1 ? undefined : commandDigest(submitted[0]));
      const result = await route.fetch();
      expect(await result.json()).toMatchObject({ receipt: scenario === "missing"
        ? { status: "missing" } : { status: "previously-saved", feeMinor: 3725 } });
      return route.fulfill({ response: result });
    });
    await clickInView(page.getByRole("button", { name: "Add group", exact: true }));
    await expect(page.getByRole("button", { name: "Check saved version", exact: true })).toBeEnabled();
    async function tabMarkers() {
      return page.evaluate(prefix => Object.keys(sessionStorage).filter(key => key.startsWith(prefix))
        .map(key => ({ key, value: JSON.parse(sessionStorage.getItem(key)!) })), SHIPPING_ZONE_CREATE_TAB_PREFIX);
    }
    const marker = await tabMarkers();
    expect(marker).toEqual([{ key: expect.stringMatching(/:[0-9a-f]{64}$/),
      value: { key: submitted[0].operationKey, commitment: expect.stringMatching(/^[0-9a-f]{64}$/) } }]);
    expect(JSON.stringify(marker)).not.toContain(name);
    expect(marker[0].value.commitment).not.toBe(commandDigest(submitted[0]));

    await navigateToMerchantPage(page, page.url(), true);
    await page.waitForFunction(() => {
      const form = document.querySelector("form");
      return Boolean(form && Object.keys(form).some(key => key.startsWith("__reactProps$")));
    });
    await clickInView(page.getByRole("button", { name: "Add a shipping group", exact: true }));
    await expect(originalName).toHaveValue("");
    const check = page.getByRole("button", { name: "Check saved version", exact: true });
    await expect(check).toBeEnabled();
    expect(methods).toEqual(["POST"]);
    await clickInView(check);
    if (scenario === "committed") {
      await expect(page.getByText(/A saved shipping group from the previous attempt was found with a fee of.*37\.25/)).toBeVisible();
      expect(await tabMarkers()).toEqual([]);
      await expect(page.getByRole("button", { name: "Add group", exact: true })).toBeEnabled();
      expect(methods).toEqual(["POST", "GET"]);
    } else if (scenario === "different") {
      await expect(page.getByText("Couldn’t confirm this group with the original values.", { exact: false })).toBeVisible();
      await expect(page.getByText(/verified fee|a saved shipping group from the previous attempt/i)).toHaveCount(0);
      expect(await tabMarkers()).toEqual(marker);
      expect(methods).toEqual(["POST", "GET"]);
    } else {
      await expect(page.getByText("No saved group from the previous attempt", { exact: false })).toBeVisible();
      await expect(page.getByRole("button", { name: "Retry adding the same group", exact: true })).toHaveCount(0);
      const verify = page.getByRole("button", { name: "Check the original values", exact: true });
      await page.locator("#new-zone-ar").fill("منطقة اختبار");
      await originalName.fill(name);
      await fee.fill("37.50");
      await clickInView(verify);
      await expect(page.getByText("These values do not match the previous attempt.", { exact: false })).toBeVisible();
      expect(methods).toEqual(["POST", "GET"]);
      expect(await tabMarkers()).toEqual(marker);

      await originalName.fill(" " + name + " ");
      await fee.fill("٣٧٫٢٥");
      await clickInView(verify);
      const retry = page.getByRole("button", { name: "Retry adding the same group", exact: true });
      await expect(retry).toBeEnabled();
      expect(methods).toEqual(["POST", "GET", "GET"]);
      await clickInView(retry);
      await expect(page.getByText(/Shipping group saved with a verified fee of.*37\.25/)).toBeVisible();
      expect(await tabMarkers()).toEqual([]);
      expect(methods).toEqual(["POST", "GET", "GET", "POST"]);
    }
  });
}
