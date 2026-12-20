import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { CSRF_COOKIE, CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { createOrderStore, SETTINGS_FIXTURE_OWNER_EMAIL } from "./fixtures/merchant-order-store";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for settings edit recovery.");

const variants = [
  {
    endpoint: "settings",
    page: "storefront",
    field: "#store-name-en",
    save: "Save settings",
    success: "Store settings saved.",
    draft: "Local storefront draft",
    later: "Storefront saved elsewhere",
    serverField: "nameEn",
    serverValue: "Storefront saved elsewhere",
  },
  {
    endpoint: "shipping-fulfillment",
    page: "shipping",
    field: "#fixed-fee",
    save: "Save shipping & fulfillment",
    success: "Shipping & fulfillment saved. New orders will use these settings.",
    draft: "25.00",
    later: "30.00",
    serverField: "fixedFeeMinor",
    serverValue: 3000,
  },
] as const;

for (const variant of variants) {
  test(`R05 ${variant.page} confirms only the original intent and never adopts a later revision`, async ({ page }) => {
    const storeId = await createOrderStore("active", [], SETTINGS_FIXTURE_OWNER_EMAIL);
    const settingsPath = `/en/app/stores/${storeId}/settings/${variant.page}`;
    const endpoint = `/api/stores/${storeId}/${variant.endpoint}`;
    await page.goto("/en/login");
    const preauth = (await page.context().cookies()).find(cookie => cookie.name === PREAUTH_COOKIE)?.value;
    expect(preauth).toBeTruthy();
    const origin = new URL(page.url()).origin;
    expect((await page.request.post("/api/auth/login", {
      headers: { origin, [CSRF_HEADER]: preauth! },
      data: {
        email: SETTINGS_FIXTURE_OWNER_EMAIL,
        password: process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple",
        locale: "en",
      },
    })).status()).toBe(200);
    const csrf = (await page.context().cookies()).find(cookie => cookie.name === CSRF_COOKIE)?.value;
    expect(csrf).toBeTruthy();
    const headers = { origin, [CSRF_HEADER]: csrf! };
    await page.goto(settingsPath);

    const save = page.getByRole("button", { name: variant.save, exact: true });
    const form = page.locator("form").filter({ has: save });
    await form.evaluate(element => new Promise<void>(resolve => {
      function check() {
        if (Object.keys(element).some(key => key.startsWith("__reactProps$"))) resolve();
        else requestAnimationFrame(check);
      }
      check();
    }));
    if (variant.page === "shipping") await page.locator('input[name="pricing-mode"][value="fixed"]').check();
    else {
      await page.locator("#store-support").fill("+201000000004");
      await page.locator("#store-greeting-ar").fill("أهلًا بالمتجر");
      await page.locator("#store-greeting-en").fill("Welcome to the store");
    }
    const input = page.locator(variant.field);
    await input.fill(variant.draft);

    const attempts: Record<string, unknown>[] = [];
    const methods: string[] = [];
    let firstRevision = -1;
    await page.route(`**${endpoint}`, async route => {
      const method = route.request().method();
      methods.push(method);
      if (method === "POST") attempts.push(route.request().postDataJSON());
      const response = await route.fetch({ maxRetries: 0 });
      if (method === "GET") {
        expect(response.headers()["cache-control"]).toBe("no-store");
        expect(await response.json()).toEqual({ settings: { id: storeId, storeId, revision: firstRevision } });
      } else if (attempts.length === 1) {
        expect(response.status()).toBe(200);
        const data = await response.json();
        firstRevision = Number(attempts[0].expectedRevision) + 1;
        expect(data.settings).toMatchObject({ id: storeId, storeId, revision: firstRevision });
        return route.abort("failed");
      } else {
        expect(response.status()).toBe(409);
      }
      return route.fulfill({ response });
    });

    await save.click();
    await expect(page.getByText("The save wasn’t confirmed.", { exact: false })).toBeVisible();
    const retry = page.getByRole("button", { name: "Retry save", exact: true });
    await expect(retry).toHaveCount(0);
    await page.getByRole("button", { name: "Check saved version", exact: true }).click();
    await expect(retry).toBeEnabled();
    expect(methods).toEqual(["POST", "GET"]);

    // Another authorized tab acts after the explicit read but before retry.
    const later = await page.request.post(endpoint, {
      headers,
      data: { ...attempts[0], [variant.serverField]: variant.serverValue, expectedRevision: firstRevision, operationKey: randomUUID() },
    });
    expect(later.status()).toBe(200);
    expect((await later.json()).settings).toMatchObject({ revision: firstRevision + 1, [variant.serverField]: variant.serverValue });

    await retry.click();
    await expect(page.getByText("Review the latest saved version", { exact: false })).toBeVisible();
    await expect(input).toHaveValue(variant.draft);
    await expect(save).toBeDisabled();
    await expect(page.getByText(variant.success, { exact: true })).toHaveCount(0);
    expect(methods).toEqual(["POST", "GET", "POST"]);
    expect(attempts[1]).toEqual(attempts[0]);

    const [review] = await Promise.all([
      page.context().waitForEvent("page"),
      page.getByRole("link", { name: "Open saved version in a new tab" }).click(),
    ]);
    await expect(review).toHaveURL(settingsPath);
    await expect(review.locator(variant.field)).toHaveValue(variant.later);
    await expect(input).toHaveValue(variant.draft);
    await review.close();
  });
}
