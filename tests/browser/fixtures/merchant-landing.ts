import { expect, type Page } from "@playwright/test";

export const merchantLanding = (locale: "ar" | "en") =>
  new RegExp(`/${locale}/app(?:/stores/[a-f0-9-]+)?$`);

/** Browser fixtures deliberately include historical multi-store memberships.
 * Starter accounts arrive directly at their home; legacy accounts can choose. */
export async function merchantStorePath(page: Page, name: string | RegExp): Promise<string> {
  const home = page.locator('[data-merchant-v2="store-name"]');
  const card = page.locator('[data-merchant-v2="m06-store-card"], .store-card', {hasText: name});
  await expect(home.or(card)).toBeVisible({timeout: 25_000});
  if (await home.isVisible()) {
    await expect(home).toHaveText(name);
    const path = new URL(page.url()).pathname;
    expect(path).toMatch(/\/app\/stores\/[a-f0-9-]+$/);
    return path;
  }
  const path = await card.getByRole("link").getAttribute("href");
  if (!path) throw new Error("Missing authorized store destination");
  return path;
}

export async function openMerchantStore(page: Page, name: string | RegExp): Promise<void> {
  const path = await merchantStorePath(page, name);
  if (new URL(page.url()).pathname !== path) {
    await page.goto(path, {waitUntil: "domcontentloaded"});
  }
  await expect(page.locator('[data-merchant-v2="store-name"]')).toHaveText(name);
}
