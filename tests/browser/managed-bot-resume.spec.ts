import { merchantLanding, openMerchantStore } from "./fixtures/merchant-landing";
import { mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { expect, test, type Page, type Request } from "@playwright/test";
import { sql } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";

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
  await expect(page).toHaveURL(merchantLanding(locale));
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
  await openMerchantStore(page, label);
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
  // The home destination has no channel panel anymore (UX-02); wait for the
  // shared shell instead.
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-merchant-v2="nav"]');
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

type AssistantFixture = {
  storeId: string;
  storeName: string;
  botId: string;
  activatedAt: Date;
};

function fixtureDatabase() {
  const url = process.env.UX01_E2E_DATABASE_URL;
  if (!url) throw new Error("UX01_E2E_DATABASE_URL is required.");
  return createDatabase(url);
}

// Disposable synthetic store/bot for test-evidence states the shared seed does
// not cover. No provider request or real Telegram credential is involved.
async function seedAssistantFixture(
  status: "sent" | "unknown" | "failed",
  stale = false,
): Promise<AssistantFixture> {
  const connection = fixtureDatabase();
  try {
    const [owner] = await connection.db.execute<{ id: string }>(
      sql`select id from users where email = 'owner-d@example.test' limit 1`,
    );
    if (!owner?.id) throw new Error("owner-d fixture is missing.");
    const storeId = randomUUID();
    const botId = randomUUID();
    const storeName = `Assistant ${randomUUID().slice(0, 8)}`;
    const activatedAt = new Date(Date.now() - 60 * 60_000);
    const lastTestAt = stale ? new Date(activatedAt.getTime() - 1_000) : new Date();
    await connection.db.execute(sql`
      insert into stores (id, name, name_ar, name_en, created_by)
      values (${storeId}, ${storeName}, ${storeName}, ${storeName}, ${owner.id})
    `);
    await connection.db.execute(sql`update stores set status = 'active' where id = ${storeId}`);
    await connection.db.execute(sql`
      insert into memberships (store_id, user_id, role, status)
      values (${storeId}, ${owner.id}, 'owner', 'active')
    `);
    await connection.db.execute(sql`
      insert into notification_bots (
        id, store_id, provider, status, generation, provider_bot_id, bot_username,
        bot_token_ciphertext, webhook_secret_hash, webhook_secret_ciphertext, webhook_url,
        linked_telegram_user_id, linked_telegram_chat_id, linked_telegram_username,
        provider_verified_at, activated_at, last_test_at, last_test_status, created_by_user_id
      ) values (
        ${botId}, ${storeId}, 'telegram', 'active', 1,
        ${`99${Math.floor(Math.random() * 10_000_000).toString().padStart(7, "0")}`},
        ${`assistant_${storeId.slice(0, 8)}_bot`},
        'fixture', 'fixture', 'fixture', 'https://example.test/webhook',
        '91001', '91001', 'fixture_merchant',
        ${activatedAt.toISOString()}, ${activatedAt.toISOString()}, ${lastTestAt.toISOString()}, ${status}, ${owner.id}
      )
    `);
    await connection.db.execute(sql`
      insert into notification_bot_attempts (
        store_id, bot_id, secret_hash, state, candidate_telegram_user_id, candidate_chat_id,
        candidate_username, candidate_recorded_at, confirmed_by_user_id, confirmed_at, expires_at
      ) values (
        ${storeId}, ${botId}, ${`fixture-hash-${botId}`}, 'confirmed', '91001', '91001',
        'fixture_merchant', ${activatedAt.toISOString()}, ${owner.id}, ${activatedAt.toISOString()},
        ${new Date(activatedAt.getTime() + 600_000).toISOString()}
      )
    `);
    await connection.db.execute(sql`
      insert into notification_targets (store_id, kind, provider, bot_id, generation, active)
      values (${storeId}, 'merchant', 'telegram', ${botId}, 1, true)
    `);
    return { storeId, storeName, botId, activatedAt };
  } finally {
    await connection.close();
  }
}

async function updateAssistantTest(
  fixture: AssistantFixture,
  status: "sent" | "unknown" | "failed",
  lastTestAt: Date,
) {
  const connection = fixtureDatabase();
  try {
    await connection.db.execute(sql`
      update notification_bots
      set last_test_status = ${status}, last_test_at = ${lastTestAt.toISOString()}
      where id = ${fixture.botId}
    `);
  } finally {
    await connection.close();
  }
}

async function removeAssistantFixture(fixture: AssistantFixture) {
  const connection = fixtureDatabase();
  try {
    await connection.db.execute(sql`delete from stores where id = ${fixture.storeId}`);
  } finally {
    await connection.close();
  }
}

