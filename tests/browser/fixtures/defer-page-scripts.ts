import type { Page } from "@playwright/test";

export async function deferPageScripts(page: Page) {
  let release!: () => void;
  const scripts = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/_next/static/**", async (route) => {
    if (route.request().resourceType() === "script") {
      await scripts;
    }
    await route.continue();
  });
  return release;
}
