import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  channelConnections,
  memberships,
  notificationBotAttempts,
  notificationBots,
  notificationEvents,
  notificationTargets,
  users,
} from "../../src/db/schema";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { createOrderStore, SETTINGS_FIXTURE_OWNER_EMAIL } from "./fixtures/merchant-order-store";
import {
  measureContrast,
  settleMerchantTheme,
  type ContrastMeasurement,
} from "./fixtures/merchant-v2-visual";

const databaseUrl = process.env.E2E_DATABASE_URL;
const ownerEmail = SETTINGS_FIXTURE_OWNER_EMAIL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for Merchant V2 Telegram tests.");
test.describe.configure({ timeout: 240_000 });

async function signIn(page: Page, email: string, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  const token = (await page.context().cookies()).find((c) => c.name === PREAUTH_COOKIE)?.value;
  expect(token, "missing preauth cookie").toBeTruthy();
  const res = await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token! },
    data: { email, password, locale },
  });
  expect(res.status()).toBe(200);
}

async function waitForHydratedTelegram(page: Page) {
  await expect(page.locator('[data-merchant-v2="telegram-page"]')).toBeVisible();
  await page.waitForFunction(() => {
    const root = document.querySelector(".channel-panel");
    return Boolean(root && Object.keys(root).some((k) => k.startsWith("__reactProps$")));
  });
}

async function verifyComputedTheme(page: Page, theme: "light" | "dark") {
  await settleMerchantTheme(page, theme);
  const expected = theme === "dark" ? "rgb(18, 26, 41)" : "rgb(245, 247, 251)";
  const actual = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(actual, `computed body background for ${theme}`).toBe(expected);
}

async function sampleMandatory(
  page: Page,
  list: ContrastMeasurement[],
  selector: string,
  meta: Omit<ContrastMeasurement, "foreground" | "background" | "ratio" | "pass">,
  property: "color" | "borderColor" = "color",
) {
  const target = page.locator(selector).first();
  await expect(
    target,
    `expected visible "${selector}" for ${meta.label} (${meta.locale} ${meta.theme})`,
  ).toBeVisible();
  const res = await measureContrast(page, selector, meta, property);
  expect(res, `missing contrast result for "${selector}" (${meta.label})`).not.toBeNull();
  if (res) {
    list.push(res);
    expect(
      res.pass,
      `${meta.label} (${property}) ratio=${res.ratio} < ${res.required} (${meta.locale} ${meta.theme}) fg=${res.foreground} bg=${res.background}`,
    ).toBe(true);
  }
}

async function captureFocused(
  page: Page,
  info: TestInfo,
  target: Locator,
  name: string,
  locale: "ar" | "en",
  theme: "light" | "dark",
  width = 390,
  height = 844,
) {
  await page.setViewportSize({ width, height });
  await verifyComputedTheme(page, theme);
  await expect(target, `expected target visible for screenshot ${name}`).toBeVisible();
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
  await page.screenshot({
    path: info.outputPath(`${name}-${locale}-${width}x${height}-${theme}.png`),
    animations: "disabled",
  });
}

async function assertNotHiddenBehindBottomNav(page: Page, target: Locator, label: string) {
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const result = await target.evaluate((el) => {
    const nav = document.querySelector('[data-merchant-v2="nav"]');
    const rect = el.getBoundingClientRect();
    if (!nav) return { ok: true, top: rect.top, bottom: rect.bottom, navTop: window.innerHeight };
    const navRect = nav.getBoundingClientRect();
    const visibleAboveNav = navRect.height === 0 || rect.top < navRect.top;
    return { ok: visibleAboveNav && rect.height >= 40, top: rect.top, bottom: rect.bottom, navTop: navRect.top };
  });
  expect(result.ok, `${label} obscured behind bottom nav: ${JSON.stringify(result)}`).toBe(true);
}

async function assertNoStorageSecrets(page: Page) {
  const dump = await page.evaluate(() => ({
    local: Object.entries(localStorage),
    session: Object.entries(sessionStorage),
  }));
  const joined = JSON.stringify(dump);
  expect(joined).not.toMatch(/botToken|AAAA|conv_|pairing/i);
}

