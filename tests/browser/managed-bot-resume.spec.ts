import { mkdirSync } from "node:fs";
import { expect, test, type Page, type Request } from "@playwright/test";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(
  !process.env.UX01_E2E_DATABASE_URL,
  "UX01_E2E_DATABASE_URL is required for managed-bot resume tests.",
);

// Only the storefront attempt is polled in this suite; the merchant panel has no
// polling loop (created state), so counting is scoped to the storefront endpoint.
const STOREFRONT_STATUS_URL = /\/api\/stores\/[0-9a-f-]+\/managed-bots\/storefront$/;

async function waitForHydration(page: Page) {
  // Content-based wait only: `networkidle` never settles during the dev
  // server's initial compile-reload cycle and makes the suite flaky.
  await page.waitForFunction(() => {
    const root = document.querySelector(".channel-panel, form");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function login(page: Page, email: string, locale: "ar" | "en") {
  const ar = locale === "ar";
  await page.goto(`/${locale}/login`);
  await waitForHydration(page);
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").fill(email);
  await page.getByLabel(ar ? "كلمة المرور" : "Password").fill(password);
  await page.getByRole("button", { name: ar ? "تسجيل الدخول" : "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/app$`));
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
  // The home destination has no channel panel anymore (UX-02); wait for the
  // shared shell instead.
  await page.waitForFunction(() => {
    const root = document.querySelector(".store-nav");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function openTelegramSettings(page: Page, locale: "ar" | "en") {
  await page.getByRole("link", { name: locale === "ar" ? "متجري" : "My store", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page
    .getByRole("link", { name: locale === "ar" ? /^متجرك على تيليجرام/ : /^Your Telegram store/ })
    .click();
  await expect(page).toHaveURL(/\/settings\/telegram\?return=storefront#channel-title$/);
  await waitForHydration(page);
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

function countStatusReads(page: Page): () => number {
  let reads = 0;
  const listener = (request: Request) => {
    if (request.method() !== "POST" || !STOREFRONT_STATUS_URL.test(request.url())) return;
    const body = request.postData();
    if (!body) return;
    try {
      if (JSON.parse(body).action === "status") reads += 1;
    } catch {
      // Ignore malformed bodies from other sources.
    }
  };
  page.on("request", listener);
  return () => reads;
}

async function setVisibility(page: Page, state: "hidden" | "visible") {
  await page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { value, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function stubClipboard(page: Page, result: "copied" | "blocked") {
  await page.evaluate((mode) => {
    const target = window as Window & { __copiedStoreLinks?: string[] };
    target.__copiedStoreLinks = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(value: string) {
          if (mode === "blocked") throw new Error("clipboard_denied");
          target.__copiedStoreLinks!.push(value);
        },
      },
    });
  }, result);
}

async function copiedStoreLinks(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as Window & { __copiedStoreLinks?: string[] }).__copiedStoreLinks ?? []);
}

test("owner resumes the awaiting storefront attempt across reload and a new tab without creating another one", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-a@example.test", "ar");
  await openStore(page, "Store A", "ar");
  await openTelegramSettings(page, "ar");

  await expect(page.getByRole("heading", { level: 2, name: "بوت المتجر على تيليجرام" })).toBeVisible();
  const openLink = page.locator(".channel-state a.button[href^='https://t.me/Nokmelxyz_bot']");
  await expect(openLink).toBeVisible();
  await expect(page.getByRole("button", { name: "نسخ رابط المتجر" })).toHaveCount(0);
  await expect(page.getByText("اضغط «بدء» في Telegram، ثم أنشئ البوت بالاسم المقترح.")).toBeVisible();
  const firstHref = (await openLink.getAttribute("href"))!;

  // Reload: a server status read restores the same attempt — never a new one.
  await page.reload();
  await waitForHydration(page);
  await expect(openLink).toHaveAttribute("href", firstHref);

  // A new tab restores the same attempt without creating another one.
  const secondTab = await context.newPage();
  await secondTab.setViewportSize({ width: 360, height: 800 });
  await secondTab.goto(page.url());
  await waitForHydration(secondTab);
  await expect(secondTab.locator(".channel-state a.button[href^='https://t.me/Nokmelxyz_bot']"))
    .toHaveAttribute("href", firstHref);
  await expectNoHorizontalScroll(secondTab, 360);
  await secondTab.close();
});

test("focus and visibility resume with a single server read and no overlapping or hidden polls", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-a@example.test", "en");
  await openStore(page, "Store A", "en");
  await openTelegramSettings(page, "en");
  const statusReads = countStatusReads(page);
  await expect(page.locator(".channel-state a.button[href^='https://t.me/Nokmelxyz_bot']")).toBeVisible();

  // Stop the poll chain, let any in-flight read settle, then take the baseline.
  await setVisibility(page, "hidden");
  await page.waitForTimeout(700);
  const base = statusReads();

  // Resume events while hidden never read the server.
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(300);
  expect(statusReads()).toBe(base);

  // Becoming visible again triggers exactly one server read.
  await setVisibility(page, "visible");
  await expect.poll(() => statusReads()).toBe(base + 1);

  // A burst of focus/visibility events collapses into one read (single-flight).
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
  });
  await expect.poll(() => statusReads()).toBe(base + 2);

  // The visible poll chain issues exactly one more read per tick.
  await expect.poll(() => statusReads(), { timeout: 6_000 }).toBe(base + 3);

  // Hidden documents stop polling again: no further reads while hidden.
  await setVisibility(page, "hidden");
  await page.waitForTimeout(4_600);
  expect(statusReads()).toBe(base + 3);
});

test("an expired attempt offers an explicit new attempt with steps and starts cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-b@example.test", "en");
  await openStore(page, "Store B", "en");
  await openTelegramSettings(page, "en");

  await expect(page.getByText("This attempt expired and the bot was not linked.")).toBeVisible();
  await expect(page.getByText(/Start a new attempt, then:/)).toBeVisible();
  const newAttempt = page.getByRole("button", { name: "Start a new attempt" });
  await expect(newAttempt).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy store link" })).toHaveCount(0);

  await newAttempt.click();
  await expect(page.getByText("This attempt expired and the bot was not linked.")).toHaveCount(0);
  await expect(page.locator(".channel-state a.button[href^='https://t.me/Nokmelxyz_bot']")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create storefront bot" })).toHaveCount(0);
});

test("an unlinked store points to the existing creation action and offers no share link", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-d@example.test", "ar");
  await openStore(page, "Store D", "ar");
  await openTelegramSettings(page, "ar");

  await expect(page.getByRole("button", { name: "إنشاء بوت المتجر" })).toBeVisible();
  await expect(page.getByRole("button", { name: "نسخ رابط المتجر" })).toHaveCount(0);
  await expect(page.locator("#storefront-buyer-link")).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);
});

test("a created merchant bot shows the next linking step, not a connection", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-a@example.test", "ar");
  await openStore(page, "Store A", "ar");
  await openTelegramSettings(page, "ar");

  await expect(page.getByRole("heading", { level: 2, name: "إشعارات المتجر" })).toBeVisible();
  await expect(page.getByText("البوت جاهز للتأكيد")).toBeVisible();
  await expect(page.getByText(/@nkm_[0-9a-f]+_bot/)).toBeVisible();
  const account = page.locator(".channel-state p[dir='ltr']", { hasText: "@owner_tg · 42000042" });
  await expect(account).toBeVisible();
  await expect(page.getByRole("button", { name: "فتح البوت وتأكيد الربط" })).toBeVisible();
  await expectNoHorizontalScroll(page, 360);
});

test("a session-less return link passes through the trusted login path and restores the store and section", async ({ browser }) => {
  // Discover the store id from a signed-in session first.
  const setup = await browser.newContext();
  const setupPage = await setup.newPage();
  await setupPage.setViewportSize({ width: 390, height: 844 });
  await login(setupPage, "owner-a@example.test", "ar");
  await openStore(setupPage, "Store A", "ar");
  const storeId = storeIdOf(setupPage);
  await setup.close();

  // Fresh context without cookies: the destination is preserved through login.
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  // Legacy UX-01 links pointed at the store root; the root now forwards them to
  // the Telegram settings destination with the same section query.
  await page.goto(`/ar/app/stores/${storeId}?return=storefront`);
  await expect(page).toHaveURL(
    `/ar/login?next=${encodeURIComponent(`/ar/app/stores/${storeId}/settings/telegram?return=storefront`)}`,
  );
  await waitForHydration(page);
  await page.getByLabel("البريد الإلكتروني").fill("owner-a@example.test");
  await page.getByLabel("كلمة المرور").fill(password);
  await page.getByRole("button", { name: "تسجيل الدخول" }).click();
  await expect(page).toHaveURL(`/ar/app/stores/${storeId}/settings/telegram?return=storefront`);
  await waitForHydration(page);

  // The storefront section is restored into view and shows the live attempt state.
  await expect.poll(() => page.evaluate(() => {
    const element = document.getElementById("channel-title");
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    return rect.top >= 0 && rect.top < window.innerHeight;
  })).toBe(true);
  await expect(page.locator(".channel-state a.button[href^='https://t.me/Nokmelxyz_bot']")).toBeVisible();
  await expectNoHorizontalScroll(page, 390);
  await context.close();
});

test("a crafted next parameter never opens an external destination", async ({ browser }) => {
  for (const next of ["https://evil.example/x", "//evil.example/x", "/en/admin/stores/x"]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`/en/login?next=${encodeURIComponent(next)}`);
    await waitForHydration(page);
    await page.getByLabel("Email").fill("owner-a@example.test");
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/en\/app$/);
    await context.close();
  }
});

