import { mkdirSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(
  !process.env.UX01_E2E_DATABASE_URL,
  "UX01_E2E_DATABASE_URL is required for direct-creation spike tests.",
);

async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector("form, .channel-panel, .store-nav");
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
  await waitForHydration(page);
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

function directUrl(locale: "ar" | "en", storeId: string, purpose = "storefront") {
  return `/${locale}/app/stores/${storeId}/settings/telegram/direct?purpose=${purpose}`;
}

async function stubWindowOpen(page: Page, result: "window" | "blocked") {
  await page.evaluate((mode) => {
    const target = window as Window & { __tg01Opens?: string[] };
    target.__tg01Opens = [];
    target.open = ((url?: string | URL) => {
      target.__tg01Opens!.push(String(url));
      if (mode === "blocked") return null;
      const popup = {
        opener: window as Window | null,
        location: {
          replace(destination: string) {
            if (popup.opener === null) target.__tg01Opens!.push(destination);
          },
        },
      };
      return popup as unknown as Window;
    }) as typeof window.open;
  }, result);
}

async function openedLinks(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as Window & { __tg01Opens?: string[] }).__tg01Opens ?? []);
}

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function newOwnerContext(browser: Browser, email: string, locale: "ar" | "en", storeName: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, email, locale);
  await openStore(page, storeName, locale);
  return { context, page, storeId: storeIdOf(page) };
}

test("owner opens the spike from Telegram settings and one tap builds the documented link", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-a@example.test", "ar");
  await openStore(page, "Store A", "ar");
  const storeId = storeIdOf(page);
  await openTelegramSettings(page, "ar");

  // The entry is visible only because the test environment opted into TG-01.
  await expect(page.getByRole("heading", { level: 2, name: "تجربة: إنشاء بوت مباشرة" })).toBeVisible();
  await page.getByRole("link", { name: "فتح تجربة بوت المتجر" }).click();
  await expect(page).toHaveURL(new RegExp(`/settings/telegram/direct\\?purpose=storefront$`));
  await waitForHydration(page);

  await expect(page.getByRole("heading", { level: 1, name: "إنشاء بوت مباشرة من Telegram" })).toBeVisible();
  await expect(page.locator(".detail-list dd").filter({ hasText: "Store A" })).toBeVisible();
  await expect(page.getByText("@fixturestore_bot")).toBeVisible();
  await expect(page.getByText("بوت المتجر", { exact: true })).toBeVisible();
  await expect(page.getByText("تجربة مغلقة — لا تربط البوت")).toBeVisible();

  const input = page.getByLabel("اسم مستخدم البوت");
  const button = page.getByRole("button", { name: "إنشاء في Telegram" });
  await expect(input).toHaveValue(/^nkd_[0-9a-f]{16}s_bot$/);
  const initialUsername = await input.inputValue();
  expect(initialUsername).not.toContain(storeId.slice(0, 8));
  await expect(button).toBeEnabled();
  await expect(button).toHaveAttribute(
    "data-direct-link",
    `https://t.me/newbot/fixturestore_bot/${initialUsername}?name=Store+A`,
  );

  // Uppercase and the @ prefix normalize locally; no server call is needed.
  await input.fill("@NKD_AB12CD34S_BOT");
  await input.blur();
  await expect(page.locator(".form-error")).toHaveCount(0);
  await expect(button).toBeEnabled();
  await expect(button).toHaveAttribute(
    "data-direct-link",
    "https://t.me/newbot/fixturestore_bot/nkd_ab12cd34s_bot?name=Store+A",
  );

  const managedBotRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/managed-bots/")) managedBotRequests.push(request.url());
  });
  await stubWindowOpen(page, "window");
  await button.click();
  await expect.poll(() => openedLinks(page)).toEqual([
    "about:blank",
    "https://t.me/newbot/fixturestore_bot/nkd_ab12cd34s_bot?name=Store+A",
  ]);
  await page.waitForTimeout(250);
  expect(managedBotRequests).toHaveLength(0);

  // The current path is preserved, including the section and store destination.
  await expect(page.getByRole("link", { name: "فتح مسار الربط الحالي" })).toHaveAttribute(
    "href",
    `/ar/app/stores/${storeId}/settings/telegram?return=storefront#channel-title`,
  );
  await expect(page.getByText("هذه الشاشة لا تنشئ محاولة ولا تحفظ يوزرًا؛ الحفظ والتحقق يبقيان في مسار الربط الحالي.")).toBeVisible();
  await expectNoHorizontalScroll(page, 360);
});

