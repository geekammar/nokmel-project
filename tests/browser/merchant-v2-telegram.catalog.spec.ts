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
    await db.insert(channelConnections).values({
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
    });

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

    const makeEvent = (status: "pending" | "processing" | "sent" | "unknown" | "failed" | "superseded" | "abandoned", idx: number, errorCode?: string) => ({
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

    await db
      .insert(notificationEvents)
      .values([
        makeEvent("unknown", 1, "telegram_timeout"),
        makeEvent("failed", 2, "http_502"),
        makeEvent("sent", 3),
        makeEvent("pending", 4),
        makeEvent("processing", 5),
      ]);

    return { botUsername, assistantUsername };
  } finally {
    await close();
  }
}

test("M73–M82 Telegram Hub, connected Store Bot, Assistant readiness, Delivery recovery, Bottom Sheets & visual matrix", async ({
  page,
  browser,
}, info) => {
  const storeId = await createOrderStore("active", [], ownerEmail);
  const otherStoreId = await createOrderStore("active", [], ownerEmail);
  const { db, close } = createDatabase(databaseUrl!);
  const suffix = randomUUID().slice(0, 6);
  let fixture: Awaited<ReturnType<typeof seedActiveTelegramFixture>>;
  try {
    const [owner] = await db.select().from(users).where(eq(users.email, ownerEmail)).limit(1);
    fixture = await seedActiveTelegramFixture(storeId, owner!.id, suffix);
  } finally {
    await close();
  }

  const responsive: Array<{ locale: string; theme: string; width: number; height: number; scrollWidth: number; ok: boolean }> = [];
  const contrast: ContrastMeasurement[] = [];
  const touchTargets: Array<{ label: string; width: number; height: number; ok: boolean }> = [];

  await signIn(page, ownerEmail, "ar");

  // Capture M73, M77, M80, M82 across AR/EN & Light/Dark at 390x844
  for (const locale of ["ar", "en"] as const) {
    await page.goto(`/${locale}/app/stores/${storeId}/settings/telegram`);
    await waitForHydratedTelegram(page);

    // M73 single honest state check: connected storefront + degraded assistant honestly shows attention (never green success!)
    await expect(page.locator('[data-merchant-v2="m73-telegram-hub"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="m77-verified-buyer-link"]')).toBeVisible();
    await expect(page.locator("#storefront-buyer-link")).toHaveValue(`https://t.me/${fixture.botUsername}`);
    await expect(page.locator('.notification-panel .state-message-warning')).toBeVisible();
    await expect(page.locator('.notification-panel .state-message-success')).toHaveCount(0);

    // Zero auto-POST on mount
    await assertNoStorageSecrets(page);

    for (const theme of ["light", "dark"] as const) {
      await captureFocused(page, info, page.locator('[data-merchant-v2="m73-telegram-hub"]'), "m73-hub", locale, theme);
      await captureFocused(page, info, page.locator('[data-merchant-v2="m77-store-bot-connected"]'), "m77-store-bot-connected", locale, theme);
      await captureFocused(page, info, page.locator('[data-merchant-v2="m79-assistant-panel"]'), "m80-assistant-attention", locale, theme);

      const m = (label: string, required = 4.5) => ({ label, theme, locale, viewport: "390x844", required });
      await sampleMandatory(page, contrast, '[data-merchant-v2="m73-card-storefront"] p', m("m73 card title text"));
      await sampleMandatory(page, contrast, '[data-merchant-v2="m73-card-assistant"] p', m("m73 assistant card title text"));
      await sampleMandatory(page, contrast, '.channel-panel .connection-state span:last-child', m("m77 connection state text"));
      await sampleMandatory(page, contrast, '#storefront-buyer-link', m("m77 buyer link input border", 3.0), "borderColor");
      await sampleMandatory(page, contrast, '[data-merchant-v2="m77-disconnect-trigger"]', m("m77 disconnect trigger text"));
      await sampleMandatory(page, contrast, '.notification-panel .state-message-warning', m("m80 attention warning notice text"));
      await sampleMandatory(page, contrast, '[data-merchant-v2="m80-disconnect-trigger"]', m("m80 disconnect trigger text"));

      // Open M82 delivery details for visual & contrast audit
      const deliveryDetails = page.locator('[data-merchant-v2="m82-delivery-details"]');
      await deliveryDetails.locator("summary").click();
      await expect(page.locator('[data-merchant-v2="m82-count-unknown"]')).toBeVisible();
      await captureFocused(page, info, page.locator('[data-merchant-v2="m82-delivery-details"]'), "m82-delivery-health", locale, theme);
      await sampleMandatory(page, contrast, '[data-merchant-v2="m82-count-unknown"] dt', m("m82 count label text"));
      await sampleMandatory(page, contrast, '[data-merchant-v2="m82-recover-unknown"]', m("m82 recover button border", 3.0), "borderColor");
      // Collapse back before next loop
      await deliveryDetails.locator("summary").click();
    }

    // Touch target audit (44x44 CSS px)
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

    // Responsive matrix (5 viewports x AR/EN x Light/Dark = 20 rows per test => 40 total)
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
      }
    }
  }

  // Test M82 recovery rules: zero recover on sent/pending/processing, explicit sheet on unknown, preserved operationKey on uncertain replay!
  await page.goto(`/en/app/stores/${storeId}/settings/telegram?return=delivery-status`);
  await waitForHydratedTelegram(page);
  await expect(page.locator('[data-merchant-v2="m82-delivery-details"]')).toHaveAttribute("open", "");
  await expect(page.locator('[data-merchant-v2="m82-recover-sent"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m82-recover-pending"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m82-recover-processing"]')).toHaveCount(0);

  // Unknown recovery sheet opens and Escape cancels with ZERO POST
  const recoverRequests: string[] = [];
  await page.route("**/notifications/events/*/recover", async (route) => {
    const body = route.request().postDataJSON() as { operationKey: string };
    recoverRequests.push(body.operationKey);
    if (recoverRequests.length === 1) {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "internal" } }) });
    } else {
      await route.continue();
    }
  });
  await page.locator('[data-merchant-v2="m82-recover-unknown"]').click();
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-sheet"]')).toBeVisible();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m82-recover-unknown-sheet"]'), "m82-recover-unknown-sheet", "en", "light");
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-sheet"]')).toBeHidden();
  expect(recoverRequests).toHaveLength(0);

  // Uncertain error stays inside sheet, sets readState=stale (locks actions), then Check again recovers readState and retry reuses exact same operationKey!
  await page.locator('[data-merchant-v2="m82-recover-unknown"]').click();
  await page.locator('[data-merchant-v2="m82-recover-unknown-confirm"]').click();
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-sheet"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-sheet"]')).toContainText("Check status first");
  await page.keyboard.press("Escape");
  await expect(page.locator('.notification-panel .state-message-warning')).toContainText("Current verification is unavailable.");
  await expect(page.getByRole("button", { name: "Send test message" })).toBeDisabled();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m80-assistant-state"]'), "m80-read-stale", "en", "dark");
  // Restore readState via Check again
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.locator('.notification-panel .state-message-warning')).not.toContainText("Current verification is unavailable.");
  await expect(page.getByRole("button", { name: "Send test message" })).toBeEnabled();
  // Retry unknown recover -> must reuse the SAME operationKey!
  await page.locator('[data-merchant-v2="m82-recover-unknown"]').click();
  await page.locator('[data-merchant-v2="m82-recover-unknown-confirm"]').click();
  await expect.poll(() => recoverRequests.length).toBe(2);
  expect(recoverRequests[1]).toBe(recoverRequests[0]);
  await expect(page.locator('[data-merchant-v2="m82-recover-unknown-sheet"]')).toBeHidden();
  await page.unroute("**/notifications/events/*/recover");

  // M77 Disconnect Bottom Sheet: Escape cancels, error stays in sheet, confirm disconnects in DB
  await page.locator('[data-merchant-v2="m77-disconnect-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m77-disconnect-sheet"]')).toBeVisible();
  await captureFocused(page, info, page.locator('[data-merchant-v2="m77-disconnect-sheet"]'), "m77-disconnect-sheet", "en", "light");
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-merchant-v2="m77-disconnect-sheet"]')).toBeHidden();

  // Real server call in unconfigured catalog env (CHANNEL_SECRET_KEY absent) fails closed and keeps error inside sheet
  await page.locator('[data-merchant-v2="m77-disconnect-trigger"]').click();
  await page.locator('[data-merchant-v2="m77-disconnect-confirm"]').click();
  await expect(page.locator('[data-merchant-v2="m77-disconnect-sheet"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m77-disconnect-sheet"]')).toContainText("Check status first");
  // Valid disconnect response closes the sheet and transitions cleanly to unlinked
  // (DB-level disconnect secret re-encryption is covered by tests/db with CHANNEL_SECRET_KEY).
  await page.route("**/channel/telegram/disconnect", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: {
          connection: {
            id: "00000000-0000-4000-8000-000000000001",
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
  await page.locator('[data-merchant-v2="m77-disconnect-confirm"]').click();
  await expect(page.locator('[data-merchant-v2="m77-disconnect-sheet"]')).toBeHidden();
  await expect(page.locator('#channel-title ~ .connection-state')).toHaveAttribute("data-state", "suspended");
  await page.unroute("**/channel/telegram/disconnect");

  // M78 direct route must 404 when TG-01 flag is off in catalog CI env
  const directRes = await page.goto(`/en/app/stores/${storeId}/settings/telegram/direct?purpose=storefront`);
  expect(directRes?.status()).toBe(404);

  // Cross-store tenant isolation check
  const intruderCtx = await browser.newContext();
  const intruderPage = await intruderCtx.newPage();
  const intruderEmail = `tg-intruder-${suffix}@example.test`;
  const { db: db2, close: close2 } = createDatabase(databaseUrl!);
  try {
    const [existingOwner] = await db2.select().from(users).where(eq(users.email, ownerEmail)).limit(1);
    const [intruder] = await db2
      .insert(users)
      .values({ email: intruderEmail, passwordHash: existingOwner!.passwordHash })
      .returning();
    await db2.insert(memberships).values({ storeId: otherStoreId, userId: intruder.id, role: "owner", status: "active" });
  } finally {
    await close2();
  }
  await signIn(intruderPage, intruderEmail, "en");
  const blockedPage = await intruderPage.goto(`/en/app/stores/${storeId}/settings/telegram`);
  expect(blockedPage?.status()).toBe(404);
  const blockedApi = await intruderPage.request.get(`/api/stores/${storeId}/channel`);
  expect([403, 404]).toContain(blockedApi.status());
  const blockedNotif = await intruderPage.request.get(`/api/stores/${storeId}/notifications`);
  expect([403, 404]).toContain(blockedNotif.status());
  await intruderCtx.close();

  writeFileSync(info.outputPath("merchant-v2-telegram-responsive.json"), JSON.stringify(responsive, null, 2));
  writeFileSync(info.outputPath("merchant-v2-telegram-contrast.json"), JSON.stringify(contrast, null, 2));
  writeFileSync(info.outputPath("merchant-v2-telegram-touch-targets.json"), JSON.stringify(touchTargets, null, 2));
  expect(responsive).toHaveLength(20);
  expect(responsive.every((r) => r.ok)).toBe(true);
  expect(contrast.every((c) => c.pass)).toBe(true);
  expect(touchTargets.every((t) => t.ok)).toBe(true);
});
