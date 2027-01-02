import { merchantLanding, merchantStorePath, openMerchantStore } from "./fixtures/merchant-landing";
import { measureContrast, settleMerchantTheme, type ContrastMeasurement } from "./fixtures/merchant-v2-visual";
import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { SESSION_COOKIE } from "../../src/shared/cookies";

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
    expect(manifestResponse.headers()["cache-control"]).toContain("no-store");
    const shortcut = `/${locale}/app/shortcuts/orders`;
    expect(manifest.shortcuts).toEqual([{ name: ar ? "الطلبات" : "Orders", url: shortcut }]);
    for (const icon of manifest.icons) {
      const asset = await page.request.get(icon.src);
      expect(asset.ok()).toBeTruthy();
      const bytes = await asset.body();
      expect(icon.sizes).toBe(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`);
    }
    expect(manifest.icons.some((icon: { purpose: string }) => icon.purpose === "maskable")).toBe(true);
    await page.goto(`/${locale}/login`);
    await expect(page.locator("link[rel=manifest]")).toHaveCount(0);
    await expect(page.locator("link[rel=apple-touch-icon]")).toHaveCount(0);
    const submit = page.getByRole("button", { name: ar ? "تسجيل الدخول" : "Sign in" });
    await expect(submit).toBeEnabled();
    await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").fill("merchant-a@example.test");
    await page.getByLabel(ar ? "كلمة المرور" : "Password").fill(process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple");
    await submit.click();
    await expect(page).toHaveURL(merchantLanding(locale));
    const link = page.locator("link[rel=manifest]");
    await expect(link).toHaveAttribute("href", manifestPath);
    await expect(link).toHaveAttribute("crossorigin", "use-credentials");
    await expect(page.locator("link[rel=apple-touch-icon]")).toHaveAttribute("href", "/merchant-install/nokmel-v1-192.png");
    await openMerchantStore(page, ar ? "متجر أ" : "Store A");
    await expect(page.locator('[data-merchant-v2="store-switcher-trigger"]')).toHaveCount(0);
    await page.waitForFunction(() => {
      const item = document.querySelector('[data-merchant-v2="account-trigger"]');
      return item && Object.keys(item).some((key) => key.startsWith("__reactProps$"));
    });
    // Inject asymmetric safe-area lengths to verify CSS behavior without
    // claiming that desktop emulation reproduces a real device cutout.
    await page.evaluate(() => {
      const root = document.documentElement;
      for (const [edge, value] of Object.entries({top: 36, left: 29, right: 41, bottom: 24})) {
        root.style.setProperty("--merchant-safe-" + edge, value + "px");
      }
    });
    const padding = (selector: string) => page.locator(selector).evaluate(el => {
      const style = getComputedStyle(el);
      return [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].map(parseFloat);
    });
    const header = await padding('[data-merchant-v2="header"]');
    expect(header[0]).toBeGreaterThanOrEqual(36);
    expect(header[1]).toBeGreaterThanOrEqual(41);
    expect(header[3]).toBeGreaterThanOrEqual(29);
    const nav = await padding('[data-merchant-v2="nav"]');
    expect(nav[2]).toBeGreaterThanOrEqual(24);
    expect(nav[1]).toBeGreaterThanOrEqual(41);
    expect(nav[3]).toBeGreaterThanOrEqual(29);
    const body = await padding('[data-merchant-v2="body"]');
    expect(body[1]).toBe(41);
    expect(body[3]).toBe(29);
    await page.evaluate(() => {
      for (const edge of ["top", "left", "right", "bottom"]) document.documentElement.style.removeProperty("--merchant-safe-" + edge);
    });
    await page.locator('[data-merchant-v2="account-trigger"]').click();
    const help = page.getByRole("button", { name: ar ? "طريقة التثبيت على الهاتف" : "How to install on your phone" });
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
    const contrastResults: ContrastMeasurement[] = [];
    for (const [width, height] of [[360, 640], [390, 844], [412, 915], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      for (const theme of ["light", "dark"] as const) {
        await settleMerchantTheme(page, theme);
        const panel = page.locator("dialog[open]");
        await expect(panel).toBeVisible();
        const bounds = await panel.boundingBox();
        expect(bounds).not.toBeNull();
        expect(bounds!.x).toBeGreaterThanOrEqual(0);
        expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
        expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(height + 1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

        // Verify >= 44×44 touch targets on all segmented controls & close button in M16.
        const touchTargets = panel.locator('[data-appearance-choice], a[lang="ar"], a[lang="en"], [aria-label="إغلاق"], [aria-label="Close"], [data-merchant-v2="sign-out"]');
        const count = await touchTargets.count();
        for (let i = 0; i < count; i += 1) {
          const box = await touchTargets.nth(i).boundingBox();
          expect(box, `M16 control #${i} visible at ${width}px ${locale}`).not.toBeNull();
          expect(box!.width, `M16 control #${i} width >= 44 at ${width}px ${locale}`).toBeGreaterThanOrEqual(44);
          expect(box!.height, `M16 control #${i} height >= 44 at ${width}px ${locale}`).toBeGreaterThanOrEqual(44);
        }

        if (width === 390) {
          const signOutContrast = await measureContrast(page, '[data-merchant-v2="sign-out"]', {
            label: "M16 sign-out button",
            theme,
            locale,
            viewport: `${width}x${height}`,
            required: 4.5,
          });
          if (signOutContrast) {
            contrastResults.push(signOutContrast);
            expect(signOutContrast.ratio, `sign-out contrast ${locale} ${theme}`).toBeGreaterThanOrEqual(4.5);
          }
          const activeSegContrast = await measureContrast(
            page,
            'dialog[open] [role="radio"][aria-checked="true"]',
            {
              label: "M16 active segmented button",
              theme,
              locale,
              viewport: `${width}x${height}`,
              required: 4.5,
            },
          );
          if (activeSegContrast) {
            contrastResults.push(activeSegContrast);
            expect(activeSegContrast.ratio, `active segment contrast ${locale} ${theme}`).toBeGreaterThanOrEqual(4.5);
          }
          const inactiveSegContrast = await measureContrast(
            page,
            'dialog[open] [role="radio"][aria-checked="false"]',
            {
              label: "M16 inactive segmented button",
              theme,
              locale,
              viewport: `${width}x${height}`,
              required: 4.5,
            },
          );
          if (inactiveSegContrast) {
            contrastResults.push(inactiveSegContrast);
            expect(inactiveSegContrast.ratio, `inactive segment contrast ${locale} ${theme}`).toBeGreaterThanOrEqual(4.5);
          }
        }

        await page.screenshot({
          path: testInfo.outputPath(`account-${locale}-${theme}-${width}.png`),
          animations: "disabled",
        });
      }
    }
    writeFileSync(
      testInfo.outputPath(`m16-contrast-${locale}.json`),
      `${JSON.stringify(contrastResults, null, 2)}\n`,
    );
    await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
    await expect(help.or(install)).toHaveCount(0);
    await page.locator("dialog[open]").getByRole("button", { name: ar ? "إغلاق" : "Close" }).click();

    const writes: string[] = [];
    page.on("request", (request) => {
      if (request.method() !== "GET" && request.method() !== "HEAD") writes.push(request.url());
    });
    // Scroll as a merchant would before saving; an offscreen status at the
    // start of the document is not sufficient for a phone.
    await page.setViewportSize({ width: 360, height: 640 });
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await context.setOffline(true);
    await expect(page.getByRole("status").filter({ hasText: ar ? "أنت غير متصل" : "You’re offline" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: ar ? "أنت غير متصل" : "You’re offline" })).toBeInViewport();
    expect(await page.evaluate(async () => await caches.keys())).toEqual([]);
    expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
    await context.setOffline(false);
    await expect(page.getByRole("status").filter({ hasText: ar ? "عاد الاتصال" : "Back online" })).toBeVisible();
    expect(writes).toEqual([]);
    await page.goto(shortcut);
    await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[a-f0-9-]+/orders$`));
    // Retry one transient transport reset on this read-only cache-policy probe.
    // Do not retry the browser journey or any mutation.
    const privatePage = await page.request.get(page.url(), { maxRetries: 1 });
    expect(privatePage.status()).toBe(200);
    expect(privatePage.headers()["cache-control"]).toContain("no-store");
    await page.locator('[data-merchant-v2="account-trigger"]').click();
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
    const signedOutShortcut = await context.newPage();
    const access = await signedOutShortcut.request.head("/api/auth/merchant-access");
    expect(access.status()).toBe(403);
    expect(access.headers()["cache-control"]).toContain("no-store");
    const getAccess = await signedOutShortcut.request.get("/api/auth/merchant-access");
    expect(getAccess.status()).toBe(403);
    expect(getAccess.headers()["cache-control"]).toContain("no-store");
    expect(await getAccess.text()).toBe("");
    await signedOutShortcut.goto(shortcut);
    await expect(signedOutShortcut).toHaveURL(new RegExp(`/${locale}/login\\?next=`));
    expect(new URL(signedOutShortcut.url()).searchParams.get("next")).toBe(shortcut);
    await signedOutShortcut.close();
    await dormant.close();
    await page.goBack();
    await expect(page.locator(".store-shell")).toHaveCount(0);
  });
}

test("a failed resume recheck masks the workspace without losing unsaved input, then recovers", async ({ page }) => {
  test.slow();
  await page.goto("/en/login");
  await page.getByLabel("Email").fill("merchant-a@example.test");
  await page.getByLabel("Password").fill(process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(merchantLanding("en"));
  const href = await merchantStorePath(page, "Store A");
  if (!href || !/^\/en\/app\/stores\/[a-f0-9-]+$/.test(href)) throw new Error("Missing synthetic store link");
  await page.goto(href + "/settings/storefront");
  const form = page.locator("#store-name-en");
  await expect(form).toBeEditable();
  await page.waitForFunction(() => Object.keys(document.getElementById("store-name-en") ?? {})
    .some(key => key.startsWith("__reactProps$")));
  await form.fill("Unsaved name for private tab");
  const filter = /\/api\/auth\/merchant-access\?storeId=/;
  await page.route(filter, route => route.fulfill({ status: 503 }));
  const otherRequests: string[] = [];
  page.on("request", request => {
    if (request.isNavigationRequest() || request.headers().rsc || !["GET", "HEAD"].includes(request.method())) {
      otherRequests.push(request.url());
    }
  });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  const retry = page.getByRole("button", {name: "Try again", exact: true});
  await expect(retry).toBeVisible();
  await expect(form).toBeHidden();
  await page.unroute(filter);
  const recheck = page.waitForResponse(response => filter.test(response.url()) && response.request().method() === "GET");
  await retry.click();
  const response = await recheck;
  expect(response.status()).toBe(204);
  expect(response.headers()["cache-control"]).toContain("no-store");
  await expect(form).toBeVisible();
  await expect(form).toHaveValue("Unsaved name for private tab");
  // Emulate the production proxy rejecting HEAD while GET reaches the real
  // authenticated endpoint. A new foreground focus must recover the existing
  // shield, not navigate or clear this document's draft.
  await page.route(filter, route => route.fulfill({ status: 503 }));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(retry).toBeVisible();
  await page.unroute(filter);
  await page.route(filter, route => route.request().method() === "HEAD"
    ? route.fulfill({ status: 405 }) : route.continue());
  const focusAccess = page.waitForResponse(response => filter.test(response.url()) && response.request().method() === "GET");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  expect((await focusAccess).status()).toBe(204);
  await expect(form).toBeVisible();
  await expect(form).toHaveValue("Unsaved name for private tab");
  await page.unroute(filter);
  // Already-open old clients still send HEAD; both methods return no body.
  const endpoint = `/api/auth/merchant-access?storeId=${new URL(page.url()).pathname.split("/")[4]}`;
  for (const method of ["GET", "HEAD"] as const) {
    const result = await page.request.fetch(endpoint, { method });
    expect(result.status()).toBe(204);
    expect(result.headers()["cache-control"]).toContain("no-store");
    expect(await result.text()).toBe("");
  }
  expect(otherRequests).toEqual([]);
});

test("merchant restore shields an offline or unchecked snapshot, preserving the draft until access is decided", async ({ page }) => {
  test.slow();
  await page.goto("/en/login");
  await page.getByLabel("Email").fill("merchant-a@example.test");
  await page.getByLabel("Password").fill(process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(merchantLanding("en"));
  const href = await merchantStorePath(page, "Store A");
  if (!href || !/^\/en\/app\/stores\/[a-f0-9-]+$/.test(href)) throw new Error("Missing synthetic store link");
  await page.goto(href + "/settings/storefront");
  const form = page.locator("#store-name-en");
  await page.waitForFunction(() => Object.keys(document.getElementById("store-name-en") ?? {})
    .some(key => key.startsWith("__reactProps$")));
  await form.fill("Private draft for this store");
  const filter = /\/api\/auth\/merchant-access\?storeId=/;
  const writes: string[] = [];
  page.on("request", request => {
    if (!["GET", "HEAD"].includes(request.method())) writes.push(request.url());
  });

  // Losing network while actively editing is not a reason to hide the form.
  await page.context().setOffline(true);
  await expect(page.getByText("You’re offline.", { exact: false })).toBeVisible();
  await expect(form).toBeEditable();

  // Exercise the same events as a real BFCache transition. No claim that
  // Chromium actually admitted this protected document to its cache.
  const hiddenAtBoundary = await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    const view = document.querySelector<HTMLElement>("[data-merchant-resume-hold]");
    const shielded = view?.inert && getComputedStyle(view).visibility === "hidden";
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    return shielded;
  });
  expect(hiddenAtBoundary).toBe(true);
  await expect(page.getByText("Reconnect to return to the dashboard.", { exact: false })).toBeVisible();
  await expect(form).toBeHidden();

  let releaseAllowed!: () => void;
  const allowed = new Promise<void>(resolve => { releaseAllowed = resolve; });
  await page.route(filter, async route => { await allowed; await route.continue(); });
  await page.context().setOffline(false);
  await expect(page.getByText("Checking your access to the store.")).toBeVisible();
  await expect(form).toBeAttached();
  await expect(form).toBeHidden();
  const accepted = page.waitForResponse(response => filter.test(response.url()) && response.request().method() === "GET");
  releaseAllowed();
  expect((await accepted).status()).toBe(204);
  await expect(form).toBeVisible();
  await expect(form).toHaveValue("Private draft for this store");
  await page.unroute(filter);

  // Keep the CSRF cookie unchanged to exercise a true server denial instead
  // of the early account-cookie-change branch.
  await page.context().clearCookies({ name: SESSION_COOKIE });
  let releaseDenied!: () => void;
  const denied = new Promise<void>(resolve => { releaseDenied = resolve; });
  await page.route(filter, async route => { await denied; await route.continue(); });
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await expect(page.getByText("Checking your access to the store.")).toBeVisible();
  await expect(form).toBeHidden();
  const refusal = page.waitForResponse(response => filter.test(response.url()) && response.request().method() === "GET");
  releaseDenied();
  expect((await refusal).status()).toBe(403);
  await expect(page).toHaveURL(/\/en\/login/);
  await expect(form).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("reconnect retries one failed access GET without losing a draft or replaying a write", async ({ page }) => {
  await page.goto("/en/login");
  await page.getByLabel("Email").fill("merchant-a@example.test");
  await page.getByLabel("Password").fill(process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(merchantLanding("en"));
  const store = await merchantStorePath(page, "Store A");
  if (!store || !/^\/en\/app\/stores\/[a-f0-9-]+$/.test(store)) throw new Error("Missing synthetic store link");
  await page.goto(store + "/settings/storefront");
  await page.waitForFunction(() => Object.keys(document.getElementById("store-name-en") ?? {})
    .some(key => key.startsWith("__reactProps$")));
  const form = page.locator("#store-name-en");
  await form.fill("Unsaved before a transient reconnect");
  const navigationOrWrites: string[] = [];
  page.on("request", request => {
    if (request.isNavigationRequest() || request.headers().rsc || !["GET", "HEAD"].includes(request.method())) {
      navigationOrWrites.push(request.url());
    }
  });

  const target = (url: URL) => url.pathname === "/api/auth/merchant-access" &&
    url.searchParams.get("storeId") === store.split("/").at(-1);
  let attempts = 0;
  await page.route(target, async route => {
    expect(route.request().method()).toBe("GET");
    attempts += 1;
    if (attempts === 1) await route.abort("internetdisconnected");
    else await route.continue();
  });

  await page.context().setOffline(true);
  await expect(page.getByRole("status").filter({ hasText: "You’re offline" })).toBeVisible();
  await expect(form).toHaveValue("Unsaved before a transient reconnect");
  const verified = page.waitForResponse(response => target(new URL(response.url())));
  await page.context().setOffline(false);
  const [access] = await Promise.all([
    verified,
    expect.poll(() => attempts, { message: "one automatic retry after a lost status GET" }).toBe(2),
  ]);
  expect(access.status()).toBe(204);
  expect(access.request().method()).toBe("GET");
  expect(attempts).toBe(2);
  await expect(page.getByRole("status").filter({ hasText: "Back online" })).toBeVisible();
  await expect(form).toBeEditable();
  await expect(form).toHaveValue("Unsaved before a transient reconnect");
  expect(navigationOrWrites).toEqual([]);
});

test("a release change and rollback offer a voluntary reopen without discarding a draft", async ({ page }) => {
  await page.goto("/en/login");
  await page.getByLabel("Email").fill("merchant-a@example.test");
  await page.getByLabel("Password").fill(process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(merchantLanding("en"));
  const store = await merchantStorePath(page, "Store A");
  if (!store) throw new Error("Missing synthetic store");
  await page.goto(store + "/settings/storefront");
  await page.waitForFunction(() => Object.keys(document.getElementById("store-name-en") ?? {})
    .some(key => key.startsWith("__reactProps$")));
  const form = page.locator("#store-name-en");
  await form.fill("Draft kept across release checks");
  const opened = (await (await page.request.get("/api/healthz")).json()).sha;
  expect(opened).toMatch(/^[a-f0-9]{40}$/);
  let revision = "b".repeat(40);
  expect(opened).not.toBe(revision);
  await page.route("**/api/healthz", route => route.fulfill({ json: { sha: revision } }));
  const reloads: string[] = [];
  page.on("request", request => {
    if (request.isNavigationRequest() || request.headers().rsc || !["GET", "HEAD"].includes(request.method())) reloads.push(request.url());
  });
  const reopen = page.getByRole("button", { name: "Reopen dashboard" });
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(reopen).toBeVisible();
  await expect(form).toHaveValue("Draft kept across release checks");
  // M89 Safe Update uses MerchantBottomSheet (zero window.confirm/window.alert).
  await reopen.click();
  const sheet = page.locator('[data-merchant-v2="m89-update-sheet"]');
  await expect(sheet).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-unsaved-warning"]')).toBeVisible();
  await page.screenshot({ path: "docs/evidence/ux02/m89-safe-update-sheet-en-1280x720-light.png" });
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();
  await expect(sheet).toBeHidden();
  await expect(form).toHaveValue("Draft kept across release checks");
  // Defer update hides the banner for this revision without reloading.
  await page.locator('[data-merchant-v2="m89-defer-update"]').click();
  await expect(reopen).toHaveCount(0);
  // A different revision surfaces the banner again (rollback or new deploy).
  revision = "c".repeat(40);
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(reopen).toBeVisible();
  // The server returns to the original revision. The old offer must clear.
  revision = opened;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(reopen).toHaveCount(0);
  await expect(form).toHaveValue("Draft kept across release checks");
  expect(reloads).toEqual([]);
});

test("resume releases a hidden native modal so retry is reachable, retaining the category draft", async ({ page }) => {
  await page.goto("/ar/login");
  await page.getByLabel("البريد الإلكتروني").fill("merchant-a@example.test");
  await page.getByLabel("كلمة المرور").fill(process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple");
  await page.getByRole("button", {name: "تسجيل الدخول"}).click();
  await expect(page).toHaveURL(merchantLanding("ar"));
  const store = await merchantStorePath(page, "متجر أ");
  if (!store) throw new Error("Missing synthetic store");
  await page.goto(store + "/products?new=1");
  await page.locator(".advanced-options > summary").filter({hasText:"تفاصيل إضافية"}).click();
  const trigger = page.getByRole("button", {name:"أضف قسمًا هنا"});
  await trigger.click();
  const dialog = page.getByRole("dialog", {name:"قسم جديد"});
  const name = dialog.getByLabel("اسم القسم بالعربية");
  await name.fill("مسودة قسم للاختبار");
  const filter = /\/api\/auth\/merchant-access\?storeId=/;
  await page.route(filter, route => route.fulfill({status:503}));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  const retry = page.getByRole("button", {name:"حاول مرة أخرى", exact:true});
  await expect(retry).toBeVisible();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.unroute(filter);
  await retry.click();
  await expect(trigger).toBeVisible();
  await trigger.click();
  await expect(name).toHaveValue("مسودة قسم للاختبار");
});