// A synthetic overview payload for controlled route interception. The payload
// mirrors the public DTO shape returned by GET /api/stores/:id/notifications.
function assistantOverview(
  fixture: AssistantFixture,
  lastTestStatus: "sent" | "unknown" | "failed" | null,
  lastTestAt: Date | null,
): { overview: unknown } {
  const currentTest =
    lastTestStatus === "sent" &&
    lastTestAt &&
    lastTestAt.getTime() >= fixture.activatedAt.getTime();
  const outcome =
    lastTestStatus === "sent"
      ? currentTest
        ? "current"
        : "stale"
      : lastTestStatus === "unknown"
        ? "unknown"
        : lastTestStatus === "failed"
          ? "failed"
          : "none";
  return {
    overview: {
      bot: {
        id: fixture.botId,
        status: "active",
        generation: 1,
        botUsername: `assistant_${fixture.storeId.slice(0, 8)}_bot`,
        linkedTelegramUsername: "fixture_merchant",
        activatedAt: fixture.activatedAt.toISOString(),
        lastTestAt: lastTestAt ? lastTestAt.toISOString() : null,
        lastTestStatus,
        lastTestErrorCode: null,
      },
      attempt: null,
      target: { id: randomUUID(), active: true, generation: 1 },
      eventCounts: {},
      intentCounts: {},
      events: [],
      readiness: {
        state: currentTest ? "ready" : outcome === "none" ? "connected_untested" : "attention",
        connection: { state: "connected", managed: false },
        testEvidence: {
          outcome,
          testedAt: lastTestAt ? lastTestAt.toISOString() : null,
          currentTestedAt: currentTest && lastTestAt ? lastTestAt.toISOString() : null,
          errorCode: null,
        },
        operational: {
          eligible: Boolean(currentTest),
          status: currentTest ? "ready" : outcome === "none" ? "untested" : "blocked",
          reason: currentTest ? null : "test_required",
        },
        deliveryHealth: {
          pending: 0,
          processing: 0,
          sent: 0,
          unknown: 0,
          failed: 0,
          superseded: 0,
          abandoned: 0,
          degraded: false,
        },
        conversations: {
          applicable: false,
          featureEnabled: false,
          primary: null,
          notificationBotStatus: null,
          storeBotStatus: null,
          storeBotFallbackEnabled: false,
          merchantRelayDisabled: false,
        },
      },
    },
  };
}

type OverviewReadBehavior = {
  mode: "hold" | "fail" | "respond";
  payload: { overview: unknown };
  held: Array<() => Promise<void>>;
};

async function interceptOverviewReads(page: Page, mode: OverviewReadBehavior["mode"]): Promise<OverviewReadBehavior> {
  const behavior: OverviewReadBehavior = { mode, payload: { overview: null }, held: [] };
  await page.route("**/api/stores/*/notifications", async (route) => {
    if (route.request().method() !== "GET") {
      await route.fallback();
      return;
    }
    if (behavior.mode === "hold") {
      behavior.held.push(() => route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(behavior.payload),
      }));
      return;
    }
    if (behavior.mode === "fail") {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "internal" } }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(behavior.payload),
    });
  });
  return behavior;
}

test("owner resumes the awaiting storefront attempt across reload and a new tab without creating another one", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-a@example.test", "ar");
  await openStore(page, "Store A", "ar");
  await openTelegramSettings(page, "ar");

  await expect(page.getByRole("heading", { level: 2, name: "بوت المتجر على تيليجرام" })).toBeVisible();
  const openLink = page.locator(".channel-state a.button[href^='https://t.me/fixturestore_bot']");
  await expect(openLink).toBeVisible();
  await expect(page.getByRole("button", { name: "نسخ رابط المتجر" })).toHaveCount(0);
  await expect(page.getByText("افتح Telegram واضغط «بدء». يمكنك تعديل الاسم والمعرّف المقترحين قبل الإنشاء.")).toBeVisible();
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
  await expect(secondTab.locator(".channel-state a.button[href^='https://t.me/fixturestore_bot']"))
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
  await expect(page.locator(".channel-state a.button[href^='https://t.me/fixturestore_bot']")).toBeVisible();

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

  await expect(page.getByText("Linking was not completed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  const newAttempt = page.getByRole("button", { name: "Try again" });
  await expect(newAttempt).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy store link" })).toHaveCount(0);

  await newAttempt.click();
  await expect(page.getByText("Linking was not completed.")).toHaveCount(0);
  await expect(page.locator(".channel-state a.button[href^='https://t.me/fixturestore_bot']")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create storefront bot" })).toHaveCount(0);
});

test("an unlinked store points to the existing creation action and offers no share link", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-d@example.test", "ar");
  await openStore(page, "Store D", "ar");
  await openTelegramSettings(page, "ar");

  await expect(page.getByText("مساعد متجرك", { exact: true })).toBeVisible();
  await expect(page.getByText("غير مُعدّ (اختياري)")).toBeVisible();
  await expect(page.getByText("الربط اختياري، ومتجرك يعمل بدونه.")).toBeVisible();
  await expect(page.getByRole("button", { name: "إنشاء بوت المتجر" })).toBeVisible();
  await expect(page.getByRole("button", { name: "إنشاء بوت مساعد التاجر" })).toBeVisible();
  await expect(page.getByRole("button", { name: "نسخ رابط المتجر" })).toHaveCount(0);
  await expect(page.locator("#storefront-buyer-link")).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);
});

