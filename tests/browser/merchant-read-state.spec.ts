import { expect, test } from "@playwright/test";
import { merchantReadCopy } from "../../src/i18n/merchant-read";

const store = "00000000-0000-4000-8000-000000000001";

// The shared production-build browser target intentionally has no DATABASE_URL.
// A synthetic session cookie forces a real, failing server read, without
// mutating fixture data or adding failure switches to the application.
for (const locale of ["ar", "en"] as const) {
  test(`merchant read failure and a manual retry in ${locale}`, async ({ page, context, baseURL }) => {
    const origin = new URL(baseURL!).origin;
    const path = `/${locale}/app/stores/${store}/orders`;
    await context.addCookies([{
      name: "__Host-nokmel_session", value: "synthetic-read-test", domain: new URL(origin).hostname, path: "/", secure: true, httpOnly: true,
    }]);
    const writes: string[] = [];
    page.on("request", req => {
      if (new URL(req.url()).origin === origin && !["GET", "HEAD", "OPTIONS"].includes(req.method())) {
        writes.push(req.method());
      }
    });
    await page.goto(path);
    const copy = merchantReadCopy[locale];
    await expect(page.getByRole("heading", { name: copy.title })).toBeVisible();
    await expect(page.getByRole("region", { name: copy.title }).getByRole("alert")).toHaveText(copy.error);
    await expect(page.locator("body")).not.toContainText("DATABASE_URL");
    // Remove only the fake identity. A real retry must re-read the route and
    // obey its normal sign-in redirect instead of inventing successful data.
    await context.clearCookies({ name: "__Host-nokmel_session" });
    await page.getByRole("button", { name: copy.retry }).click();
    await expect(page).toHaveURL(url => url.pathname === `/${locale}/login` && url.searchParams.get("next") === path);
    expect(writes).toEqual([]);
  });
}