test("an active store with a verified bot shares a query-free buyer link with copy success and manual fallback", async ({ browser }) => {
  test.setTimeout(120_000);
  for (const locale of ["ar", "en"] as const) {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const page = await context.newPage();
    await login(page, "owner-c@example.test", locale);
    await openStore(page, "Store C", locale);
    await openTelegramSettings(page, locale);
    const storeId = storeIdOf(page);

    const field = page.locator("#storefront-buyer-link");
    await expect(field).toHaveValue("https://t.me/nks_active_c_bot");
    await expect(field).toHaveJSProperty("readOnly", true);
    const link = await field.inputValue();
    expect(link).not.toContain("?start=");
    expect(link).not.toContain(storeId);
    expect(link).toBe("https://t.me/nks_active_c_bot");

    const copy = page.getByRole("button", {
      name: locale === "ar" ? "نسخ رابط المتجر" : "Copy store link",
    });
    await expect(copy).toBeVisible();

    await stubClipboard(page, "copied");
    await copy.click();
    await expect(page.locator(".store-link-panel [role='status']")).toHaveText(
      locale === "ar" ? "تم نسخ رابط المتجر" : "Store link copied",
    );
    expect(await copiedStoreLinks(page)).toEqual(["https://t.me/nks_active_c_bot"]);
    await expectNoHorizontalScroll(page, 360);

    await stubClipboard(page, "blocked");
    await copy.click();
    await expect(page.locator(".store-link-panel [role='status']")).toHaveText(
      locale === "ar"
        ? "تعذر النسخ. حدد الرابط وانسخه يدويًا."
        : "Couldn't copy. Select the link and copy it manually.",
    );
    await expect(field).toBeVisible();
    const selection = await field.evaluate((element) => {
      const input = element as HTMLInputElement;
      return {
        start: input.selectionStart,
        end: input.selectionEnd,
        length: input.value.length,
        focused: document.activeElement === input,
      };
    });
    expect(selection).toEqual({ start: 0, end: link.length, length: link.length, focused: true });
    await expectNoHorizontalScroll(page, 360);
    await context.close();
  }
});

test("captures the resume panel at RTL/LTR viewports in light and dark", async ({ browser }) => {
  test.setTimeout(180_000);
  for (const locale of ["ar", "en"] as const) {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const page = await context.newPage();
    await login(page, "owner-a@example.test", locale);
    await openStore(page, "Store A", locale);
    await openTelegramSettings(page, locale);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const width of [320, 360, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expectNoHorizontalScroll(page, width);
        mkdirSync("docs/evidence/ux01", { recursive: true });
        await page.screenshot({
          path: `docs/evidence/ux01/${locale}-${width}-${scheme}.png`,
          fullPage: true,
        });
      }
    }
    await context.close();
  }
});