// An Android UA is enough to test the actual app-targeted retry link in the
// ordinary desktop CI browser. No real provider or Telegram app is invoked.
for (const purpose of ["storefront", "merchant"] as const) {
  test(`Android ${purpose} start keeps a single resumable official-app link`, async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (Linux; Android 15)" });
    });
    const username = purpose === "storefront" ? "fixturestore_bot" : "fixturemerchant_bot";
    const challenge = "Az_-".repeat(10) + "9Xy";
    const attempt = {
      id: randomUUID(), expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      managerLink: `https://t.me/${username}?start=${challenge}`,
      telegramUserId: null, telegramUsername: null, botUsername: null,
    };
    let starts = 0;
    let proved = false;
    let switched = false;
    const fresh = "Z".repeat(43);
    await page.route(`**/api/stores/*/managed-bots/${purpose}`, async route => {
      if (route.request().method() !== "POST") return route.continue();
      const { action } = route.request().postDataJSON();
      if (action === "start") starts += 1;
      if (action === "switch-account") {
        expect(route.request().postDataJSON()).toMatchObject({ confirm: true, attemptId: attempt.id });
        switched = true;
      }
      await route.fulfill({ json: { attempt: starts > 0 ? { ...attempt, canSwitch: !switched,
        ...(switched ? { switching: !proved, managerLink: attempt.managerLink.replace(challenge, fresh) } : {}), ...(proved ? { creationUsername: "suggested_bot", telegramUserId: "42" } : {}) } : null } });
    });
    await login(page, "owner-d@example.test", "en");
    await openStore(page, "Store D", "en");
    await openTelegramSettings(page, "en");
    const create = page.getByRole("button", { name: purpose === "storefront" ? "Create storefront bot" : "Create Merchant Assistant" });
    await create.click();
    const fallback = page.locator(`a.button[href^="intent://resolve?domain=${username}&start=${challenge}"]`);
    const panel = page.locator(`[data-merchant-v2="m75-waiting-${purpose}"]`);
    const check = panel.getByRole("button", { name: "Check again" });
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(fallback).toHaveCount(1);
    await expect(fallback).toBeVisible();
    await expect(check).toBeVisible();
    await expect(fallback).toHaveAttribute("href", /#Intent;scheme=tg;package=org\.telegram\.messenger;S\.browser_fallback_url=/);
    await expect(panel.locator('a[href^="https://t.me/"]')).toHaveCount(0);
    const help = panel.getByText("Can’t open creation?", { exact: true });
    await help.click();
    await expect(panel.getByText("@" + username, { exact: true })).toBeVisible();
    await stubClipboard(page, "copied");
    await panel.getByRole("button", { name: "Copy linking command" }).click();
    expect(await copiedStoreLinks(page)).toEqual(["/start " + challenge]);
    await stubClipboard(page, "blocked");
    await panel.getByRole("button", { name: "Copy linking command" }).click();
    await expect(panel.getByRole("textbox")).toHaveValue("/start " + challenge);
    await expectNoHorizontalScroll(page, 360);
    await help.click();
    const primary = (await fallback.boundingBox())!;
    const secondary = (await check.boundingBox())!;
    expect(Math.abs(primary.width - secondary.width)).toBeLessThanOrEqual(1);
    expect(primary.y).toBeLessThan(secondary.y);
    expect(primary.height).toBeGreaterThanOrEqual(44);
    await expectNoHorizontalScroll(page, 360);
    expect(starts).toBe(1);
    await page.reload();
    await waitForHydration(page);
    await expect(fallback).toHaveCount(1);
    await expect(fallback).toBeVisible();
    expect(starts).toBe(1);
    const change = panel.getByRole("button", { name: "Use another Telegram account" });
    await change.click();
    await panel.getByRole("button", { name: "Keep current account" }).click();
    expect(switched).toBe(false);
    await change.click();
    await panel.getByRole("button", { name: "Confirm account switch" }).click();
    await expect(fallback).toHaveCount(0);
    await expect(change).toHaveCount(0);
    await expect(panel.locator(`a[href^="intent://resolve?domain=${username}&start=${fresh}"]`)).toBeVisible();
    await expectNoHorizontalScroll(page, 360);
    proved = true;
    await check.click();
    const direct = panel.getByRole("link", { name: "Open bot creation" });
    await expect(direct).toHaveAttribute("href", new RegExp("^intent://newbot\\?manager=" + username + "&username=suggested_bot#Intent;scheme=tg;package=org\\.telegram\\.messenger;"));
    expect(await direct.getAttribute("href")).not.toContain(challenge);
    expect(starts).toBe(1);
  });
}

