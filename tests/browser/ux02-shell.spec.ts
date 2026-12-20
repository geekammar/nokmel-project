import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { merchantReadCopy } from "../../src/i18n/merchant-read";
import { appearanceStorageKey } from "../../src/ui/appearance-preference";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for shell browser tests.");

async function waitForNav(page: Page) {
  // Content-based wait only: `networkidle` is unreliable while the dev server
  // compiles and reloads the first navigation.
  await page.waitForFunction(() => {
    const root = document.querySelector(".store-nav");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector("form, .channel-panel, .order-actions");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function login(page: Page, email: string, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  await submitLogin(page, email, locale);
  await expect(page).toHaveURL(new RegExp(`/${locale}/app$`));
}

async function submitLogin(page: Page, email: string, locale: "ar" | "en") {
  const ar = locale === "ar";
  await waitForHydration(page);
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").waitFor();
  const submit = page.getByRole("button", { name: ar ? "تسجيل الدخول" : "Sign in" });
  // Login keeps submit disabled until React can record the credentials.
  await expect(submit).toBeEnabled();
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").fill(email);
  await page.getByLabel(ar ? "كلمة المرور" : "Password").fill(password);
  await submit.click();
}

const arabicStoreNames: Record<string, string> = {
  "Store A": "متجر أ",
  "Store B": "متجر ب",
  "Store C": "متجر ج",
  "Store D": "متجر د",
  "Store E": "متجر هـ",
  "Store F": "متجر و",
};

async function openStore(page: Page, name: string, locale: "ar" | "en") {
  // The store list shows the localized store name (WEB-01), falling back to
  // the base name; seeded Arabic names map from the English ones.
  const arabic = arabicStoreNames[name];
  const label = locale === "ar" && arabic ? new RegExp(`${name}|${arabic}`) : name;
  await page.locator(".store-card", { hasText: label })
    .getByRole("link", { name: locale === "ar" ? "فتح المتجر" : "Open store" }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
  await waitForNav(page);
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

const navNames = {
  ar: { home: "الرئيسية", orders: "الطلبات", products: "المنتجات", myStore: "متجري" },
  en: { home: "Home", orders: "Orders", products: "Products", myStore: "My store" },
} as const;

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

test("the shell shows store identity and four named destinations with aria-current", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-a@example.test", "en");
  await openStore(page, "Store A", "en");

  // Store identity stays in the shell; the route heading names the destination.
  await expect(page.locator(".store-header")).toContainText("Store A");
  await expect(page.locator(".store-header-context")).not.toContainText("Active");
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();

  // Four named destinations with icons and text; the active one is marked.
  const nav = page.getByRole("navigation", { name: "Store navigation" });
  for (const name of Object.values(navNames.en)) {
    await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
  }
  await expect(nav.getByRole("link")).toHaveCount(4);
  await expect(nav.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("Switch store", { exact: true })).toBeVisible();
  await expect(page.locator(".store-switcher-list")).toBeHidden();
  await expect(page.locator(".store-account-actions")).toBeHidden();
  const storeSwitcher = page.locator(".store-switcher summary");
  await storeSwitcher.focus();
  await storeSwitcher.press("Enter");
  const currentStoreLink = page.locator(".store-switcher-list a[aria-current=page]");
  await expect(currentStoreLink).toContainText("Store A");
  await expect(currentStoreLink).toContainText("Active");
  await expect(currentStoreLink).toHaveAttribute("href", new RegExp(`/app/stores/${storeIdOf(page)}$`));
  await expect(page.locator(".store-switcher-list .store-switcher-back")).toHaveAttribute("href", "/en/app");
  await expect(nav.getByRole("link", { name: "Orders" })).not.toHaveAttribute("aria-current", "page");

  // Navigation moves aria-current and the destination renders its own heading.
  await nav.getByRole("link", { name: "Products", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/products$/);
  await expect(page.getByRole("heading", { level: 1, name: "Products" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Products", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Home" })).not.toHaveAttribute("aria-current", "page");
  await expectNoHorizontalScroll(page, 360);

  await nav.getByRole("link", { name: "My store", exact: true }).click();
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/settings$/);
  await expect(page.getByRole("heading", { level: 1, name: "My store" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "My store", exact: true })).toHaveAttribute("aria-current", "page");

  // No horizontal overflow at the narrowest supported width.
  await page.setViewportSize({ width: 320, height: 700 });
  await expectNoHorizontalScroll(page, 320);
});

for (const locale of ["ar", "en"] as const) {
  test(`navigation announces the pending read until the destination is ready in ${locale}`, async ({ page }) => {
    await login(page, "merchant-a@example.test", locale);
    await openStore(page, "Store A", locale);
    const name = navNames[locale].orders;
    const destination = page.locator(".store-nav").getByRole("link", { name, exact: true });
    const target = `/${locale}/app/stores/${storeIdOf(page)}/orders`;
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    await page.route(url => url.pathname === target, async route => {
      await hold;
      await route.continue();
    });
    try {
      await destination.click({ noWaitAfter: true });
      await expect(destination.getByRole("status")).toHaveText(merchantReadCopy[locale].loading);
      await expect(destination).not.toHaveAttribute("aria-current", "page");
    } finally {
      release();
    }
    await expect(destination).toHaveAttribute("aria-current", "page");
    await expect(destination.getByRole("status")).toHaveCount(0);
    await expect(destination).toHaveText(name);
  });
}

test("the settings index lists familiar links and does not render the forms at once", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-a@example.test", "ar");
  await openStore(page, "Store A", "ar");

  await page.getByRole("navigation", { name: "التنقل في المتجر" })
    .getByRole("link", { name: "متجري", exact: true }).click();
  await expect(page).toHaveURL(/\/ar\/app\/stores\/[0-9a-f-]+\/settings$/);

  for (const name of ["هوية المتجر والواجهة", "متجرك على تيليجرام", "إشعارات التاجر", "الدفع", "الشحن والتنفيذ"]) {
    await expect(page.getByRole("link", { name: new RegExp(name) })).toBeVisible();
  }
  // No settings forms are rendered on the index (the header logout form is not a setting).
  await expect(page.locator("main form")).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 2, name: "بوت المتجر على تيليجرام" })).toHaveCount(0);

  // Each entry opens its own page.
  await page.getByRole("link", { name: /الدفع/ }).click();
  await expect(page).toHaveURL(/\/ar\/app\/stores\/[0-9a-f-]+\/settings\/payments$/);
  await waitForHydration(page);
  await expect(page.getByRole("heading", { level: 2, name: "فودافون كاش — تحويل يدوي" })).toBeVisible();
});

