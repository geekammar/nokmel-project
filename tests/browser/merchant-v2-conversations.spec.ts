import { writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { sql } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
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

async function login(page: Page, email: string, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  await page.getByLabel(locale === "ar" ? "البريد الإلكتروني" : "Email").fill(email);
  await page.getByLabel(locale === "ar" ? "كلمة المرور" : "Password").fill(password);
  const submit = page.getByRole("button", { name: locale === "ar" ? "تسجيل الدخول" : "Sign in" });
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page).toHaveURL(merchantLanding(locale));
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

async function sampleMandatory(
  page: Page,
  list: ContrastMeasurement[],
  selector: string,
  meta: Omit<ContrastMeasurement, "foreground" | "background" | "ratio" | "pass">,
  property: "color" | "borderColor" = "color",
) {
  const res = await measureContrast(page, selector, meta, property);
  expect(res, `${meta.label} (${meta.locale} ${meta.theme})`).not.toBeNull();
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
) {
  await page.setViewportSize({ width, height });
  await settleMerchantTheme(page, theme);
  await expectNoOverflow(page, width);
  await page.screenshot({
    path: info.outputPath(`${name}-${locale}-${width}x${height}-${theme}.png`),
    animations: "disabled",
  });
}

test("captures M37–M43 conversations visual matrix, contrast JSON, responsive sweep, and user-selected system theme", async ({ page }, info) => {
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
  let storeId: string;
  let productConvId: string;
  let closedConvId: string;

  try {
    const storeRow = await db.execute<{ id: string }>(
      sql`select id from stores where name = 'Inbox Store' limit 1`,
    );
    storeId = storeRow[0].id;

    const convs = await db.execute<{ id: string; context_kind: string; status: string }>(
      sql`select id, context_kind, status from conversations where store_id = ${storeId} order by last_activity_at desc`,
    );
    productConvId =
      convs.find((c) => c.context_kind === "product" && c.status !== "closed")?.id ??
      convs.find((c) => c.status !== "closed")?.id ??
      convs[0].id;
    closedConvId = convs.find((c) => c.status === "closed")?.id ?? "";

    for (const locale of ["ar", "en"] as const) {
      await page.context().clearCookies();
      await login(page, "inbox-a@example.test", locale);
      await openMerchantStore(page, "Inbox Store");
      const inboxPath = `/${locale}/app/stores/${storeId}/conversations`;

      // M37: Conversations Inbox
      await page.goto(inboxPath);
      await expect(page.locator('[data-merchant-v2="m37-conversations-inbox"]')).toBeVisible();
      await expect(page.locator('[data-merchant-v2="m37-inbox-row"]').first()).toBeVisible();
      await expectTouchTargets(page, '[data-merchant-v2="m37-filter-bar"] a, [data-merchant-v2="m37-refresh-inbox"]');

      // Verify multiple rows visible in initial 390×844 viewport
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

      for (const vp of [
        { width: 320, height: 640 },
        { width: 360, height: 560 },
        { width: 390, height: 844 },
        { width: 412, height: 915 },
        { width: 1440, height: 900 },
      ]) {
        for (const theme of ["light", "dark"] as const) {
          await page.setViewportSize(vp);
          await settleMerchantTheme(page, theme);
          const sw = await page.evaluate(() => document.documentElement.scrollWidth);
          expect(sw, `m37 ${locale} ${theme} ${vp.width}x${vp.height}`).toBeLessThanOrEqual(vp.width);
          responsiveMatrix.push({
            screen: "m37-inbox",
            locale,
            theme,
            viewport: `${vp.width}x${vp.height}`,
            scrollWidth: sw,
            ok: sw <= vp.width,
          });
        }
        if (vp.width === 390 || vp.width === 360 || vp.width === 1440) {
          await capture(page, info, "m37-inbox", locale, "light", vp.width, vp.height);
          await capture(page, info, "m37-inbox", locale, "dark", vp.width, vp.height);
        }
      }

      // Mandatory contrast on M37
      for (const theme of ["light", "dark"] as const) {
        await settleMerchantTheme(page, theme);
        await sampleMandatory(page, contrastMandatory, "h1", { label: "m37 heading", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m37-filter-all"]', { label: "m37 active filter", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m37-filter-waiting"]', { label: "m37 inactive filter", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m37-refresh-inbox"]', { label: "m37 refresh btn", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="m37-inbox-row"]', { label: "m37 row text", theme, locale, viewport: "390x844", required: 4.5 });
      }

      // M43: Expand Route Readiness details + verify M44 support settings link
      await page.locator('[data-merchant-v2="m43-readiness-details"] summary').click();
      await expect(page.locator('[data-merchant-v2="m43-open-pairing"]')).toHaveAttribute(
        "href",
        `/${locale}/app/stores/${storeId}/settings/telegram#conversation-pairing`,
      );
      await expect(page.locator('[data-merchant-v2="m44-support-settings-link"]')).toHaveAttribute(
        "href",
        `/${locale}/app/stores/${storeId}/settings/storefront#store-support`,
      );
      await capture(page, info, "m43-readiness", locale, "light", 390, 844);
      await capture(page, info, "m43-readiness", locale, "dark", 390, 844);

      // M38: Product / Primary Thread + Composer + Reply Context
      await page.goto(`${inboxPath}/${productConvId}`);
      await expect(page.locator('[data-merchant-v2="conversation-thread"]')).toBeVisible();
      for (const vp of [
        { width: 320, height: 640 },
        { width: 360, height: 560 },
        { width: 390, height: 844 },
        { width: 412, height: 915 },
        { width: 1440, height: 900 },
      ]) {
        await page.setViewportSize(vp);
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw, `m38 ${locale} ${vp.width}x${vp.height}`).toBeLessThanOrEqual(vp.width);
        responsiveMatrix.push({
          screen: "m38-thread",
          locale,
          theme: "dark",
          viewport: `${vp.width}x${vp.height}`,
          scrollWidth: sw,
          ok: sw <= vp.width,
        });
      }
      await capture(page, info, "m38-thread", locale, "light", 390, 844);
      await capture(page, info, "m38-thread", locale, "dark", 390, 844);

      // Contrast checks on M38 bubbles & composer
      for (const theme of ["light", "dark"] as const) {
        await settleMerchantTheme(page, theme);
        await sampleMandatory(page, contrastMandatory, "h1", { label: "m38 thread heading", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, ".message-buyer", { label: "m38 buyer bubble", theme, locale, viewport: "390x844", required: 4.5 });
        await sampleMandatory(page, contrastMandatory, '[data-merchant-v2="composer-send-button"]', { label: "m38 send button", theme, locale, viewport: "390x844", required: 4.5 });
      }

      // M41: Closed conversation visual (if fixture includes closed)
      if (closedConvId && closedConvId !== productConvId) {
        await page.goto(`${inboxPath}/${closedConvId}`);
        await expect(page.locator('[data-merchant-v2="conversation-thread"]')).toBeVisible();
        await capture(page, info, "m41-closed", locale, "light", 390, 844);
        await capture(page, info, "m41-closed", locale, "dark", 390, 844);
      }

      // Real User-Selected System Theme check via Account Preferences panel (AR)
      if (locale === "ar") {
        await page.goto(inboxPath);
        await page.locator('[data-merchant-v2="account-trigger"]').click();
        const sysBtn = page.locator('[data-appearance-choice="system"]');
        await expect(sysBtn).toBeVisible();
        await sysBtn.click();
        await page.keyboard.press("Escape");

        await page.emulateMedia({ colorScheme: "dark" });
        await expect
          .poll(() =>
            page.evaluate(() => getComputedStyle(document.querySelector('[data-merchant-v2="m37-conversations-inbox"]')!).color),
          )
          .not.toBe("");
        const darkColor = await page.evaluate(
          () => getComputedStyle(document.querySelector('[data-merchant-v2="m37-conversations-inbox"]')!).color,
        );
        await page.emulateMedia({ colorScheme: "light" });
        await expect
          .poll(() =>
            page.evaluate(() => getComputedStyle(document.querySelector('[data-merchant-v2="m37-conversations-inbox"]')!).color),
          )
          .not.toBe(darkColor);

        // Reload and verify system preference persisted!
        await page.reload();
        await expect(page.locator("html")).not.toHaveAttribute("data-merchant-appearance", /light|dark/);
        await page.emulateMedia({ colorScheme: "dark" });
        await page.screenshot({
          path: info.outputPath("m37-system-dark-ar-390x844.png"),
          animations: "disabled",
        });
        await page.emulateMedia({ colorScheme: "light" });
        await page.screenshot({
          path: info.outputPath("m37-system-light-ar-390x844.png"),
          animations: "disabled",
        });
      }
    }

    // Hard assertions preventing silent empty contrast/responsive reports
    expect(contrastMandatory.length).toBeGreaterThanOrEqual(24);
    expect(contrastMandatory.every((m) => m.pass)).toBe(true);
    expect(responsiveMatrix.length).toBeGreaterThanOrEqual(30);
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
    await close();
  }
});