test("a created merchant bot shows the next linking step, not a connection", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-a@example.test", "ar");
  await openStore(page, "Store A", "ar");
  await openTelegramSettings(page, "ar");

  await expect(page.getByRole("heading", { level: 2, name: "مساعد متجرك" })).toBeVisible();
  await expect(page.getByText("مساعد متجرك", { exact: true })).toBeVisible();
  await expect(page.getByText("المساعد جاهز للتأكيد")).toBeVisible();
  await expect(page.getByText(/@[a-z][a-z0-9]{0,15}agentbot/i)).toBeVisible();
  const account = page.locator(".channel-state bdi", { hasText: "@owner_tg" });
  await expect(account).toBeVisible();
  await expect(page.getByText(/أكد حساب Telegram:/)).toBeVisible();
  const linkButton = page.getByRole("button", { name: "فتح البوت وتأكيد الربط" });
  await expect(linkButton).toBeVisible();
  await linkButton.focus();
  await expect(linkButton).toBeFocused();
  await expect(page.getByText("المساعد متصل للتنبيهات")).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);

  // A reload and a second tab restore the same created assistant and never
  // turn the created step into a duplicate attempt.
  const username = await page.locator(".channel-state p.form-success").textContent();
  await page.reload();
  await waitForHydration(page);
  await expect(page.locator(".channel-state p.form-success")).toHaveText(username!);
  await expect(page.getByRole("button", { name: "فتح البوت وتأكيد الربط" })).toBeVisible();

  const secondTab = await context.newPage();
  await secondTab.setViewportSize({ width: 360, height: 800 });
  await secondTab.goto(page.url());
  await waitForHydration(secondTab);
  await expect(secondTab.locator(".channel-state p.form-success")).toHaveText(username!);
  await expect(secondTab.getByRole("button", { name: "فتح البوت وتأكيد الربط" })).toBeVisible();
  await secondTab.close();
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
  await expect(page.locator(".channel-state a.button[href^='https://t.me/fixturestore_bot']")).toBeVisible();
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
    await expect(page).toHaveURL(merchantLanding("en"));
    await context.close();
  }
});