test("a merchant cannot open a store they do not belong to", async ({ browser }) => {
  // Discover Store B's id from its own merchant.
  const discover = await browser.newContext();
  const discoverPage = await discover.newPage();
  await login(discoverPage, "merchant-b@example.test", "en");
  await openStore(discoverPage, "Store B", "en");
  const storeB = storeIdOf(discoverPage);
  await discover.close();

  // Merchant A is not a member of Store B: home and settings both 404.
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page, "merchant-a@example.test", "en");
  const home = await page.goto(`/en/app/stores/${storeB}`);
  expect(home?.status()).toBe(404);
  const settings = await page.goto(`/en/app/stores/${storeB}/settings/telegram`);
  expect(settings?.status()).toBe(404);
  await context.close();
});

test("a deep order link from a notification opens the order and survives login", async ({ browser }) => {
  // Discover a real order deep link from the orders list.
  const discover = await browser.newContext();
  const discoverPage = await discover.newPage();
  await discoverPage.setViewportSize({ width: 360, height: 800 });
  await login(discoverPage, "merchant-a@example.test", "en");
  await openStore(discoverPage, "Store A", "en");
  await discoverPage.getByRole("link", { name: "Orders", exact: true }).click();
  await expect(discoverPage).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+\/orders$/);
  const orderLink = discoverPage.locator(".order-card a[href*='/orders/']").first();
  await expect(orderLink).toBeVisible();
  const orderUrl = (await orderLink.getAttribute("href"))!;
  await discover.close();

  // A fresh context with no session follows the link from the notification.
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(orderUrl);
  await expect(page).toHaveURL(
    `/en/login?next=${encodeURIComponent(new URL(orderUrl, "http://x").pathname)}`,
  );
  await page.getByLabel("Email").fill("merchant-a@example.test");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`/en/app/stores/[0-9a-f-]+/orders/[0-9a-f-]+$`));
  await waitForHydration(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await context.close();
});