test("invalid usernames stay local and a blocked popup exposes the direct fallback", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-a@example.test", "en");
  await openStore(page, "Store A", "en");
  const storeId = storeIdOf(page);
  await page.goto(directUrl("en", storeId));
  await waitForHydration(page);

  const input = page.getByLabel("Bot username");
  const button = page.getByRole("button", { name: "Create in Telegram" });
  await input.fill("not a username");
  await input.blur();
  await expect(page.locator(".form-error")).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute("data-direct-link", "");

  await stubWindowOpen(page, "window");
  expect(await openedLinks(page)).toEqual([]);

  await input.fill("nkd_ab12cd34s_bot");
  await input.blur();
  await expect(page.locator(".form-error")).toHaveCount(0);
  await expect(button).toBeEnabled();
  await stubWindowOpen(page, "blocked");
  await button.click();
  await expect(page.getByText(/Telegram did not open automatically/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Open the link directly" })).toHaveAttribute(
    "href",
    "https://t.me/newbot/fixturestore_bot/nkd_ab12cd34s_bot?name=Store+A",
  );
  // The blocked window still counts the single user tap; the fallback is an anchor.
  await expect.poll(() => openedLinks(page)).toEqual(["about:blank"]);
  await expect(page.getByRole("link", { name: "Open the current linking path" })).toBeVisible();
});

test("merchant purpose keeps its manager, username suffix and return section", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-a@example.test", "ar");
  await openStore(page, "Store A", "ar");
  const storeId = storeIdOf(page);
  await openTelegramSettings(page, "ar");
  await page.getByRole("link", { name: "فتح تجربة بوت الإشعارات" }).click();
  await expect(page).toHaveURL(new RegExp(`/settings/telegram/direct\\?purpose=merchant$`));
  await waitForHydration(page);

  await expect(page.locator(".detail-list dd").filter({ hasText: "Store A" })).toBeVisible();
  await expect(page.getByText("@fixturemerchant_bot")).toBeVisible();
  await expect(page.getByText("بوت الإشعارات", { exact: true })).toBeVisible();
  const input = page.getByLabel("اسم مستخدم البوت");
  await expect(input).toHaveValue(/^nkd_[0-9a-f]{16}m_bot$/);
  const username = await input.inputValue();
  expect(username).not.toContain(storeId.slice(0, 8));
  await expect(page.getByRole("button", { name: "إنشاء في Telegram" })).toHaveAttribute(
    "data-direct-link",
    `https://t.me/newbot/fixturemerchant_bot/${username}?name=Store+A`,
  );
  await expect(page.getByRole("link", { name: "فتح مسار الربط الحالي" })).toHaveAttribute(
    "href",
    `/ar/app/stores/${storeId}/settings/telegram?return=merchant#notifications-title`,
  );
});

test("sign-in preserves the direct experiment destination and bot purpose", async ({ browser }) => {
  const setup = await newOwnerContext(browser, "owner-a@example.test", "en", "Store A");
  try {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto(directUrl("en", setup.storeId, "merchant"));
      await expect(page).toHaveURL(/\/en\/login\?next=/);
      expect(new URL(page.url()).searchParams.get("next")).toBe(
        `/en/app/stores/${setup.storeId}/settings/telegram/direct?return=merchant`,
      );
    } finally {
      await context.close();
    }
  } finally {
    await setup.context.close();
  }
});

test("members and owners of another store cannot open the experiment", async ({ browser }) => {
  const setup = await newOwnerContext(browser, "owner-a@example.test", "ar", "Store A");
  const storeAId = setup.storeId;
  await setup.context.close();

  const member = await browser.newContext();
  const memberPage = await member.newPage();
  await memberPage.setViewportSize({ width: 360, height: 800 });
  await login(memberPage, "member-a@example.test", "ar");
  await openStore(memberPage, "Store A", "ar");
  const memberResponse = await memberPage.goto(directUrl("ar", storeAId));
  expect(memberResponse?.status()).toBe(404);
  await member.close();

  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await otherPage.setViewportSize({ width: 360, height: 800 });
  await login(otherPage, "owner-b@example.test", "ar");
  await openStore(otherPage, "Store B", "ar");
  const otherResponse = await otherPage.goto(directUrl("ar", storeAId));
  expect(otherResponse?.status()).toBe(404);
  await other.close();
});

test("captures the direct-creation spike at RTL/LTR widths in light and dark", async ({ browser }) => {
  test.setTimeout(180_000);
  for (const locale of ["ar", "en"] as const) {
    const session = await newOwnerContext(
      browser,
      "owner-a@example.test",
      locale,
      "Store A",
    );
    const { page, storeId } = session;
    await openTelegramSettings(page, locale);
    await expect(page.getByRole("heading", { level: 2, name: locale === "ar" ? "تجربة: إنشاء بوت مباشرة" : "Experiment: create a bot directly" })).toBeVisible();
    mkdirSync("docs/evidence/tg01", { recursive: true });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.screenshot({ path: `docs/evidence/tg01/entry-${locale}-360.png`, fullPage: true });
    await page.goto(directUrl(locale, storeId));
    await waitForHydration(page);
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const width of [320, 360, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 800 });
        await expectNoHorizontalScroll(page, width);
        mkdirSync("docs/evidence/tg01", { recursive: true });
        await page.screenshot({
          path: `docs/evidence/tg01/${locale}-${width}-${scheme}.png`,
          fullPage: true,
        });
      }
    }
    await session.context.close();
  }
});