test("Android opens the active store in Telegram from settings and the channel panel", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Mozilla/5.0 (Linux; Android 16)" });
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-c@example.test", "en");
  await openStore(page, "Store C", "en");
  await page.getByRole("link", { name: "My store", exact: true }).click();
  const official = /^intent:\/\/resolve\?domain=nks_active_c_bot#Intent;scheme=tg;package=org\.telegram\.messenger;/;
  await expect(page.locator('[data-merchant-v2="settings-open-store"]')).toHaveAttribute("href", official);
  await page.getByRole("link", { name: /^Your Telegram store/ }).click();
  await expect(page.locator('a[href^="intent://resolve?domain=nks_active_c_bot"]')).toHaveAttribute("href", official);
  await expect(page.locator('a[href^="https://t.me/nks_active_c_bot"]')).toHaveCount(0);
  await expect(page.locator("#storefront-buyer-link")).toHaveValue("https://t.me/nks_active_c_bot");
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

test("Merchant Assistant separates unknown, stale, failed and current test evidence from readiness", async ({ page }) => {
  test.setTimeout(120_000);
  const fixture = await seedAssistantFixture("unknown");
  try {
    await page.setViewportSize({ width: 360, height: 800 });
    await login(page, "owner-d@example.test", "en");
    await openStore(page, fixture.storeName, "en");
    await openTelegramSettings(page, "en");

    const panel = page.locator(".notification-panel");
    const state = panel.locator(".state-message");
    await expect(panel.getByText("Merchant Assistant", { exact: true })).toBeVisible();
    await expect(state).toContainText("Needs attention");
    await expect(state).toContainText("The last test outcome is unknown");
    await expect(panel.locator(".state-message-success")).toHaveCount(0);
    await expect(panel.getByText("Assistant connected for alerts")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Send test message" })).toBeVisible();

    // A successful test older than this connection is stale evidence.
    await updateAssistantTest(fixture, "sent", new Date(fixture.activatedAt.getTime() - 1_000));
    await page.reload();
    await waitForHydration(page);
    await expect(state).toContainText("Needs attention");
    await expect(state).toContainText("The last successful test is older than this connection");
    await expect(panel.locator(".state-message-success")).toHaveCount(0);

    await updateAssistantTest(fixture, "failed", new Date());
    await page.reload();
    await waitForHydration(page);
    await expect(state).toContainText("Needs attention");
    await expect(state).toContainText("The last test failed");
    await expect(panel.locator(".state-message-success")).toHaveCount(0);

    // Only a current successful test with the active target is shown as
    // current evidence; recorded evidence never claims recipient eligibility,
    // which the server re-checks before every send.
    await updateAssistantTest(fixture, "sent", new Date());
    await page.reload();
    await waitForHydration(page);
    await expect(state).toContainText("Assistant connected for alerts");
    await expect(state).toContainText("Telegram accepted the test. Customer messages have separate settings");
    await expect(panel.locator(".detail-list")).toContainText("Eligible (as of check)");
    await expect(panel.locator(".detail-list")).toContainText("Telegram accepted the test for this connection");
    await expect(panel.locator(".state-message-info")).toBeVisible();
    await expect(panel.locator(".state-message-success")).toHaveCount(0);
    await expectNoHorizontalScroll(page, 360);
  } finally {
    await removeAssistantFixture(fixture);
  }
});

test("AR/EN mobile and desktop distinguish optional setup and unknown test evidence", async ({ browser }, testInfo) => {
  test.setTimeout(180_000);
  const optional = {
    ar: { state: "غير مُعدّ (اختياري)", create: "إنشاء بوت مساعد التاجر" },
    en: { state: "Not set up (optional)", create: "Create Merchant Assistant" },
  } as const;

  for (const locale of ["ar", "en"] as const) {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const page = await context.newPage();
    await login(page, "owner-d@example.test", locale);
    await openStore(page, "Store D", locale);
    await openTelegramSettings(page, locale);
    const panel = page.locator(".notification-panel");
    await expect(panel.locator(".state-message")).toContainText(optional[locale].state);
    await expect(panel.getByRole("button", { name: optional[locale].create })).toBeVisible();
    await expect(panel.getByText("Assistant connected for alerts")).toHaveCount(0);
    await expect(panel.getByText("المساعد متصل للتنبيهات")).toHaveCount(0);
    await expectNoHorizontalScroll(page, 360);
    await context.close();
  }

  const fixture = await seedAssistantFixture("unknown");
  try {
    for (const locale of ["ar", "en"] as const) {
      for (const width of [360, 1280]) {
        const context = await browser.newContext({ viewport: { width, height: 900 }, colorScheme: "light" });
        const page = await context.newPage();
        await login(page, "owner-d@example.test", locale);
        await openStore(page, fixture.storeName, locale);
        await openTelegramSettings(page, locale);
        const panel = page.locator(".notification-panel");
        await expect(panel.locator(".state-message")).toContainText(
          locale === "ar" ? "يحتاج إلى مراجعة" : "Needs attention",
        );
        await expect(panel.locator(".state-message")).toContainText(
          locale === "ar" ? "نتيجة آخر اختبار غير معروفة" : "The last test outcome is unknown",
        );
        await expect(panel.locator(".state-message-success")).toHaveCount(0);
        await expectNoHorizontalScroll(page, width);
        await page.screenshot({
          path: testInfo.outputPath(`assistant-unknown-${locale}-${width}.png`),
          fullPage: true,
        });
        await context.close();
      }
    }
  } finally {
    await removeAssistantFixture(fixture);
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

test("an older delayed overview GET cannot overwrite a newer mutation result", async ({ page }) => {
  test.setTimeout(90_000);
  const fixture = await seedAssistantFixture("failed");
  try {
    await page.setViewportSize({ width: 360, height: 800 });
    await login(page, "owner-d@example.test", "en");
    await openStore(page, fixture.storeName, "en");
    await openTelegramSettings(page, "en");

    const panel = page.locator(".notification-panel");
    const state = panel.locator(".channel-state").first().locator(".state-message");
    await expect(state).toContainText("Needs attention");

    const behavior = await interceptOverviewReads(page, "hold");
    let csrfHeader: string | null = null;
    await page.route("**/api/stores/*/notifications/bot/test", async (route) => {
      if (route.request().method() !== "POST") {
        await route.fallback();
        return;
      }
      csrfHeader = route.request().headers()["x-nokmel-csrf"] ?? null;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ result: { status: "sent" } }),
      });
    });

    // A focus read starts before the mutation and is held back.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => behavior.held.length).toBe(1);

    // The mutation completes first and the server has newer evidence.
    await page.getByRole("button", { name: "Send test message" }).click();
    await expect(page.getByText("The test message was sent.")).toBeVisible();
    expect(csrfHeader).toBeTruthy();
    await expect(page.getByRole("button", { name: "Send test message" })).toBeDisabled();

    // The older read resolves afterwards carrying pre-mutation evidence.
    behavior.payload = assistantOverview(fixture, "failed", new Date());
    await behavior.held[0]();

    // The mutation-scheduled refresh then resolves with post-mutation evidence.
    await expect.poll(() => behavior.held.length).toBe(2);
    await expect(page.getByRole("button", { name: "Send test message" })).toBeDisabled();
    behavior.payload = assistantOverview(fixture, "sent", new Date());
    await behavior.held[1]();

    // The newest evidence wins; the delayed older payload never regresses it.
    await expect(state).toContainText("Assistant connected for alerts");
    await expect(panel.getByText("Needs attention")).toHaveCount(0);
    await expect(panel.locator(".detail-list")).toContainText("Telegram accepted the test for this connection");
    await expect(page.getByText("The test message was sent.")).toBeVisible();
  } finally {
    await removeAssistantFixture(fixture);
  }
});

test("out-of-order focus reads collapse into one follow-up read and the latest state wins", async ({ page }) => {
  const fixture = await seedAssistantFixture("sent");
  try {
    await page.setViewportSize({ width: 360, height: 800 });
    await login(page, "owner-d@example.test", "en");
    await openStore(page, fixture.storeName, "en");
    await openTelegramSettings(page, "en");

    const panel = page.locator(".notification-panel");
    const state = panel.locator(".channel-state").first().locator(".state-message");
    await expect(state).toContainText("Assistant connected for alerts");

    const behavior = await interceptOverviewReads(page, "hold");

    // First read starts and is held back.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => behavior.held.length).toBe(1);

    // A burst of resume events requests more reads; they coalesce instead of
    // overlapping with the in-flight one.
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });

    // The first read resolves with an older snapshot (unknown test outcome).
    behavior.payload = assistantOverview(fixture, "unknown", new Date());
    await behavior.held[0]();

    // Exactly one coalesced follow-up read runs and sees the newest snapshot.
    await expect.poll(() => behavior.held.length).toBe(2);
    behavior.payload = assistantOverview(fixture, "sent", new Date());
    await behavior.held[1]();

    await expect(state).toContainText("Assistant connected for alerts");
    await expect(state).toContainText(
      "Telegram accepted the test. Customer messages have separate settings",
    );
    await expect(panel.getByText("Needs attention")).toHaveCount(0);
    // No overlap: the burst produced exactly two sequential reads.
    await page.waitForTimeout(500);
    expect(behavior.held.length).toBe(2);
  } finally {
    await removeAssistantFixture(fixture);
  }
});