test("the legacy return link and a reload restore the store bot section on the Telegram page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "merchant-a@example.test", "en");
  await openStore(page, "Store A", "en");
  const storeId = storeIdOf(page);

  // The old root link with the section query now lands on settings/telegram.
  await page.goto(`/en/app/stores/${storeId}?return=storefront`);
  await expect(page).toHaveURL(`/en/app/stores/${storeId}/settings/telegram?return=storefront`);
  await waitForHydration(page);
  await expect.poll(() => page.evaluate(() => {
    const element = document.getElementById("channel-title");
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    return rect.top >= 0 && rect.top < window.innerHeight;
  })).toBe(true);

  // A reload keeps the same section in view.
  await page.reload();
  await waitForHydration(page);
  await expect(page).toHaveURL(`/en/app/stores/${storeId}/settings/telegram?return=storefront`);
  await expect.poll(() => page.evaluate(() => {
    const element = document.getElementById("channel-title");
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    return rect.top >= 0 && rect.top < window.innerHeight;
  })).toBe(true);
});

test("captures home, products and settings at RTL/LTR viewports", async ({ browser }) => {
  test.setTimeout(180_000);
  const widths = [360, 390, 412, 1440];
  for (const locale of ["ar", "en"] as const) {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const page = await context.newPage();
    await login(page, "merchant-a@example.test", locale);
    await openStore(page, "Store A", locale);
    const nav = page.getByRole("navigation", { name: locale === "ar" ? "التنقل في المتجر" : "Store navigation" });
    const names = navNames[locale];
    const headings = locale === "ar"
      ? { products: "المنتجات", settings: "متجري" }
      : { products: "Products", settings: "My store" };
    const targets = [
      { name: names.home, slug: "home" },
      { name: names.products, slug: "products" },
      { name: names.myStore, slug: "settings" },
    ];
    for (const target of targets) {
      if (target.slug !== "home") {
        await nav.getByRole("link", { name: target.name, exact: true }).click();
        // Wait for the destination itself (URL + heading), not just network
        // idle: in dev the client transition can still be in flight when the
        // first screenshot fires and would capture the previous page.
        await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+/${target.slug}$`));
        await expect(
          page.getByRole("heading", { level: 1, name: headings[target.slug as "products" | "settings"] }),
        ).toBeVisible();
      }
      for (const width of widths) {
        await page.setViewportSize({ width, height: 800 });
        await expectNoHorizontalScroll(page, width);
        mkdirSync("docs/evidence/ux02", { recursive: true });
        await page.screenshot({
          path: `docs/evidence/ux02/${target.slug}-${locale}-${width}.png`,
          fullPage: true,
        });
      }
    }
    await context.close();
  }
});

test("merchant appearance follows the device and keeps overrides inside the merchant app", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ colorScheme: "dark" });
  await login(page, "merchant-a@example.test", "en");
  await openStore(page, "Store A", "en");

  const body = page.locator("body");
  const account = page.locator(".store-account-menu summary");
  await expect(body).toHaveCSS("background-color", "rgb(18, 26, 41)");
  for (const width of [320, 360, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expectNoHorizontalScroll(page, width);
    await expect.poll(async () => (await page.locator(".store-header").boundingBox())?.height ?? Infinity)
      .toBeLessThanOrEqual(width < 768 ? 108 : 65);
  }
  await expect(account).toHaveCount(1);
  await account.focus();
  await account.press("Enter");
  const appearance = page.getByRole("combobox", { name: "App appearance" });
  await expect(appearance).toHaveValue("system");
  await appearance.selectOption("light");
  await expect(body).toHaveCSS("background-color", "rgb(245, 247, 251)");
  await expect(page.locator(".store-header-mark-light")).toBeVisible();
  await expect(page.locator(".store-header-mark-dark")).toBeHidden();

  await page.reload();
  await expect(body).toHaveCSS("background-color", "rgb(245, 247, 251)");
  const storeId = storeIdOf(page);
  await page.goto(`/ar/app/stores/${storeId}`);
  await expect(body).toHaveCSS("background-color", "rgb(245, 247, 251)");
  await account.click();
  const arabicAppearance = page.getByRole("combobox", { name: "مظهر التطبيق" });
  await expect(arabicAppearance).toHaveValue("light");
  await page.emulateMedia({ colorScheme: "light" });
  await arabicAppearance.selectOption("dark");
  await expect(body).toHaveCSS("background-color", "rgb(18, 26, 41)");
  await expect(page.locator(".store-header-mark-dark")).toBeVisible();

  await page.goto("/en");
  await expect(body).toHaveCSS("background-color", "rgb(245, 247, 251)");
  await page.goto(`/en/app/stores/${storeId}`);
  await expect(body).toHaveCSS("background-color", "rgb(18, 26, 41)");
  await account.click();
  await appearance.selectOption("system");
  await expect(body).toHaveCSS("background-color", "rgb(245, 247, 251)");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(body).toHaveCSS("background-color", "rgb(18, 26, 41)");
});


test("signed-out merchant destinations return to the scoped settings page after login", async ({ page, context }) => {
  test.setTimeout(60_000);
  await login(page, "merchant-a@example.test", "en");
  await openStore(page, "Store A", "en");
  const base = `/en/app/stores/${storeIdOf(page)}`;
  await context.clearCookies();

  for (const segment of ["", "/products", "/settings", "/settings/fulfillment", "/settings/shipping", "/settings/storefront", "/settings/payments"]) {
    const target = base + segment;
    await page.goto(target);
    await expect(page).toHaveURL(`/en/login?next=${encodeURIComponent(target)}`);
  }
  await submitLogin(page, "merchant-a@example.test", "en");
  await expect(page).toHaveURL(base + "/settings/payments");
  await expect(page.locator(".store-nav a[aria-current=page]")).toHaveText("My store");

  await page.reload();
  await waitForNav(page);
  await page.keyboard.press("Tab");
  const skipLink = page.getByRole("link", { name: "Skip to content" });
  await expect(skipLink).toBeFocused();
  await skipLink.press("Enter");
  await expect(page.locator("#store-main")).toBeFocused();
  await page.locator(".store-account-menu summary").click();
  await expect(page.locator(".store-account-menu a[lang=ar]")).toHaveAttribute(
    "href",
    base.replace(/^\/en/, "/ar") + "/settings/payments#store-main",
  );
});

for (const locale of ["ar", "en"] as const) {
  test(`MX: ${locale} merchant controls stay visible during keyboard navigation`, async ({ page }) => {
    test.setTimeout(360_000);
    await login(page, "merchant-d@example.test", locale);
    await openStore(page, "Store D", locale);
    const base = new URL(page.url()).pathname;
    await page.goto(`${base}/products`);
    const editor = await page.locator(".product-list-item a").first().getAttribute("href");
    await page.goto(`${base}/orders`);
    const order = await page.locator(".order-card .entity-title").first().getAttribute("href");
    if (!editor || !order) throw new Error("Missing product or order in the catalog fixture");

    const appearances = [
      { mode: "light", system: "dark" },
      { mode: "dark", system: "light" },
      { mode: "system", system: "light" },
      { mode: "system", system: "dark" },
    ] as const;
    const viewports = [
      { width: 360, height: 640 },
      { width: 390, height: 844 },
      { width: 412, height: 915 },
      { width: 1440, height: 900 },
    ];
    for (const viewport of viewports) {
      await page.setViewportSize(viewport);
      for (const { mode, system } of appearances) {
        await page.emulateMedia({ colorScheme: system });
        await page.evaluate(({ key, mode }) => window.localStorage.setItem(key, mode),
          { key: appearanceStorageKey, mode });
        const dark = (mode === "system" ? system : mode) === "dark";
        for (const path of [base, `${base}/settings`, `${base}/orders`, editor, order]) {
          await page.goto(path);
          await waitForNav(page);
          await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
          await expect(page.locator("body")).toHaveCSS("background-color",
            dark ? "rgb(18, 26, 41)" : "rgb(245, 247, 251)");
          await expectNoHorizontalScroll(page, viewport.width);

          await page.locator("#store-main").focus();
          let stops = 0;
          for (let step = 0; step < 25; step += 1) {
            await page.keyboard.press("Tab");
            const focus = await page.evaluate(async () => {
              await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
              const target = document.activeElement;
              if (!target?.closest("#store-main") || target.id === "store-main") return null;
              const rect = target.getBoundingClientRect();
              if (!rect.width || !rect.height) return { visible: true, tag: target.tagName };
              const nav = document.querySelector(".store-nav");
              const bottom = nav && getComputedStyle(nav).position === "fixed"
                ? nav.getBoundingClientRect().top : window.innerHeight;
              const y = rect.top + rect.height / 2;
              return {
                tag: target.tagName,
                visible: y >= 0 && y < bottom && target.matches(":focus-visible"),
              };
            });
            if (!focus) break;
            stops += 1;
            expect(focus.visible, `${locale} ${viewport.width}x${viewport.height} ${mode}/${system} ${path} Tab #${step + 1} ${focus.tag}`).toBe(true);
          }
          expect(stops).toBeGreaterThan(0);
        }
      }
    }
  });
}
