import { expect, test } from "@playwright/test";

test.skip(!process.env.E2E_DATABASE_URL, "Uses only the disposable catalog fixture.");
for (const locale of ["ar", "en"] as const) {
  test(`${locale}: merchant install identity, account action and network recovery`, async ({ page, context }) => {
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
    await page.getByRole("button", { name: ar ? "تسجيل الخروج" : "Sign out" }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/login`));
    await expect(page.locator(".store-shell")).toHaveCount(0);
    await page.goBack();
    await expect(page.locator(".store-shell")).toHaveCount(0);
  });
}