test("a failed resume read never claims current readiness and a later refresh restores it", async ({ page }) => {
  const fixture = await seedAssistantFixture("sent");
  try {
    await page.setViewportSize({ width: 320, height: 800 });
    await login(page, "owner-d@example.test", "en");
    await openStore(page, fixture.storeName, "en");
    await openTelegramSettings(page, "en");

    const panel = page.locator(".notification-panel");
    const state = panel.locator(".channel-state").first().locator(".state-message");
    await expect(state).toContainText("Assistant connected for alerts");

    const behavior = await interceptOverviewReads(page, "fail");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    // A failed read must not keep presenting old evidence as current, and
    // state-dependent actions must stay paused.
    await expect(state).toContainText("Current verification is unavailable.");
    await expect(panel.getByText("Assistant connected for alerts")).toHaveCount(0);
    const sendTest = page.getByRole("button", { name: "Send test message" });
    await expect(sendTest).toBeDisabled();
    const retry = panel.getByRole("button", { name: "Check again", exact: true });
    await expect(retry).toBeVisible();
    await expectNoHorizontalScroll(page, 320);

    // A later successful refresh restores accurate evidence and re-enables
    // the actions; the retry is reachable by keyboard.
    behavior.mode = "respond";
    behavior.payload = assistantOverview(fixture, "sent", new Date());
    await retry.focus();
    await expect(retry).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(state).toContainText("Assistant connected for alerts");
    await expect(panel.getByText("Current verification is unavailable.")).toHaveCount(0);
    await expect(sendTest).toBeEnabled();
    await expectNoHorizontalScroll(page, 320);
  } finally {
    await removeAssistantFixture(fixture);
  }
});

test("AR stale verification copy renders at a narrow viewport without overflow", async ({ page }) => {
  const fixture = await seedAssistantFixture("sent");
  try {
    await page.setViewportSize({ width: 320, height: 800 });
    await login(page, "owner-d@example.test", "ar");
    await openStore(page, fixture.storeName, "ar");
    await openTelegramSettings(page, "ar");

    const panel = page.locator(".notification-panel");
    const state = panel.locator(".channel-state").first().locator(".state-message");
    await expect(state).toContainText("المساعد متصل للتنبيهات");

    await interceptOverviewReads(page, "fail");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));

    await expect(state).toContainText("تعذّر التحقق من الحالة الحالية.");
    const retry = panel.getByRole("button", { name: "أعد التحقق", exact: true });
    await expect(retry).toHaveCount(1);
    await expect(retry).toBeVisible();
    await expect(panel.getByRole("button", { name: "إرسال رسالة اختبار", exact: true })).toBeDisabled();
    await expectNoHorizontalScroll(page, 320);
  } finally {
    await removeAssistantFixture(fixture);
  }
});

