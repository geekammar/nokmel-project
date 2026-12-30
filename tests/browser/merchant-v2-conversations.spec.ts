import { writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { sql } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import { appendReply } from "../../src/modules/conversations";
import { merchantLanding, openMerchantStore } from "./fixtures/merchant-landing";
import {
  measureContrast,
  settleMerchantTheme,
  type ContrastMeasurement,
} from "./fixtures/merchant-v2-visual";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(
  !process.env.CONVERSATIONS_E2E_DATABASE_URL,
  "CONVERSATIONS_E2E_DATABASE_URL is required for conversations browser tests.",
);

test.describe.configure({ timeout: 240_000 });
const expectSettled = expect.configure({ timeout: 25_000 });

async function login(page: Page, email: string, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  await page.getByLabel(locale === "ar" ? "البريد الإلكتروني" : "Email").fill(email);
  await page.getByLabel(locale === "ar" ? "كلمة المرور" : "Password").fill(password);
  const submit = page.getByRole("button", { name: locale === "ar" ? "تسجيل الدخول" : "Sign in" });
  await expect(submit).toBeEnabled();
  await submit.click();
  await expectSettled(page).toHaveURL(merchantLanding(locale));
}

async function waitForHydratedThread(page: Page) {
  await expect(page.locator('[data-merchant-v2="conversation-thread"]')).toBeVisible();
  await page.waitForFunction(() => {
    const root = document.querySelector(".conversation-thread");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function waitForHydratedInbox(page: Page) {
  await expect(page.locator('[data-merchant-v2="m37-conversations-inbox"]')).toBeVisible();
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-merchant-v2="m37-conversations-inbox"]');
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function expectNoOverflow(page: Page, width: number) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(width);
}

async function expectTouchTargets(page: Page, selector: string) {
  const boxes = await page.locator(selector).evaluateAll((elements) =>
    elements
      .filter((el) => {
        const style = getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden" && el.getBoundingClientRect().width > 0;
      })
      .map((el) => {
        const rect = el.getBoundingClientRect();
        return { text: el.textContent?.trim().slice(0, 32) ?? "", w: rect.width, h: rect.height };
      }),
  );
  for (const box of boxes) {
    expect(box.w, `width of "${box.text}"`).toBeGreaterThanOrEqual(43.5);
    expect(box.h, `height of "${box.text}"`).toBeGreaterThanOrEqual(43.5);
  }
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
  const res = await measureContrast(page, selector, meta, property);
  expect(res, `missing selector "${selector}" for ${meta.label} (${meta.locale} ${meta.theme})`).not.toBeNull();
  if (res) {
    list.push(res);
    expect(res.pass, `${meta.label} ratio=${res.ratio} < ${res.required} (${meta.locale} ${meta.theme})`).toBe(true);
  }
}

async function capture(
  page: Page,
  info: TestInfo,
  name: string,
  locale: "ar" | "en",
  theme: "light" | "dark",
  width: number,
  height: number,
  fullPage = false,
) {
  await page.setViewportSize({ width, height });
  await verifyComputedTheme(page, theme);
  await expectNoOverflow(page, width);
  await page.screenshot({
    path: info.outputPath(`${name}-${locale}-${width}x${height}-${theme}.png`),
    animations: "disabled",
    fullPage,
  });
}

async function expectComposerReachableInFirstViewport(
  page: Page,
  label: string,
) {
  const check = await page.evaluate(() => {
    const composer = document.querySelector('[data-merchant-v2="conversation-composer"]');
    const nav = document.querySelector('[data-merchant-v2="nav"]');
    const history = document.querySelector(".conversation-history");
    if (!composer || !history) return null;
    const cRect = composer.getBoundingClientRect();
    const hRect = history.getBoundingClientRect();
    const navTop = nav && getComputedStyle(nav).position === "fixed"
      ? nav.getBoundingClientRect().top
      : window.innerHeight;
    return {
      composerTop: Math.round(cRect.top),
      composerBottom: Math.round(cRect.bottom),
      historyTop: Math.round(hRect.top),
      historyBottom: Math.round(hRect.bottom),
      navTop: Math.round(navTop),
      innerHeight: window.innerHeight,
    };
  });
  expect(check, `layout metrics missing for ${label}`).not.toBeNull();
  if (!check) return;
  expect(check.historyBottom, `${label} history visible`).toBeGreaterThan(check.historyTop + 80);
  expect(check.composerTop, `${label} composer below history`).toBeGreaterThanOrEqual(check.historyTop + 80);
  expect(check.composerBottom, `${label} composer above bottom nav`).toBeLessThanOrEqual(check.navTop + 4);
}

test("captures full M37–M43 matrix, EN Messages bottom nav check, M38 first-viewport composer check, expanded contrast JSON, and system theme", async ({ page }, info) => {
  const contrastMandatory: ContrastMeasurement[] = [];
  const responsiveMatrix: Array<{
    screen: string;
    locale: string;
    theme: string;
    viewport: string;
    scrollWidth: number;
    ok: boolean;
  }> = [];

  const { db, close } = createDatabase(process.env.CONVERSATIONS_E2E_DATABASE_URL!);
  let storeId = "";
  let readOnlyStoreId = "";
  let disabledStoreId = "";
  let productConvId = "";
  let orderConvId = "";
  let cartConvId = "";
  let generalConvId = "";
  let closedConvId = "";

  try {
    const [inboxStore] = await db.execute<{ id: string }>(
      sql`select id from stores where name = 'Inbox Store' limit 1`,
    );
    const [suspendedStore] = await db.execute<{ id: string }>(
      sql`select id from stores where name = 'Read-only Store' limit 1`,
    );
    storeId = inboxStore.id;
    readOnlyStoreId = suspendedStore.id;

    const convs = await db.execute<{ id: string; context_kind: string; status: string }>(
      sql`select id, context_kind, status from conversations where store_id = ${storeId} order by last_activity_at desc`,
    );
    productConvId = convs.find((c) => c.context_kind === "product" && c.status !== "closed")!.id;
    orderConvId = convs.find((c) => c.context_kind === "order" && c.status !== "closed")!.id;
    cartConvId = convs.find((c) => c.context_kind === "cart" && c.status !== "closed")!.id;
    generalConvId = convs.find((c) => c.context_kind === "store" && c.status !== "closed")!.id;
    closedConvId = convs.find((c) => c.status === "closed")!.id;

    // If an earlier test in the serial run already retried the seeded blocked delivery,
    // restore its disposable row to failed/blocked so M40 failed-delivery checks always run.
    await db.execute(sql`
      update conversation_deliveries d
      set status = 'failed', failure = 'blocked', external_message_id = null, claim_token = null, lease_until = null, started_at = null
      from conversation_messages m
      where d.message_id = m.id
        and m.conversation_id = ${generalConvId}
        and m.sender_role = 'merchant'
        and d.status = 'sent'
    `);

    // Disposable outside-pilot store for M42 feature disabled
    const [disabledRow] = await db.execute<{ id: string }>(sql`
      with fixture as (
        insert into stores (name, status, created_by)
        select 'M42 Disabled Visual Fixture', 'active', id from users where email = 'inbox-a@example.test'
        returning id, created_by
      )
      insert into memberships (store_id, user_id, role)
      select id, created_by, 'owner' from fixture returning store_id as id
    `);
    disabledStoreId = disabledRow.id;

    const viewports = [
      { width: 320, height: 640 },
      { width: 360, height: 560 },
      { width: 390, height: 844 },
      { width: 412, height: 915 },
      { width: 1440, height: 900 },
    ] as const;

    for (const locale of ["ar", "en"] as const) {
      await page.context().clearCookies();
      await login(page, "inbox-a@example.test", locale);
      await openMerchantStore(page, "Inbox Store");
      const inboxPath = `/${locale}/app/stores/${storeId}/conversations`;

      // M37: Conversations Inbox
      await page.goto(inboxPath);
      await waitForHydratedInbox(page);
      await expect(page.getByRole("heading", { level: 1, name: locale === "ar" ? "المحادثات" : "Conversations" })).toBeVisible();
      await expect(page.locator('[data-merchant-v2="m37-inbox-row"]').first()).toBeVisible();
      await expectTouchTargets(page, '[data-merchant-v2="m37-filter-bar"] a, [data-merchant-v2="m37-refresh-inbox"]');

      // P3: Bottom Nav label ("Messages" in EN, "المحادثات" in AR), single line, zero clip across 320/360/390/412
      const navConvLink = page.locator('[data-merchant-v2-nav="conversations"]');
      await expect(navConvLink).toHaveText(locale === "ar" ? "المحادثات" : "Messages");
      for (const vp of viewports.slice(0, 4)) {
        await page.setViewportSize(vp);
        for (const theme of ["light", "dark"] as const) {
          await verifyComputedTheme(page, theme);
          const labelStats = await navConvLink.locator("span").last().evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
            const navBox = el.closest("a")!.getBoundingClientRect();
            const elBox = el.getBoundingClientRect();
            return { lines: rects.length, clipped: elBox.right > navBox.right + 1 || elBox.left < navBox.left - 1 };
          });
          expect(labelStats.lines, `nav label wrap ${locale} ${theme} ${vp.width}`).toBe(1);
          expect(labelStats.clipped, `nav label clip ${locale} ${theme} ${vp.width}`).toBe(false);
        }
      }

      // Check multiple rows visible on 390x844
      await page.setViewportSize({ width: 390, height: 844 });
      const visibleRows = await page.locator('[data-merchant-v2="m37-inbox-row"]').evaluateAll((rows) => {
        const nav = document.querySelector('[data-merchant-v2="nav"]');
        const limit = nav ? nav.getBoundingClientRect().top : window.innerHeight;
        return rows.filter((r) => {
          const rect = r.getBoundingClientRect();
          return rect.top < limit && rect.bottom > 0;
        }).length;
      });
      expect(visibleRows, `visible inbox rows at 390x844 (${locale})`).toBeGreaterThanOrEqual(2);

      for (const vp of viewports) {
        for (const theme of ["light", "dark"] as const) {
          await page.setViewportSize(vp);
          await verifyComputedTheme(page, theme);
          const sw = await page.evaluate(() => document.documentElement.scrollWidth);
          expect(sw, `m37 ${locale} ${theme} ${vp.width}x${vp.height}`).toBeLessThanOrEqual(vp.width);
          responsiveMatrix.push({ screen: "m37-inbox", locale, theme, viewport: `${vp.width}x${vp.height}`, scrollWidth: sw, ok: sw <= vp.width });
        }
      }
      await capture(page, info, "m37-inbox", locale, "light", 390, 844);
      await capture(page, info, "m37-inbox", locale, "dark", 390, 844);
      await capture(page, info, "m37-inbox", locale, "light", 360, 560);
      await capture(page, info, "m37-inbox", locale, "dark", 360, 560);
      await capture(page, info, "m37-inbox", locale, "dark", 1440, 900);

      // M37 + Bottom Nav + Readiness warning mandatory contrast
      await page.setViewportSize({ width: 390, height: 844 });
      for (const theme of ["light", "dark"] as const) {
        await verifyComputedTheme(page, theme);
        await sampleMandatory(page, contrastMandatory, "h1", { label: "m37 heading", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m37-filter-all"]', { label: "m37 active filter", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m37-filter-waiting"]', { label: "m37 inactive filter", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m37-refresh-inbox"]', { label: "m37 refresh btn", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m37-inbox-row"]', { label: "m37 row text", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m43-route-readiness"] .form-notice', { label: "m43 readiness warning", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2-nav="conversations"]', { label: "nav active label", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2-nav="home"]', { label: "nav inactive label", theme, locale, viewport: "390x844", required: 4.5 });
      }

      // M43: Expand Route Readiness details (verify actual contents visible + screenshot!)
      await page.locator('[data-merchant-v2="m43-readiness-details"] summary').click();
      await expect(page.locator('[data-merchant-v2="m43-readiness-details"] .readiness-grid')).toBeVisible();
      await expect(page.locator('[data-merchant-v2="m43-open-pairing"]')).toHaveAttribute(
        "href",
        `/${locale}/app/stores/${storeId}/settings/telegram#conversation-pairing`,
      );
      await expect(page.locator('[data-merchant-v2="m44-support-settings-link"]')).toHaveAttribute(
        "href",
        `/${locale}/app/stores/${storeId}/settings/storefront#store-support`,
      );
      await page.locator('[data-merchant-v2="m43-route-readiness"]').scrollIntoViewIfNeeded();
      await capture(page, info, "m43-readiness-expanded", locale, "light", 390, 844);
      await capture(page, info, "m43-readiness-expanded", locale, "dark", 390, 844);

      // M42: Empty Inbox & No Waiting (deterministic empty GET refresh)
      await page.route(`**/api/stores/${storeId}/conversations`, async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        const raw = await route.fetch();
        const data = await raw.json();
        await route.fulfill({ json: { ...data, items: [], nextCursor: null, waitingForMerchant: 0 } });
      });
      await page.locator('[data-merchant-v2="m37-refresh-inbox"]').click();
      await expectSettled(page.locator('[data-merchant-v2="m42-empty-all"]')).toBeVisible();
      for (const theme of ["light", "dark"] as const) {
        await verifyComputedTheme(page, theme);
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m42-empty-all"] h2, [data-merchant-v2="m42-empty-all"] h3, [data-merchant-v2="m42-empty-all"] p', { label: "m42 empty state", theme, locale, viewport: "390x844", required: 4.5 });
      }
      await capture(page, info, "m42-empty-inbox", locale, "light", 390, 844);
      await capture(page, info, "m42-empty-inbox", locale, "dark", 390, 844);
      await page.unroute(`**/api/stores/${storeId}/conversations`);

      await page.goto(`${inboxPath}?view=waiting`);
      await waitForHydratedInbox(page);
      await page.route(`**/api/stores/${storeId}/conversations?view=waiting`, async (route) => {
        const raw = await route.fetch();
        const data = await raw.json();
        await route.fulfill({ json: { ...data, items: [], nextCursor: null, waitingForMerchant: 0 } });
      });
      await page.locator('[data-merchant-v2="m37-refresh-inbox"]').click();
      await expectSettled(page.locator('[data-merchant-v2="m42-empty-waiting"]')).toBeVisible();
      await capture(page, info, "m42-empty-waiting", locale, "light", 390, 844);
      await page.unroute(`**/api/stores/${storeId}/conversations?view=waiting`);

      // M42: Feature disabled (outside pilot store)
      await page.goto(`/${locale}/app/stores/${disabledStoreId}/conversations`);
      await expect(page.locator('[data-merchant-v2="m42-feature-disabled"]')).toBeVisible();
      await capture(page, info, "m42-feature-disabled", locale, "light", 390, 844);
      await capture(page, info, "m42-feature-disabled", locale, "dark", 390, 844);

      // M38: Product Thread — full AR/EN × Light/Dark × 320/360/390/412/1440 + composer reachability!
      await page.goto(`${inboxPath}/${productConvId}`);
      await waitForHydratedThread(page);
      for (const vp of viewports) {
        for (const theme of ["light", "dark"] as const) {
          await page.setViewportSize(vp);
          await verifyComputedTheme(page, theme);
          const sw = await page.evaluate(() => document.documentElement.scrollWidth);
          expect(sw, `m38 ${locale} ${theme} ${vp.width}x${vp.height}`).toBeLessThanOrEqual(vp.width);
          responsiveMatrix.push({ screen: "m38-thread", locale, theme, viewport: `${vp.width}x${vp.height}`, scrollWidth: sw, ok: sw <= vp.width });
          if (vp.width <= 412) {
            await page.evaluate(() => window.scrollTo(0, 0));
            await expectComposerReachableInFirstViewport(page, `m38 ${locale} ${theme} ${vp.width}x${vp.height}`);
          }
        }
      }
      await capture(page, info, "m38-thread", locale, "light", 390, 844);
      await capture(page, info, "m38-thread", locale, "dark", 390, 844);
      await capture(page, info, "m38-thread", locale, "dark", 360, 560);
      await capture(page, info, "m38-thread", locale, "light", 320, 640);

      // Select reply target to measure reply-context contrast + fill draft to measure active send button
      await page.locator(".message").last().locator('[data-merchant-v2="message-reply-action"]').click();
      await page.locator("#conversation-reply").fill(locale === "ar" ? "رد تجريبي" : "Sample reply");
      for (const theme of ["light", "dark"] as const) {
        await verifyComputedTheme(page, theme);
        await sampleMandatory(page, contrastMandatory, "h1", { label: "m38 thread heading", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, ".message-buyer", { label: "m38 buyer bubble", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, ".message-merchant", { label: "m38 merchant bubble", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="composer-reply-context"]', { label: "m38 reply context", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, "#conversation-reply", { label: "m38 composer input", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="composer-send-button"]', { label: "m38 send button", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '.message[data-delivery-status="sent"] .badge', { label: "delivery badge sent", theme, locale, viewport: "390x844", required: 4.5 });
      }

      // M40 Save Unknown Outcome (capture + contrast!)
      await page.route(`**/conversations/${productConvId}/messages`, async (route) => {
        await route.abort("failed");
      }, { times: 1 });
      await page.locator('[data-merchant-v2="composer-send-button"]').click();
      await expectSettled(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toBeVisible();
      for (const theme of ["light", "dark"] as const) {
        await verifyComputedTheme(page, theme);
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m40-uncertain-save-recovery"] h3', { label: "m40 unknown outcome title", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m40-uncertain-retry"]', { label: "m40 uncertain retry btn", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m40-uncertain-abandon"]', { label: "m40 abandon btn", theme, locale, viewport: "390x844", required: 4.5 });
      }
      await page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]').scrollIntoViewIfNeeded();
      await capture(page, info, "m40-save-unknown", locale, "light", 390, 844);
      await capture(page, info, "m40-save-unknown", locale, "dark", 390, 844);
      await page.locator('[data-merchant-v2="m40-uncertain-abandon"]').click();
      await page.locator('[data-merchant-v2="m40-uncertain-abandon-confirm"]').click();
      await page.locator("#conversation-reply").fill("");

      // M39: Order context + M40 Unknown Delivery
      await page.goto(`${inboxPath}/${orderConvId}`);
      await waitForHydratedThread(page);
      await expect(page.locator('[data-merchant-v2="conversation-detail-m39"]')).toBeVisible();
      await expect(page.locator('.message[data-delivery-status="unknown"]')).toBeVisible();
      for (const theme of ["light", "dark"] as const) {
        await verifyComputedTheme(page, theme);
        await sampleMandatory(page, contrastMandatory, '.message[data-delivery-status="unknown"] .badge', { label: "delivery badge unknown", theme, locale, viewport: "390x844", required: 4.5 });
      }
      await capture(page, info, "m39-order-unknown-delivery", locale, "light", 390, 844);
      await capture(page, info, "m39-order-unknown-delivery", locale, "dark", 390, 844);

      // M39: Cart context
      await page.goto(`${inboxPath}/${cartConvId}`);
      await waitForHydratedThread(page);
      await capture(page, info, "m39-cart", locale, "light", 390, 844);
      await capture(page, info, "m39-cart", locale, "dark", 390, 844);

      // M39: General Inquiry + M40 Confirmed Delivery Failure + Retry button
      await page.goto(`${inboxPath}/${generalConvId}`);
      await waitForHydratedThread(page);
      await expect(page.locator('[data-merchant-v2="message-retry-delivery"]').first()).toBeVisible();
      for (const theme of ["light", "dark"] as const) {
        await verifyComputedTheme(page, theme);
        await sampleMandatory(page, contrastMandatory, '.message[data-delivery-status="failed"] .badge', { label: "delivery badge failed", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="message-retry-delivery"]', { label: "m40 retry delivery btn", theme, locale, viewport: "390x844", required: 4.5 });
      }
      await capture(page, info, "m39-general-failed-delivery", locale, "light", 390, 844);
      await capture(page, info, "m39-general-failed-delivery", locale, "dark", 390, 844);

      // Offline composer state
      await page.context().setOffline(true);
      await expect(page.locator('[data-merchant-v2="composer-offline-notice"]')).toBeVisible();
      await capture(page, info, "m38-offline", locale, "dark", 390, 844);
      await page.context().setOffline(false);

      // M41: Closed conversation
      await page.goto(`${inboxPath}/${closedConvId}`);
      await waitForHydratedThread(page);
      await expect(page.locator('[data-merchant-v2="m41-closed-conversation"]')).toBeVisible();
      for (const theme of ["light", "dark"] as const) {
        await verifyComputedTheme(page, theme);
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m41-reopen-button"]', { label: "m41 reopen button", theme, locale, viewport: "390x844", required: 4.5 });
      }
      await capture(page, info, "m41-closed", locale, "light", 390, 844);
      await capture(page, info, "m41-closed", locale, "dark", 390, 844);

      // System theme via Account Preferences panel (AR)
      if (locale === "ar") {
        await page.goto(inboxPath);
        await waitForHydratedInbox(page);
        await page.locator('[data-merchant-v2="account-trigger"]').click();
        const sysBtn = page.locator('[data-appearance-choice="system"]');
        await expect(sysBtn).toBeVisible();
        await sysBtn.click();
        await page.keyboard.press("Escape");
        await verifyComputedTheme(page, "dark");
        await verifyComputedTheme(page, "light");
        await page.reload();
        await expect(page.locator("html")).not.toHaveAttribute("data-merchant-appearance", /light|dark/);
        await verifyComputedTheme(page, "dark");
        await page.screenshot({ path: info.outputPath("m37-system-dark-ar-390x844.png"), animations: "disabled" });
        await verifyComputedTheme(page, "light");
        await page.screenshot({ path: info.outputPath("m37-system-light-ar-390x844.png"), animations: "disabled" });
      }
    }

    // Viewer read-only state & Suspended store state (AR)
    await page.context().clearCookies();
    await login(page, "inbox-viewer@example.test", "ar");
    await page.goto(`/ar/app/stores/${storeId}/conversations/${productConvId}`);
    await waitForHydratedThread(page);
    await expect(page.locator('[data-merchant-v2="thread-readonly-notice"]')).toBeVisible();
    await capture(page, info, "m38-viewer", "ar", "light", 390, 844);
    await capture(page, info, "m38-viewer", "ar", "dark", 390, 844);

    await page.context().clearCookies();
    await login(page, "inbox-readonly@example.test", "ar");
    await page.goto(`/ar/app/stores/${readOnlyStoreId}/conversations`);
    await waitForHydratedInbox(page);
    await expect(page.locator('[data-merchant-v2="m37-readonly-notice"]')).toBeVisible();
    await capture(page, info, "m37-suspended", "ar", "light", 390, 844);
    await capture(page, info, "m37-suspended", "ar", "dark", 390, 844);

    // Hard assertions preventing silent empty contrast/responsive reports
    expect(contrastMandatory.length).toBeGreaterThanOrEqual(80);
    expect(contrastMandatory.every((m) => m.pass)).toBe(true);
    expect(responsiveMatrix.length).toBe(40);
    expect(responsiveMatrix.every((r) => r.ok)).toBe(true);

    writeFileSync(
      info.outputPath("merchant-v2-conversations-contrast.json"),
      JSON.stringify(
        {
          summary: {
            mandatoryCount: contrastMandatory.length,
            mandatoryPassed: contrastMandatory.filter((m) => m.pass).length,
            mandatoryFailed: contrastMandatory.filter((m) => !m.pass).length,
          },
          mandatory: contrastMandatory,
        },
        null,
        2,
      ),
    );
    writeFileSync(
      info.outputPath("merchant-v2-conversations-responsive.json"),
      JSON.stringify(responsiveMatrix, null, 2),
    );
  } finally {
    if (disabledStoreId) {
      await db.execute(sql`delete from stores where id = ${disabledStoreId} and name = 'M42 Disabled Visual Fixture'`);
    }
    await close();
  }
});


test("P1: uncertain reply save recovery, parentId stability, abandon confirmation, access/close changes, and delivery retry independence", async ({ page }) => {
  test.setTimeout(240_000);
  const { db, close } = createDatabase(process.env.CONVERSATIONS_E2E_DATABASE_URL!);
  let storeId = "";
  let cartConvId = "";
  let generalConvId = "";
  let ownerUserId = "";
  let buyerId = "";

  try {
    const [store] = await db.execute<{ id: string }>(
      sql`select id from stores where name = 'Inbox Store' limit 1`,
    );
    storeId = store.id;
    const [owner] = await db.execute<{ id: string }>(
      sql`select id from users where email = 'inbox-a@example.test' limit 1`,
    );
    ownerUserId = owner.id;
    const convs = await db.execute<{ id: string; context_kind: string; status: string; buyer_id: string }>(
      sql`select id, context_kind, status, buyer_id from conversations where store_id = ${storeId} order by last_activity_at desc`,
    );
    const openCart = convs.find((c) => c.context_kind === "cart" && c.status !== "closed");
    const openGeneral = convs.find((c) => c.context_kind === "store" && c.status !== "closed");
    const productConv = convs.find((c) => c.context_kind === "product" && c.status !== "closed");
    expect(openCart && openGeneral && productConv, "Expected seeded cart/store/product conversations").toBeTruthy();
    cartConvId = openCart!.id;
    generalConvId = openGeneral!.id;
    buyerId = productConv!.buyer_id;

    // 1. Test on product conversation: explicit reply lock + new inbound buyer message + loadOlder
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, "inbox-a@example.test", "ar");
    await openMerchantStore(page, "Inbox Store");
    const inboxPath = `/ar/app/stores/${storeId}/conversations`;
    await page.goto(`${inboxPath}/${productConv!.id}`);
    await waitForHydratedThread(page);

    const composer = page.getByLabel("رد على العميل");
    const firstMsgId = await page.locator(".message").first().getAttribute("data-message-id");
    expect(firstMsgId).toBeTruthy();
    const implicitParentId = await page.locator(".message").last().getAttribute("data-message-id");
    expect(implicitParentId).toBeTruthy();

    // Start typing WITHOUT explicit reply → locks implicitParentId
    await composer.fill("مسودة تثبت السياق");

    // Load older messages while drafting → draft remains intact and loadOlder works cleanly
    await expect(page.locator(".message")).toHaveCount(25);
    const loadOlder = page.locator('[data-merchant-v2="thread-load-older"]');
    await expect(loadOlder).toBeEnabled();
    await loadOlder.click();
    await expectSettled(page.locator(".message").first()).toContainText("سؤال رقم 1");
    expect(await page.locator(".message").count()).toBeGreaterThan(25);
    await expect(composer).toHaveValue("مسودة تثبت السياق");

    // Simulate a new inbound buyer message arriving from Telegram
    await appendReply(db, {
      storeId,
      conversationId: productConv!.id,
      actor: {
        kind: "buyer",
        buyerId,
        channel: async (_tx, scoped) => { expect(scoped).toBe(storeId); },
      },
      source: { kind: "channel", endpoint: "e2e-p1", updateKey: crypto.randomUUID(), messageKey: crypto.randomUUID() },
      text: "رسالة جديدة وصلت أثناء الكتابة",
      parentId: implicitParentId!,
      route: { kind: "unavailable" },
    });
    await page.locator('[data-merchant-v2="thread-refresh"]').click();
    await expectSettled(page.locator(".message").last()).toContainText("رسالة جديدة وصلت أثناء الكتابة");
    // Draft stays pinned to implicitParentId rather than silently jumping to the newest message!
    await expect(page.locator('[data-merchant-v2="composer-pinned-parent"]')).toBeVisible();
    await expect(composer).toHaveValue("مسودة تثبت السياق");

    // Clean up draft so we test explicit reply lock + uncertain recovery cleanly
    await composer.fill("");

    // 2. Request never reaches server (aborted before upstream) → retry sends exact same operationKey & payload
    await page.goto(`${inboxPath}/${cartConvId}`);
    await waitForHydratedThread(page);
    const cartMessages = page.locator(".message");
    const targetParentId = await cartMessages.first().getAttribute("data-message-id");
    await cartMessages.first().locator('[data-merchant-v2="message-reply-action"]').click();
    const attemptText1 = "محاولة أولى لم تصل للخادم";
    await composer.fill(attemptText1);

    const posts1: Array<{ text: string; parentId: string; operationKey: string }> = [];
    await page.route(`**/conversations/${cartConvId}/messages`, async (route) => {
      posts1.push(route.request().postDataJSON());
      if (posts1.length === 1) {
        await route.abort("failed"); // never reaches server
      } else {
        await route.continue();
      }
    });
    await page.locator('[data-merchant-v2="composer-send-button"]').click();
    await expectSettled(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toBeVisible();
    await expect(composer).toHaveAttribute("readonly", "");
    await expect(composer).toHaveValue(attemptText1);

    // Retry sends exact same payload + operationKey
    await page.locator('[data-merchant-v2="m40-uncertain-retry"]').click();
    await expectSettled(page.locator(".state-message-success")).toBeVisible();
    expect(posts1).toHaveLength(2);
    expect(posts1[1]).toEqual(posts1[0]);
    expect(posts1[0].parentId).toBe(targetParentId);
    await expect(page.locator(".message-text", { hasText: attemptText1 })).toHaveCount(1);
    await page.unroute(`**/conversations/${cartConvId}/messages`);

    // 3. Reply saved on server, response lost → refresh does NOT guess success by text → edit & parent change blocked →
    //    inbox navigation preserves recovery state without browser storage → retry replays with ZERO duplicate!
    const attemptText2 = "رد محفوظ لكن ضاعت الاستجابة";
    await composer.fill(attemptText2);
    const target2 = await page.locator(".message").first().getAttribute("data-message-id");
    await page.locator(".message").first().locator('[data-merchant-v2="message-reply-action"]').click();
    const countBeforeLost = await page.locator(".message").count();

    const posts2: Array<{ text: string; parentId: string; operationKey: string }> = [];
    await page.route(`**/conversations/${cartConvId}/messages`, async (route) => {
      posts2.push(route.request().postDataJSON());
      if (posts2.length === 1) {
        const res = await route.fetch({ maxRetries: 0 });
        expect(res.status()).toBe(200);
        await route.abort("failed");
      } else {
        await route.continue();
      }
    });

    await page.locator('[data-merchant-v2="composer-send-button"]').click();
    await expectSettled(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toBeVisible();

    // Refresh shows committed message, yet uncertain recovery panel STAYS visible (no guessing by text match!)
    await page.locator('[data-merchant-v2="m40-uncertain-refresh"]').click();
    await expectSettled(page.locator(".message")).toHaveCount(countBeforeLost + 1);
    await expect(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toBeVisible();

    // Attempt to change parentId while recovering → blocked!
    await page.locator(".message").last().locator('[data-merchant-v2="message-reply-action"]').click();
    await expect(page.locator('[data-merchant-v2="m40-blocked-edit-notice"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="composer-reply-context"] button')).toHaveAttribute("aria-disabled", "true");

    // Attempt to navigate to Inbox and return → preserves recovery state, zero local/sessionStorage leakage!
    await page.locator("a.workspace-back").click();
    await waitForHydratedInbox(page);
    await page.locator(`a.conversation-row[href*="/${cartConvId}"]`).click();
    await waitForHydratedThread(page);
    await expect(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toBeVisible();
    await expect(composer).toHaveValue(attemptText2);
    expect(await page.evaluate(() => JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage)]))).not.toContain(attemptText2);

    // Retry sends EXACT same payload + operationKey → server replays → zero duplicate!
    await page.locator('[data-merchant-v2="m40-uncertain-retry"]').click();
    await expectSettled(page.locator(".state-message-success")).toBeVisible();
    expect(posts2).toHaveLength(2);
    expect(posts2[1]).toEqual(posts2[0]);
    expect(posts2[0].parentId).toBe(target2);
    await expect(page.locator(".message-text", { hasText: attemptText2 })).toHaveCount(1);
    await page.unroute(`**/conversations/${cartConvId}/messages`);

    // 4. Explicit Abandon Confirmation flow unlocks composer without auto-POSTing
    await composer.fill("محاولة سيتم التخلي عنها");
    await page.route(`**/conversations/${cartConvId}/messages`, async (route) => {
      await route.abort("failed");
    }, { times: 1 });
    await page.locator('[data-merchant-v2="composer-send-button"]').click();
    await expectSettled(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toBeVisible();
    await page.locator('[data-merchant-v2="m40-uncertain-abandon"]').click();
    await expect(page.locator('[data-merchant-v2="m40-abandon-confirm-box"]')).toBeVisible();
    await page.locator('[data-merchant-v2="m40-uncertain-abandon-cancel"]').click();
    await expect(page.locator('[data-merchant-v2="m40-abandon-confirm-box"]')).toHaveCount(0);
    await expect(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toBeVisible();
    await page.locator('[data-merchant-v2="m40-uncertain-abandon"]').click();
    await page.locator('[data-merchant-v2="m40-uncertain-abandon-confirm"]').click();
    await expect(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toHaveCount(0);
    await expect(composer).not.toHaveAttribute("readonly");
    await composer.fill("");

    // 5. Conversation closed externally while uncertain attempt exists → shows unavailable notice + dismiss!
    await composer.fill("محاولة قبل الإغلاق الخارجي");
    await page.route(`**/conversations/${cartConvId}/messages`, async (route) => {
      await route.abort("failed");
    }, { times: 1 });
    await page.locator('[data-merchant-v2="composer-send-button"]').click();
    await expectSettled(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toBeVisible();
    await db.execute(sql`update conversations set status = 'closed', closed_at = now() where id = ${cartConvId}`);
    try {
      await page.locator('[data-merchant-v2="m40-uncertain-refresh"]').click();
      await expectSettled(page.locator('[data-merchant-v2="m41-closed-conversation"]')).toBeVisible();
      await expect(page.locator('[data-merchant-v2="m40-uncertain-retry"]')).toHaveCount(0);
      await expect(page.locator('[data-merchant-v2="m40-uncertain-dismiss"]')).toBeVisible();
      await page.locator('[data-merchant-v2="m40-uncertain-dismiss"]').click();
      await expect(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toHaveCount(0);
    } finally {
      await db.execute(sql`update conversations set status = 'waiting_for_merchant', closed_at = null where id = ${cartConvId}`);
    }

    // 6. Access downgraded to viewer during uncertain recovery → blocks retry, allows dismiss!
    await page.goto(`${inboxPath}/${generalConvId}`);
    await waitForHydratedThread(page);
    await composer.fill("محاولة قبل تغير الصلاحية");
    await page.route(`**/conversations/${generalConvId}/messages`, async (route) => {
      await route.abort("failed");
    }, { times: 1 });
    await page.locator('[data-merchant-v2="composer-send-button"]').click();
    await expectSettled(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toBeVisible();
    await db.execute(sql`update memberships set role = 'viewer' where store_id = ${storeId} and user_id = ${ownerUserId}`);
    try {
      await page.locator('[data-merchant-v2="m40-uncertain-refresh"]').click();
      await expectSettled(page.locator('[data-merchant-v2="thread-readonly-notice"]')).toBeVisible();
      await expect(page.locator('[data-merchant-v2="m40-uncertain-retry"]')).toHaveCount(0);
      await page.locator('[data-merchant-v2="m40-uncertain-dismiss"]').click();
      await expect(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toHaveCount(0);
    } finally {
      await db.execute(sql`update memberships set role = 'owner' where store_id = ${storeId} and user_id = ${ownerUserId}`);
    }

    // 7. Independence of retryDelivery from uncertain save state (verify on failed message in general thread)
    await page.goto(`${inboxPath}/${generalConvId}`);
    await waitForHydratedThread(page);
    const failedMsg = page.locator('.message[data-delivery-status="failed"]').filter({ hasText: "من العاشرة صباحًا حتى السادسة مساءً" });
    await expect(failedMsg).toBeVisible();
    const retryBtn = failedMsg.locator('[data-merchant-v2="message-retry-delivery"]');
    await expect(retryBtn).toBeEnabled();
    await composer.fill("مسودة غير مؤكدة مستقلة");
    await page.route(`**/conversations/${generalConvId}/messages`, async (route) => {
      await route.abort("failed");
    }, { times: 1 });
    await page.locator('[data-merchant-v2="composer-send-button"]').click();
    await expectSettled(page.locator('[data-merchant-v2="m40-uncertain-save-recovery"]')).toBeVisible();
    // Delivery retry stays enabled and independent!
    await expect(retryBtn).toBeEnabled();
    await page.locator('[data-merchant-v2="m40-uncertain-abandon"]').click();
    await page.locator('[data-merchant-v2="m40-uncertain-abandon-confirm"]').click();
    await composer.fill("");
  } finally {
    await close();
  }
});
