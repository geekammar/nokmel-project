import { expect, test } from "@playwright/test";

test.skip(!process.env.E2E_DATABASE_URL, "Uses only the disposable catalog fixture.");
for (const locale of ["ar", "en"] as const) {
  test(`${locale}: merchant install identity, account action and network recovery`, async ({ page, context }, testInfo) => {
    test.slow();
    const ar = locale === "ar";
    await page.setViewportSize({ width: 360, height: 640 });
    const manifestPath = `/${locale}/app/manifest.webmanifest`;
    const manifestResponse = await page.request.get(manifestPath);
    expect(manifestResponse.ok()).toBeTruthy();
    expect(manifestResponse.headers()["content-type"]).toContain("manifest+json");
    const manifest = await manifestResponse.json();
    expect(manifest).toMatchObject({ id: "/merchant-dashboard", start_url: `/${locale}/app`, scope: `/${locale}/app`, display: "standalone" });
    for (const icon of manifest.icons) {
      const asset = await page.request.get(icon.src);
      expect(asset.ok()).toBeTruthy();
      const bytes = await asset.body();
      expect(icon.sizes).toBe(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`);
    }
    expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === "maskable")).toBe(true);
    await page.goto(`/${locale}/login`);
    await expect(page.locator("link[rel=manifest]")).toHaveCount(0);
    const submit = page.getByRole("button", { name: ar ? "تسجيل الدخول" : "Sign in" });
    await expect(submit).toBeEnabled();
    await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").fill("merchant-a@example.test");
    await page.getByLabel(ar ? "كلمة المرور" : "Password").fill(process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple");
    await submit.click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/app$`));
    const link = page.locator("link[rel=manifest]");
    await expect(link).toHaveAttribute("href", manifestPath);
    await expect(link).toHaveAttribute("crossorigin", "use-credentials");
    await page.locator(".store-card").filter({ hasText: ar ? "متجر أ" : "Store A" })
      .getByRole("link", { name: ar ? "فتح المتجر" : "Open store" }).click();
    await page.waitForFunction(() => {
      const item = document.querySelector(".store-account-menu");
      return item && Object.keys(item).some((key) => key.startsWith("__reactProps$"));
    });
    await page.locator(".store-account-menu > summary").click();
    const help = page.getByRole("button", { name: ar ? "إضافة إلى الشاشة الرئيسية" : "Add to Home Screen" });
    const install = page.getByRole("button", { name: ar ? "تثبيت لوحة التاجر" : "Install merchant dashboard" });
    // Capture a native offer after hydration in this deterministic fixture.
    await expect(help.or(install)).toBeVisible();
    await page.evaluate(() => {
      const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
        prompt: async () => { document.body.dataset.testPromptCount = "1"; },
      });
      window.dispatchEvent(event);
    });
    await install.click();
    await expect(page.locator("body")).toHaveAttribute("data-test-prompt-count", "1");
    await help.click();
    await expect(help).toHaveAttribute("aria-expanded", "true");
    for (const [width, height] of [[360, 640], [390, 844], [412, 915], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      for (const theme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: theme });
        const panel = page.locator(".store-account-actions");
        await expect(panel).toBeVisible();
        const bounds = await panel.boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds!.x).toBeGreaterThanOrEqual(0);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
        expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height + 1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        await page.screenshot({ path: testInfo.outputPath(`account-${locale}-${theme}-${width}.png`) });
      }
    }
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(help.or(install)).toHaveCount(0);
    await page.locator(".store-account-menu > summary").click();

    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET" && request.method() !== "HEAD") writes.push(request.url());
    });
    await context.setOffline(true);
    await expect(page.getByRole("status").filter({ hasText: ar ? "أنت غير متصل" : "You’re offline" })).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByRole("status").filter({ hasText: ar ? "عاد الاتصال" : "Back online" })).toBeVisible();
    expect(writes).toEqual([]);
    await page.locator(".store-account-menu > summary").click();
    const dormant = await context.newPage();
    await dormant.goto(page.url());
    await expect(dormant.locator(".store-shell")).toBeVisible();
    await page.getByRole("button", { name: ar ? "تسجيل الخروج" : "Sign out" }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/login`));
    await expect(page.locator(".store-shell")).toHaveCount(0);
    // A tab left open before logout must recheck on return, not show old merchant data.
    await dormant.bringToFront();
    await dormant.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(dormant).toHaveURL(new RegExp(`/${locale}/login`));
    await expect(dormant.locator(".store-shell")).toHaveCount(0);
    await dormant.close();
    await page.goBack();
    await expect(page.locator(".store-shell")).toHaveCount(0);
  });
}