test("notification panel reads never provision on reload, focus or another tab", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "owner-a@example.test", "en");
  await openStore(page, "Store A", "en");
  await openTelegramSettings(page, "en");

  let provisioningPosts = 0;
  let overviewGets = 0;
  const watch = (target: Page) => target.on("request", (request) => {
    const url = request.url();
    if (request.method() === "POST" && /\/api\/stores\/[0-9a-f-]+\/notifications\/bot\//.test(url)) {
      provisioningPosts += 1;
    }
    if (request.method() === "POST" && /\/api\/stores\/[0-9a-f-]+\/managed-bots\/merchant$/.test(url)) {
      const body = request.postData();
      try {
        if (body && !["status", "resume"].includes(JSON.parse(body).action)) provisioningPosts += 1;
      } catch {
        // Ignore malformed bodies from other sources.
      }
    }
    if (request.method() === "GET" && /\/api\/stores\/[0-9a-f-]+\/notifications$/.test(url)) {
      overviewGets += 1;
    }
  });
  watch(page);

  await expect(page.locator(".notification-panel")).toBeVisible();
  await page.reload();
  await waitForHydration(page);
  await page.bringToFront();
  // React props may attach before passive effects register their listeners.
  // Re-issue the focus/visibility stimulus until the overview read is observed.
  await expect.poll(async () => {
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    return overviewGets;
  }, { timeout: 15_000 }).toBeGreaterThan(0);

  const secondTab = await context.newPage();
  watch(secondTab);
  await secondTab.setViewportSize({ width: 360, height: 800 });
  await secondTab.goto(page.url());
  await waitForHydration(secondTab);
  await expect(secondTab.locator(".notification-panel")).toBeVisible();
  await secondTab.close();

  expect(provisioningPosts).toBe(0);
});

test("server-owned readiness surfaces unverified operational recipient and resets across store switches", async ({ page }) => {
  test.setTimeout(120_000);
  const fixture = await seedAssistantFixture("sent");
  const connection = fixtureDatabase();
  try {
    // Remove the confirmed attempt proof so the bot is active + tested in SQL
    // yet ineligible under C1 operational recipient verification.
    await connection.db.execute(sql`
      delete from notification_bot_attempts where bot_id = ${fixture.botId}
    `);

    await page.setViewportSize({ width: 360, height: 800 });
    await login(page, "owner-d@example.test", "en");
    await openStore(page, fixture.storeName, "en");
    await openTelegramSettings(page, "en");

    const panel = page.locator(".notification-panel");
    const state = panel.locator(".channel-state").first().locator(".state-message");
    await expect(state).toContainText("Needs attention");
    await expect(state).toContainText("could not verify an eligible active owner recipient");
    await expect(panel.locator(".detail-list")).toContainText("Ineligible");
    await expect(panel.getByText("Assistant connected for alerts")).toHaveCount(0);

    // Switch to Store D (unconfigured optional setup): the WP-A shell keeps
    // the store list behind the shared switcher disclosure on workspace pages.
    await page.locator('[data-merchant-v2="store-switcher-trigger"]').click();
    await page.locator('[data-merchant-v2-row="switcher-all-stores"]').click();
    await page.waitForURL("**/en/app");
    await expect(page.locator('[data-merchant-v2="m06-store-card"], .store-card', {hasText: "Store D"})).toBeVisible();
    await openStore(page, "Store D", "en");
    await openTelegramSettings(page, "en");
    await expect(state).toContainText("Not set up (optional)");
    await expect(panel.locator(".detail-list")).toContainText("Not set up");
    await expect(panel.getByText("Ineligible")).toHaveCount(0);
    await expectNoHorizontalScroll(page, 360);
  } finally {
    await connection.close();
    await removeAssistantFixture(fixture);
  }
});