async function seedActiveTelegramFixture(storeId: string, ownerId: string, suffix: string) {
  const { db, close } = createDatabase(databaseUrl!);
  try {
    const now = new Date("2026-12-29T10:00:00.000Z");
    const botUsername = `synstore_${suffix}_bot`;
    const assistantUsername = `synasst_${suffix}_bot`;
    const [conn] = await db
      .insert(channelConnections)
      .values({
        storeId,
        provider: "telegram",
        status: "active",
        providerBotId: `9981${Math.floor(Math.random() * 1_000_000)}`,
        botUsername,
        botTokenCiphertext: "synthetic-cipher-storefront",
        webhookSecretHash: `hash-store-${suffix}-${randomUUID()}`,
        webhookSecretCiphertext: "synthetic-wh-storefront",
        webhookUrl: "https://telegram.example.test/webhooks/storefront",
        linkedByUserId: ownerId,
        linkedTelegramUserId: "7001001",
        linkedTelegramChatId: "7001001",
        linkedTelegramUsername: "syn_owner",
        providerVerifiedAt: now,
        activatedAt: now,
      })
      .returning();

    const [bot] = await db
      .insert(notificationBots)
      .values({
        storeId,
        provider: "telegram",
        status: "active",
        generation: 1,
        providerBotId: `9982${Math.floor(Math.random() * 1_000_000)}`,
        botUsername: assistantUsername,
        botTokenCiphertext: "synthetic-cipher-assistant",
        webhookSecretHash: `hash-asst-${suffix}-${randomUUID()}`,
        webhookSecretCiphertext: "synthetic-wh-assistant",
        webhookUrl: "https://telegram.example.test/webhooks/assistant",
        linkedTelegramUserId: "7001001",
        linkedTelegramChatId: "7001001",
        linkedTelegramUsername: "syn_owner",
        providerVerifiedAt: now,
        activatedAt: now,
        lastTestAt: new Date("2026-12-29T10:05:00.000Z"),
        lastTestStatus: "sent",
        createdByUserId: ownerId,
      })
      .returning();

    await db.insert(notificationBotAttempts).values({
      storeId,
      botId: bot.id,
      secretHash: `attempt-hash-${suffix}-${randomUUID()}`,
      state: "confirmed",
      expiresAt: new Date("2026-12-30T10:00:00.000Z"),
      candidateTelegramUserId: "7001001",
      candidateChatId: "7001001",
      candidateUsername: "syn_owner",
      candidateDisplayName: "Synthetic Owner",
      candidateRecordedAt: now,
      confirmedByUserId: ownerId,
      confirmedAt: now,
    });

    const [target] = await db
      .insert(notificationTargets)
      .values({
        storeId,
        kind: "merchant",
        provider: "telegram",
        botId: bot.id,
        generation: 1,
        active: true,
      })
      .returning();

    const makeEvent = (
      status: "pending" | "processing" | "sent" | "unknown" | "failed" | "superseded" | "abandoned",
      idx: number,
      errorCode?: string,
    ) => ({
      storeId,
      eventType: status === "unknown" ? "payment.transfer_review" : "order.placed",
      eventVersion: 1,
      dedupeKey: `syn-${suffix}-${status}-${idx}-${randomUUID()}`,
      aggregateType: "order",
      aggregateId: randomUUID(),
      targetId: target.id,
      targetGeneration: 1,
      payload: { orderNumber: `NK-${200 + idx}` },
      status,
      attempts: status === "pending" ? 0 : 1,
      lastErrorCode: errorCode ?? null,
      sentAt: status === "sent" ? now : null,
      terminalAt: ["sent", "failed", "superseded", "abandoned"].includes(status) ? now : null,
    });

    const [unknownEv] = await db
      .insert(notificationEvents)
      .values([
        makeEvent("unknown", 1, "telegram_timeout"),
        makeEvent("failed", 2, "http_502"),
        makeEvent("sent", 3),
        makeEvent("pending", 4),
        makeEvent("processing", 5),
      ])
      .returning();

    return {
      connectionId: conn.id,
      botId: bot.id,
      targetId: target.id,
      unknownEventId: unknownEv.id,
      botUsername,
      assistantUsername,
    };
  } finally {
    await close();
  }
}

