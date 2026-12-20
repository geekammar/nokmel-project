import { expect, type Page } from "@playwright/test";

/** Drive Chromium's real network state and wait for the live scope recheck. */
export async function reconnectMerchant(page: Page, storeId: string) {
  const recheck = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === "/api/auth/merchant-access"
      && url.searchParams.get("storeId") === storeId
      && response.request().method() === "HEAD";
  });
  await page.context().setOffline(false);
  expect((await recheck).status()).toBe(204);
}