for (const purpose of ["storefront", "merchant"] as const) {
  test(`known ${purpose} recovery is one explicit action and no token or username entry`, async ({ page }) => {
    const candidate = {
      id: randomUUID(), expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      managerLink: null, telegramUserId: "42", telegramUsername: "owner",
      botUsername: null, canRecover: true, knownRecoveryUsername: "known_fixture_bot",
      recoveryPending: false, knownRecoveryRequested: false,
    };
    let mutations = 0;
    let requested = false;
    let proved = false;
    await page.route(`**/api/stores/*/managed-bots/${purpose}`, async route => {
      if (route.request().method() !== "POST") return route.continue();
      const body = route.request().postDataJSON();
      if (body.action !== "status") {
        expect(body).toEqual({ action: "recover-known", attemptId: candidate.id });
        mutations += 1;
        requested = true;
      }
      await route.fulfill({ json: { attempt: proved
        ? { ...candidate, botUsername: candidate.knownRecoveryUsername, knownRecoveryUsername: null, knownRecoveryRequested: false, recoveryPending: false }
        : { ...candidate, knownRecoveryRequested: requested, recoveryPending: requested } } });
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await login(page, "owner-d@example.test", "en");
    await openStore(page, "Store D", "en");
    await openTelegramSettings(page, "en");
    const panel = page.locator(`[data-merchant-v2="managed-bot-${purpose}"]`);
    const known = panel.locator('[data-merchant-v2="m76-known-recovery"]');
    await expect(known).toContainText("@known_fixture_bot");
    await expect(panel.locator("input")).toHaveCount(0);
    expect(mutations).toBe(0);
    await known.locator('[data-merchant-v2="m76-resume-known"]').click();
    await expect(known).toContainText("Waiting for Telegram confirmation");
    expect(mutations).toBe(1);
    await page.reload();
    await waitForHydration(page);
    await expect(known).toContainText("Waiting for Telegram confirmation");
    proved = true;
    await known.getByRole("button", { name: "Check again" }).click();
    await expect(panel.locator(`[data-merchant-v2="m75-ready-confirm-${purpose}"]`)).toBeVisible();
    expect(mutations).toBe(1);
  });
}


for (const { purpose, locale } of [
  { purpose: "storefront", locale: "ar" },
  { purpose: "merchant", locale: "en" },
] as const) {
  test(`cancel ${purpose} recovery in ${locale} and allow a fresh attempt`, async ({ page }) => {
    const candidate = {
      id: randomUUID(), expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      managerLink: null, telegramUserId: "42", telegramUsername: "owner",
      botUsername: null, canRecover: true, knownRecoveryUsername: "known_fixture_bot",
      recoveryPending: true, knownRecoveryRequested: true,
    };
    let cancelled = false;
    let mutations = 0;
    await page.route(`**/api/stores/*/managed-bots/${purpose}`, async route => {
      if (route.request().method() !== "POST") return route.continue();
      const body = route.request().postDataJSON();
      if (body.action !== "status") {
        expect(body).toEqual({ action: "cancel", attemptId: candidate.id });
        cancelled = true;
        mutations += 1;
      }
      await route.fulfill({ json: { attempt: cancelled ? null : candidate } });
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await login(page, "owner-d@example.test", locale);
    await openStore(page, "Store D", locale);
    await openTelegramSettings(page, locale);
    const panel = page.locator(`[data-merchant-v2="managed-bot-${purpose}"]`);
    const cancel = panel.locator('[data-merchant-v2="managed-bot-cancel"]');
    await expect(cancel).toHaveText(locale === "ar" ? "إلغاء محاولة الربط والبدء من جديد" : "Cancel linking and start over");
    await cancel.click();
    await expect(cancel).toHaveCount(0);
    await expect(panel.getByRole("button", { name: purpose === "merchant" ? "Create Merchant Assistant" : "إنشاء بوت المتجر", exact: true })).toBeVisible();
    await page.reload();
    await waitForHydration(page);
    await expect(cancel).toHaveCount(0);
    expect(mutations).toBe(1);
    await expectNoHorizontalScroll(page, 360);
  });
}

for (const { purpose, locale } of [
  { purpose: "storefront", locale: "ar" },
  { purpose: "merchant", locale: "en" },
] as const) {
  test(`custom ${purpose} candidate is confirmed explicitly in ${locale} on mobile`, async ({ page }) => {
    const candidate = {
      id: randomUUID(), expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      managerLink: "https://t.me/fixturestore_bot?start=testchallenge",
      telegramUserId: "42", telegramUsername: "owner",
      botUsername: null, candidateUsername: "custom_fixture_bot", canRecover: true,
    };
    let mutations = 0;
    await page.route(`**/api/stores/*/managed-bots/${purpose}`, async route => {
      if (route.request().method() !== "POST") return route.continue();
      const body = route.request().postDataJSON();
      if (body.action === "status") return route.fulfill({ json: { attempt: candidate } });
      expect(body).toEqual({ action: "provision", attemptId: candidate.id, candidateUsername: candidate.candidateUsername });
      mutations += 1;
      await route.fulfill({ json: { ok: true, deepLink: null } });
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await login(page, "owner-d@example.test", locale);
    await openStore(page, "Store D", locale);
    await openTelegramSettings(page, locale);
    const panel = page.locator(`[data-merchant-v2="managed-bot-${purpose}"]`);
    await expect(panel.locator('[data-merchant-v2="managed-creation-candidate"]')).toContainText("@custom_fixture_bot");
    expect(mutations).toBe(0);
    await expectNoHorizontalScroll(page, 360);
    await panel.getByRole("button", { name: locale === "ar" ? "ربط هذا البوت" : "Link this bot", exact: true }).click();
    await expect.poll(() => mutations).toBe(1);
  });
}