test("M73–M82 R1: Live Hub sync, In-Sheet recovery (A–G), M77 safety, M82 target gate, Offline locks & expanded AA/responsive matrix", async ({
  page,
  browser,
}, info) => {
  const storeId = await createOrderStore("active", [], ownerEmail);
  const otherStoreId = await createOrderStore("active", [], ownerEmail);
  const { db, close } = createDatabase(databaseUrl!);
  const suffix = randomUUID().slice(0, 6);
  let fixture: Awaited<ReturnType<typeof seedActiveTelegramFixture>>;
  let ownerHash = "";
  try {
    const [owner] = await db.select().from(users).where(eq(users.email, ownerEmail)).limit(1);
    ownerHash = owner!.passwordHash;
    fixture = await seedActiveTelegramFixture(storeId, owner!.id, suffix);
  } finally {
    await close();
  }

  const responsive: Array<{
    locale: string;
    theme: string;
    width: number;
    height: number;
    scrollWidth: number;
    ok: boolean;
  }> = [];
  const contrast: ContrastMeasurement[] = [];
  const touchTargets: Array<{ label: string; width: number; height: number; ok: boolean }> = [];

  await signIn(page, ownerEmail, "ar");

  // 1) Visual, contrast & responsive sweep across AR/EN x Light/Dark
  for (const locale of ["ar", "en"] as const) {
    await page.goto(`/${locale}/app/stores/${storeId}/settings/telegram`);
    await waitForHydratedTelegram(page);

    await expect(page.locator('[data-merchant-v2="m73-telegram-hub"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="m77-verified-buyer-link"]')).toBeVisible();
    await expect(page.locator("#storefront-buyer-link")).toHaveValue(`https://t.me/${fixture.botUsername}`);
    await expect(page.locator(".notification-panel .state-message-warning")).toBeVisible();
    await expect(page.locator(".notification-panel .state-message-success")).toHaveCount(0);
    await assertNoStorageSecrets(page);

    for (const theme of ["light", "dark"] as const) {
      await captureFocused(page, info, page.locator('[data-merchant-v2="m73-telegram-hub"]'), "m73-hub", locale, theme);
      await captureFocused(page, info, page.locator('[data-merchant-v2="m77-store-bot-connected"]'), "m77-store-bot-connected", locale, theme);
      await captureFocused(page, info, page.locator('[data-merchant-v2="m79-assistant-panel"]'), "m80-assistant-attention", locale, theme);

      const m = (label: string, required = 4.5) => ({ label, theme, locale, viewport: "390x844", required });
      await sampleMandatory(page, contrast, '[data-merchant-v2="m73-card-storefront"] p', m("m73 card title text"));
      await sampleMandatory(page, contrast, '[data-merchant-v2="m73-card-assistant"] p', m("m73 assistant card title text"));
      await sampleMandatory(page, contrast, ".channel-panel .connection-state span:last-child", m("m77 connection state text"));
      await sampleMandatory(page, contrast, "#storefront-buyer-link", m("m77 buyer link input border", 3.0), "borderColor");
      await sampleMandatory(page, contrast, '[data-merchant-v2="m77-disconnect-trigger"]', m("m77 disconnect trigger text"));
      await sampleMandatory(page, contrast, ".notification-panel .state-message-warning", m("m80 attention warning notice text"));
      await sampleMandatory(page, contrast, '[data-merchant-v2="m80-test-badge-current"] span', m("m80 test badge text"));
      await sampleMandatory(page, contrast, '[data-merchant-v2="m80-disconnect-trigger"]', m("m80 disconnect trigger text"));

      // Open M82 delivery details
      const deliveryDetails = page.locator('[data-merchant-v2="m82-delivery-details"]');
      await deliveryDetails.locator("summary").click();
      await expect(page.locator('[data-merchant-v2="m82-count-unknown"]')).toBeVisible();
      await captureFocused(page, info, deliveryDetails, "m82-delivery-health", locale, theme);
      await sampleMandatory(page, contrast, '[data-merchant-v2="m82-count-unknown"] dt', m("m82 count label text"));
      await sampleMandatory(page, contrast, '[data-merchant-v2="m82-count-unknown"] dd', m("m82 count value text"));
      await sampleMandatory(page, contrast, '[data-merchant-v2="m82-recover-unknown"]', m("m82 recover button border", 3.0), "borderColor");
      await deliveryDetails.locator("summary").click();
    }

    // Touch targets (44x44 CSS px)
    if (locale === "ar") {
      await page.setViewportSize({ width: 390, height: 844 });
      for (const item of [
        { label: "m77-disconnect-trigger", selector: '[data-merchant-v2="m77-disconnect-trigger"]' },
        { label: "m80-disconnect-trigger", selector: '[data-merchant-v2="m80-disconnect-trigger"]' },
        { label: "m82-summary", selector: '[data-merchant-v2="m82-delivery-details"] summary' },
      ]) {
        const box = await page.locator(item.selector).boundingBox();
        expect(box, `missing bounding box for ${item.label}`).not.toBeNull();
        const ok = Boolean(box && box.width >= 43.5 && box.height >= 43.5);
        touchTargets.push({ label: item.label, width: Math.round(box?.width ?? 0), height: Math.round(box?.height ?? 0), ok });
        expect(ok, `touch target ${item.label} too small: ${box?.width}x${box?.height}`).toBe(true);
      }
    }

    // Responsive matrix + bottom nav clearance at short heights (560 / 640)
    for (const theme of ["light", "dark"] as const) {
      await verifyComputedTheme(page, theme);
      for (const [width, height] of [
        [320, 640],
        [360, 560],
        [390, 844],
        [412, 915],
        [1440, 900],
      ] as const) {
        await page.setViewportSize({ width, height });
        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        const ok = scrollWidth <= width;
        responsive.push({ locale, theme, width, height, scrollWidth, ok });
        expect(ok, `overflow ${locale} ${theme} ${width}x${height}: ${scrollWidth}`).toBe(true);
        if (height <= 640 && locale === "en" && theme === "light") {
          await assertNotHiddenBehindBottomNav(page, page.locator('[data-merchant-v2="m77-disconnect-trigger"]'), `m77-disconnect-${width}x${height}`);
        }
      }
    }
  }

  // Dynamic System Theme switch test
  await page.evaluate(() => localStorage.setItem("nokmel-merchant-appearance", "system"));
  await page.goto(`/en/app/stores/${storeId}/settings/telegram`);
  await waitForHydratedTelegram(page);
  await page.evaluate(() => document.documentElement.removeAttribute("data-merchant-appearance"));
  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(18, 26, 41)");
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(245, 247, 251)");

  // 2) Offline notice & mutation locks (zero auto-POST on reconnect!)
  let offlinePosts = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/api/stores/")) offlinePosts += 1;
  });
  await page.goto(`/en/app/stores/${storeId}/settings/telegram?return=delivery-status`);
  await waitForHydratedTelegram(page);
  await page.context().setOffline(true);
  await expect(page.locator('[data-merchant-v2="telegram-offline-notice"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m77-disconnect-trigger"]')).toBeDisabled();
  await expect(page.locator('[data-merchant-v2="m80-disconnect-trigger"]')).toBeDisabled();
  await expect(page.getByRole("button", { name: "Send test message" })).toBeDisabled();
  await expect(page.locator('[data-merchant-v2="m82-recover-failed"]')).toBeDisabled();
  for (const theme of ["light", "dark"] as const) {
    await captureFocused(page, info, page.locator('[data-merchant-v2="telegram-offline-notice"]'), "offline-notice", "en", theme);
    await sampleMandatory(page, contrast, '[data-merchant-v2="telegram-offline-notice"]', {
      label: "offline notice text",
      theme,
      locale: "en",
      viewport: "390x844",
      required: 4.5,
    });
  }
  await page.context().setOffline(false);
  await expect(page.locator('[data-merchant-v2="telegram-offline-notice"]')).toBeHidden();
  expect(offlinePosts, "zero auto-POST on reconnect").toBe(0);

  // 3) P1 M82 In-Sheet Recovery (Scenarios A, B, D, E, G) + Live Hub Sync
  const recoverRequests: string[] = [];
  let realOverview: Record<string, unknown> | null = null;
  const realRes = await page.request.get(`/api/stores/${storeId}/notifications`);
  expect(realRes.status()).toBe(200);
  realOverview = ((await realRes.json()) as { overview: Record<string, unknown> }).overview;

  await page.route("**/notifications/events/*/recover", async (route) => {
    const body = route.request().postDataJSON() as { operationKey: string };
    recoverRequests.push(body.operationKey);
    if (recoverRequests.length === 1) {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal" } }) });
    } else {
      await route.continue();
    }
  });

  // Open sheet & fail -> stays open with uncertain + in-sheet Check status button; Hub updates to stale!
  await page.locator('[data-merchant-v2="m82-recover-unknown"]').click();
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-sheet"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m82-recover-unknown-confirm"]').click();
  await expect(page.locator('[data-merchant-v2="m82-recover-outcome-uncertain"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-confirm"]')).toBeDisabled();
  await expect(page.locator('[data-merchant-v2="m82-recover-check-status"]')).toBeVisible();
  // Hub switched live to Verification unavailable (zero historical text!)
  await expect(page.locator('[data-merchant-v2="m73-card-assistant"]')).toContainText("Verification unavailable");
  await expect(page.locator('[data-merchant-v2="m73-card-assistant"]')).not.toContainText(`@${fixture.assistantUsername}`);

  // Touch target check on in-sheet Check status button + screenshot + contrast
  const checkBtnBox = await page.locator('[data-merchant-v2="m82-recover-check-status"]').boundingBox();
  expect(checkBtnBox && checkBtnBox.height >= 43.5).toBe(true);
  touchTargets.push({
    label: "m82-recover-check-status",
    width: Math.round(checkBtnBox?.width ?? 0),
    height: Math.round(checkBtnBox?.height ?? 0),
    ok: Boolean(checkBtnBox && checkBtnBox.height >= 43.5),
  });
  await captureFocused(page, info, page.locator('[data-merchant-v2="m82-recover-unknown-sheet"]'), "m82-recover-uncertain-sheet", "en", "light");
  await sampleMandatory(page, contrast, '[data-merchant-v2="m82-recover-outcome-uncertain"]', {
    label: "m82 recover uncertain outcome text",
    theme: "light",
    locale: "en",
    viewport: "390x844",
    required: 4.5,
  });

  // Scenario A: failed read inside Sheet keeps confirm disabled (ZERO POST!)
  await page.route(`**/api/stores/${storeId}/notifications`, (route) =>
    route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "unavailable" } }) }),
  );
  await page.locator('[data-merchant-v2="m82-recover-check-status"]').click();
  await expect(page.locator('[data-merchant-v2="m82-recover-outcome-uncertain"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-confirm"]')).toBeDisabled();
  expect(recoverRequests).toHaveLength(1);
  await page.unroute(`**/api/stores/${storeId}/notifications`);

  // Scenario D (mocked concurrent change): target becomes inactive inside Sheet -> changed outcome, confirm hidden, main list drops Recover button!
  await page.route(`**/api/stores/${storeId}/notifications`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        overview: {
          ...realOverview,
          target: { id: fixture.targetId, active: false, generation: 1 },
        },
      }),
    }),
  );
  await page.locator('[data-merchant-v2="m82-recover-check-status"]').click();
  await expect(page.locator('[data-merchant-v2="m82-recover-outcome-changed"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-confirm"]')).toHaveCount(0);
  await sampleMandatory(page, contrast, '[data-merchant-v2="m82-recover-outcome-changed"]', {
    label: "m82 recover changed outcome text",
    theme: "light",
    locale: "en",
    viewport: "390x844",
    required: 4.5,
  });
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m82-recover-failed"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m82-target-inactive-note"]').first()).toBeVisible();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m82-target-inactive-note"]').first(), "m82-target-inactive", "en", "light");
  await page.unroute(`**/api/stores/${storeId}/notifications`);

  // Clean reload (DB event is still unknown, target still active), then verify Scenario A(ok) + E(Escape) + G(real Postgres replay with same operationKey!)
  await page.goto(`/en/app/stores/${storeId}/settings/telegram?return=delivery-status`);
  await waitForHydratedTelegram(page);
  recoverRequests.length = 0;
  await page.locator('[data-merchant-v2="m82-recover-unknown"]').click();
  await page.locator('[data-merchant-v2="m82-recover-unknown-confirm"]').click();
  await expect(page.locator('[data-merchant-v2="m82-recover-outcome-uncertain"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m82-recover-check-status"]').click();
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-confirm"]')).toBeEnabled();
  await expect(page.locator('[data-merchant-v2="m82-recover-outcome-uncertain"]')).toContainText("same operation key");
  expect(recoverRequests).toHaveLength(1);
  // Scenario E + G: Escape keeps operationKey preserved; reopen + confirm replays EXACT same key against real Postgres!
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-sheet"]')).toBeHidden();
  await page.locator('[data-merchant-v2="m82-recover-unknown"]').click();
  await page.locator('[data-merchant-v2="m82-recover-unknown-confirm"]').click();
  await expect.poll(() => recoverRequests.length).toBe(2);
  expect(recoverRequests[1]).toBe(recoverRequests[0]);
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-sheet"]')).toBeHidden();
  await page.unroute("**/notifications/events/*/recover");

  // Scenario B (mocked): M80 Assistant disconnect uncertain -> in-sheet Check status returns revoked -> completed, ZERO extra POST!
  let assistantDisconnectPosts = 0;
  await page.route("**/notifications/bot/disconnect", (route) => {
    assistantDisconnectPosts += 1;
    return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal" } }) });
  });
  await page.locator('[data-merchant-v2="m80-disconnect-trigger"]').click();
  await page.locator('[data-merchant-v2="m80-disconnect-confirm"]').click();
  await expect(page.locator('[data-merchant-v2="m80-disconnect-outcome-uncertain"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m80-disconnect-confirm"]')).toBeDisabled();
  await expect(page.locator('[data-merchant-v2="m80-disconnect-check-status"]')).toBeVisible();
  await page.route(`**/api/stores/${storeId}/notifications`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        overview: {
          ...realOverview,
          bot: null,
          target: null,
          readiness: {
            ...(realOverview.readiness as Record<string, unknown>),
            state: "revoked",
          },
        },
      }),
    }),
  );
  await page.locator('[data-merchant-v2="m80-disconnect-check-status"]').click();
  await expect(page.locator('[data-merchant-v2="m80-disconnect-outcome-completed"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m80-disconnect-confirm"]')).toHaveCount(0);
  expect(assistantDisconnectPosts, "Check status must NEVER POST assistant disconnect").toBe(1);
  await page.keyboard.press("Escape");
  await page.unroute("**/notifications/bot/disconnect");
  await page.unroute(`**/api/stores/${storeId}/notifications`);

  // 4) P1 M77 Store Bot Disconnect Safety (real unconfigured error -> changed -> fresh retry -> completed) + Live Hub Sync
  await page.goto(`/en/app/stores/${storeId}/settings/telegram`);
  await waitForHydratedTelegram(page);
  let disconnectPosts = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/channel/telegram/disconnect")) disconnectPosts += 1;
  });

  await page.locator('[data-merchant-v2="m77-disconnect-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m77-disconnect-sheet"]')).toBeVisible();
  // Real server call in catalog env (CHANNEL_SECRET_KEY absent) fails -> sheet stays open, confirm disabled, Check status shown!
  // Synchronize with the actual POST response: the full parallel CI suite can
  // leave the confirmation pending for longer than the default UI assertion timeout.
  const [disconnectResponse] = await Promise.all([
    page.waitForResponse((response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === `/api/stores/${storeId}/channel/telegram/disconnect`,
      { timeout: 30_000 },
    ),
    page.locator('[data-merchant-v2="m77-disconnect-confirm"]').click(),
  ]);
  expect(disconnectResponse.ok(), "Unconfigured real disconnect must fail").toBe(false);
  await expect(page.locator('[data-merchant-v2="m77-disconnect-outcome-uncertain"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m77-disconnect-confirm"]')).toBeDisabled();
  await expect(page.locator('[data-merchant-v2="m77-disconnect-check-status"]')).toBeVisible();
  expect(disconnectPosts).toBe(1);
  // Hub switched Store Bot card to Verification unavailable WITHOUT touching Assistant card!
  await expect(page.locator('[data-merchant-v2="m73-card-storefront"]')).toContainText("Verification unavailable");
  await expect(page.locator('[data-merchant-v2="m73-card-assistant"]')).toContainText(`@${fixture.assistantUsername}`);
  await captureFocused(page, info, page.locator('[data-merchant-v2="m77-disconnect-sheet"]'), "m77-disconnect-uncertain-sheet", "en", "dark");
  await sampleMandatory(page, contrast, '[data-merchant-v2="m77-disconnect-outcome-uncertain"]', {
    label: "m77 disconnect uncertain outcome text",
    theme: "dark",
    locale: "en",
    viewport: "390x844",
    required: 4.5,
  });

  // Mocked GET /channel returns suspended (already disconnected!) -> completed inside Sheet, Hub updates live, ZERO extra POST!
  await page.route(`**/api/stores/${storeId}/channel`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: {
          connection: {
            id: fixture.connectionId,
            status: "suspended",
            botUsername: null,
            providerBotId: null,
            activatedAt: null,
            linkedTelegramUsername: null,
            buyerLink: null,
          },
          attempt: null,
        },
      }),
    }),
  );
  await page.locator('[data-merchant-v2="m77-disconnect-check-status"]').click();
  await expect(page.locator('[data-merchant-v2="m77-disconnect-outcome-completed"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m77-disconnect-confirm"]')).toHaveCount(0);
  expect(disconnectPosts, "Check status must NEVER POST disconnect").toBe(1);
  // Live Hub sync WITHOUT page.reload()!
  await expect(page.locator('[data-merchant-v2="m73-card-storefront"]')).toContainText("Connection suspended");
  await expect(page.locator("#channel-title ~ .connection-state")).toHaveAttribute("data-state", "suspended");
  await page.unroute(`**/api/stores/${storeId}/channel`);

  // 5) M78 direct route must 404 when TG-01 flag is off
  const directRes = await page.goto(`/en/app/stores/${storeId}/settings/telegram/direct?purpose=storefront`);
  expect(directRes?.status()).toBe(404);

  // 6) Viewer read-only & cross-store tenant isolation check
  const viewerEmail = `tg-viewer-${suffix}@example.test`;
  const intruderEmail = `tg-intruder-${suffix}@example.test`;
  const { db: db2, close: close2 } = createDatabase(databaseUrl!);
  try {
    const [viewerUser] = await db2.insert(users).values({ email: viewerEmail, passwordHash: ownerHash }).returning();
    await db2.insert(memberships).values({ storeId, userId: viewerUser.id, role: "viewer", status: "active" });
    const [intruderUser] = await db2.insert(users).values({ email: intruderEmail, passwordHash: ownerHash }).returning();
    await db2.insert(memberships).values({ storeId: otherStoreId, userId: intruderUser.id, role: "owner", status: "active" });
  } finally {
    await close2();
  }

  const viewerCtx = await browser.newContext();
  const viewerPage = await viewerCtx.newPage();
  await signIn(viewerPage, viewerEmail, "en");
  await viewerPage.goto(`/en/app/stores/${storeId}/settings/telegram`);
  await waitForHydratedTelegram(viewerPage);
  await expect(viewerPage.getByText("Your access to this store is read only.").first()).toBeVisible();
  await expect(viewerPage.locator('[data-merchant-v2="m77-disconnect-trigger"]')).toHaveCount(0);
  await expect(viewerPage.locator('[data-merchant-v2="m80-disconnect-trigger"]')).toHaveCount(0);
  await expect(viewerPage.locator('[data-merchant-v2="m82-recover-unknown"]')).toHaveCount(0);
  await viewerCtx.close();

  const intruderCtx = await browser.newContext();
  const intruderPage = await intruderCtx.newPage();
  await signIn(intruderPage, intruderEmail, "en");
  expect((await intruderPage.goto(`/en/app/stores/${storeId}/settings/telegram`))?.status()).toBe(404);
  expect([403, 404]).toContain((await intruderPage.request.get(`/api/stores/${storeId}/channel`)).status());
  expect([403, 404]).toContain((await intruderPage.request.get(`/api/stores/${storeId}/notifications`)).status());
  await intruderCtx.close();

  writeFileSync(info.outputPath("merchant-v2-telegram-r1-responsive.json"), JSON.stringify(responsive, null, 2));
  writeFileSync(info.outputPath("merchant-v2-telegram-r1-contrast.json"), JSON.stringify(contrast, null, 2));
  writeFileSync(info.outputPath("merchant-v2-telegram-r1-touch-targets.json"), JSON.stringify(touchTargets, null, 2));
  expect(responsive).toHaveLength(20);
  expect(responsive.every((r) => r.ok)).toBe(true);
  expect(contrast.every((c) => c.pass)).toBe(true);
  expect(touchTargets.every((t) => t.ok)).toBe(true);
});
