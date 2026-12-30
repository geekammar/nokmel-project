import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  categories,
  inventory,
  memberships,
  orderLines,
  orders,
  products,
  productSkus,
  stores,
} from "../../src/db/schema";
import { createOrderStore } from "./fixtures/merchant-order-store";
import { merchantLanding } from "./fixtures/merchant-landing";
import { measureContrast, settleMerchantTheme } from "./fixtures/merchant-v2-visual";

const databaseUrl = process.env.E2E_DATABASE_URL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for Merchant V2 08A integrated audit.");
test.describe.configure({ timeout: 360_000 });

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 360, height: 560 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
] as const;

type AuditRoute = {
  id: string;
  screenIds: string;
  path: string;
  locale: "ar" | "en";
};

async function signIn(page: Page, locale: "ar" | "en", email = "merchant-d@example.test") {
  await page.goto(`/${locale}/login`);
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(password);
  await page.locator('[data-merchant-v2="login-submit"]').click();
  await expect(page).toHaveURL(merchantLanding(locale));
}

const createdStoreIds: string[] = [];

async function seedAuditStoreFixture() {
  const storeId = await createOrderStore("active", [
    {
      orderNumber: `AUD-${randomUUID().slice(0, 6).toUpperCase()}`,
      paymentMethod: "cod",
      paymentStatus: "cod_pending",
      fulfillmentMethod: "delivery",
      customerName: "عميل التدقيق",
    },
  ]);
  createdStoreIds.push(storeId);
  const { db, close } = createDatabase(databaseUrl!);
  try {
    return await db.transaction(async (tx) => {
      const [store] = await tx
        .update(stores)
        .set({
          orderIntakeEnabled: false,
          supportPhone: "+201000000077",
          greetingAr: "أهلاً بكم في متجر التدقيق",
          greetingEn: "Welcome to the Audit Store",
        })
        .where(eq(stores.id, storeId))
        .returning();

      const [category] = await tx
        .insert(categories)
        .values({
          storeId,
          slug: `audit-cat-${randomUUID().slice(0, 6)}`,
          nameAr: "الشاي والمشروبات",
          nameEn: "Tea & Drinks",
        })
        .returning();

      const [product] = await tx
        .insert(products)
        .values({
          storeId,
          categoryId: category.id,
          createdBy: store.createdBy,
          slug: `audit-prod-${randomUUID().slice(0, 6)}`,
          nameAr: "شاي المزرعة الأخضر",
          nameEn: "Farm Green Tea",
          name: "شاي المزرعة الأخضر",
          nameLocale: "ar",
          status: "published",
          saleEnabled: true,
        })
        .returning();

      const [sku] = await tx
        .insert(productSkus)
        .values({
          storeId,
          productId: product.id,
          code: `AUD-SKU-${randomUUID().slice(0, 6)}`,
          priceMinor: 7500,
        })
        .returning();

      await tx.insert(inventory).values({
        skuId: sku.id,
        storeId,
        onHand: 12,
      });

      const [order] = await tx.select().from(orders).where(eq(orders.storeId, storeId));
      await tx.insert(orderLines).values({
        storeId,
        orderId: order.id,
        skuId: sku.id,
        productId: product.id,
        skuCode: sku.code,
        nameAr: "شاي المزرعة الأخضر",
        nameEn: "Farm Green Tea",
        quantity: 1,
        unitPriceMinor: 7500,
        lineTotalMinor: 7500,
      });
      await tx
        .update(orders)
        .set({ inventoryTracking: false, addressText: "10 شارع التحرير، القاهرة" })
        .where(eq(orders.id, order.id));

      return { storeId, categoryId: category.id, productId: product.id, orderId: order.id };
    });
  } finally {
    await close();
  }
}

async function triggerResume(page: Page) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const healthWait = page.waitForResponse("**/api/healthz", { timeout: 10_000 });
      const accessWait = page.waitForResponse(
        (res) => res.url().includes("/api/auth/merchant-access"),
        { timeout: 10_000 },
      );
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await Promise.all([accessWait, healthWait]);
      return;
    } catch {
      if (attempt === 2) throw new Error("triggerResume failed after 3 attempts");
    }
  }
}

test.afterAll(async () => {
  if (!databaseUrl || createdStoreIds.length === 0) return;
  const { db, close } = createDatabase(databaseUrl);
  try {
    // Detach memberships (FK-safe) so merchant-d@example.test stays under LIMIT 50.
    await db.delete(memberships).where(inArray(memberships.storeId, createdStoreIds));
  } finally {
    await close();
  }
});

test("08A integrated audit: responsive, touch targets, a11y, console/hydration, perf & carry-forward captures", async ({
  page,
}, info) => {
  const { storeId, orderId, productId } = await seedAuditStoreFixture();

  const consoleErrors: { route: string; text: string }[] = [];
  const hydrationWarnings: { route: string; text: string }[] = [];
  const pageErrors: { route: string; text: string }[] = [];
  const requestCountsByRoute: Record<string, Record<string, number>> = {};
  let activeRouteId = "init";

  page.on("console", (msg) => {
    const text = msg.text();
    if (msg.type() === "error") consoleErrors.push({ route: activeRouteId, text: text.slice(0, 400) });
    if (/hydrat|did not match|text content does not match/i.test(text)) {
      hydrationWarnings.push({ route: activeRouteId, text: text.slice(0, 400) });
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push({ route: activeRouteId, text: err.message.slice(0, 400) });
  });
  page.on("request", (req) => {
    if (req.method() !== "GET") return;
    const url = req.url();
    if (url.includes("/_next/static/") || url.endsWith(".svg") || url.endsWith(".png")) return;
    const bucket = (requestCountsByRoute[activeRouteId] ??= {});
    bucket[url] = (bucket[url] ?? 0) + 1;
  });

  await signIn(page, "ar");

  const routes: AuditRoute[] = [
    { id: "home-ar", screenIds: "M09-M14", path: `/ar/app/stores/${storeId}`, locale: "ar" },
    { id: "products-ar", screenIds: "M17", path: `/ar/app/stores/${storeId}/products`, locale: "ar" },
    { id: "product-edit-ar", screenIds: "M20", path: `/ar/app/stores/${storeId}/products/${productId}`, locale: "ar" },
    { id: "orders-ar", screenIds: "M27", path: `/ar/app/stores/${storeId}/orders`, locale: "ar" },
    { id: "order-detail-ar", screenIds: "M30", path: `/ar/app/stores/${storeId}/orders/${orderId}`, locale: "ar" },
    { id: "settings-hub-ar", screenIds: "M53(int:M45)", path: `/ar/app/stores/${storeId}/settings`, locale: "ar" },
    { id: "storefront-ar", screenIds: "M54(int:M46-M53)", path: `/ar/app/stores/${storeId}/settings/storefront`, locale: "ar" },
    { id: "preview-ar", screenIds: "M58(int:M48)", path: `/ar/app/stores/${storeId}/preview`, locale: "ar" },
    { id: "fulfillment-ar", screenIds: "M59(int:M50)", path: `/ar/app/stores/${storeId}/settings/fulfillment`, locale: "ar" },
    { id: "payments-ar", screenIds: "M63(int:M55-M56)", path: `/ar/app/stores/${storeId}/settings/payments`, locale: "ar" },
    { id: "shipping-ar", screenIds: "M66(int:M57-M62)", path: `/ar/app/stores/${storeId}/settings/shipping`, locale: "ar" },
    { id: "telegram-ar", screenIds: "M73-M82", path: `/ar/app/stores/${storeId}/settings/telegram`, locale: "ar" },
    { id: "home-en", screenIds: "M09-M14", path: `/en/app/stores/${storeId}`, locale: "en" },
    { id: "products-en", screenIds: "M17", path: `/en/app/stores/${storeId}/products`, locale: "en" },
    { id: "product-edit-en", screenIds: "M20", path: `/en/app/stores/${storeId}/products/${productId}`, locale: "en" },
    { id: "orders-en", screenIds: "M27", path: `/en/app/stores/${storeId}/orders`, locale: "en" },
    { id: "order-detail-en", screenIds: "M30", path: `/en/app/stores/${storeId}/orders/${orderId}`, locale: "en" },
    { id: "settings-hub-en", screenIds: "M53(int:M45)", path: `/en/app/stores/${storeId}/settings`, locale: "en" },
    { id: "storefront-en", screenIds: "M54(int:M46-M53)", path: `/en/app/stores/${storeId}/settings/storefront`, locale: "en" },
    { id: "preview-en", screenIds: "M58(int:M48)", path: `/en/app/stores/${storeId}/preview?lang=en`, locale: "en" },
    { id: "fulfillment-en", screenIds: "M59(int:M50)", path: `/en/app/stores/${storeId}/settings/fulfillment`, locale: "en" },
    { id: "payments-en", screenIds: "M63(int:M55-M56)", path: `/en/app/stores/${storeId}/settings/payments`, locale: "en" },
    { id: "shipping-en", screenIds: "M66(int:M57-M62)", path: `/en/app/stores/${storeId}/settings/shipping`, locale: "en" },
    { id: "telegram-en", screenIds: "M73-M82", path: `/en/app/stores/${storeId}/settings/telegram`, locale: "en" },
  ];

  const responsiveResults: Array<{
    routeId: string;
    screenIds: string;
    viewport: string;
    scrollWidth: number;
    innerWidth: number;
    overflow: boolean;
    bottomNavOverlapCount: number;
  }> = [];

  const touchViolations: Array<{
    routeId: string;
    tag: string;
    text: string;
    width: number;
    height: number;
  }> = [];

  const a11yResults: Array<{
    routeId: string;
    lang: string;
    dir: string;
    mainCount: number;
    skipLinkPresent: boolean;
    unnamedControls: string[];
    unlabeledInputs: string[];
    imagesWithoutAlt: number;
    headingLevels: number[];
    headingJump: boolean;
    reducedMotionRules: number;
  }> = [];

  const perfResults: Array<{
    routeId: string;
    ttfbMs: number | null;
    domContentLoadedMs: number | null;
    loadEventMs: number | null;
    jsResourceCount: number;
    jsTransferBytes: number;
    cls: number;
    duplicateGets: Array<{ url: string; count: number }>;
  }> = [];

  const scrollReachabilityResults: Array<{
    routeId: string;
    viewport: string;
    controlCount: number;
    unreachableCount: number;
  }> = [];

  for (const r of routes) {
    activeRouteId = r.id;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(r.path, { waitUntil: "networkidle" });
    await settleMerchantTheme(page, "light");

    const perf = await page.evaluate(async () => {
      let cls = 0;
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const ls = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
            if (!ls.hadRecentInput) cls += ls.value ?? 0;
          }
        });
        obs.observe({ type: "layout-shift", buffered: true });
        await new Promise((resolve) => setTimeout(resolve, 100));
        obs.disconnect();
      } catch {
        // Unsupported PerformanceObserver entry
      }
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      const scripts = performance
        .getEntriesByType("resource")
        .filter((e) => (e as PerformanceResourceTiming).initiatorType === "script") as PerformanceResourceTiming[];
      return {
        ttfbMs: nav ? Math.round(nav.responseStart) : null,
        domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
        loadEventMs: nav ? Math.round(nav.loadEventEnd) : null,
        jsResourceCount: scripts.length,
        jsTransferBytes: scripts.reduce((sum, s) => sum + (s.transferSize || 0), 0),
        cls: Math.round(cls * 10000) / 10000,
      };
    });

    const dupGets = Object.entries(requestCountsByRoute[r.id] ?? {})
      .filter(([, count]) => count > 1)
      .map(([url, count]) => ({ url, count }));
    perfResults.push({ routeId: r.id, ...perf, duplicateGets: dupGets });

    const a11y = await page.evaluate(() => {
      const lang = document.documentElement.lang;
      const dir = document.documentElement.dir;
      const mainCount = document.querySelectorAll("main").length;
      const skipLinkPresent = Boolean(
        document.querySelector('a[href="#store-main"], [data-merchant-v2="skip-to-main"]'),
      );
      const unnamedControls: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>("button, a[href]")) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none") continue;
        const label =
          el.getAttribute("aria-label")?.trim() ||
          el.getAttribute("title")?.trim() ||
          el.innerText?.trim() ||
          (el.getAttribute("aria-labelledby")
            ? document.getElementById(el.getAttribute("aria-labelledby")!)?.innerText?.trim()
            : "");
        if (!label) {
          unnamedControls.push(`${el.tagName}:${el.className?.toString().slice(0, 40)}`);
        }
      }
      const unlabeledInputs: string[] = [];
      for (const el of document.querySelectorAll<HTMLElement>("input, select, textarea")) {
        if (el instanceof HTMLInputElement && el.type === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const id = el.id;
        const hasLabel =
          Boolean(el.getAttribute("aria-label")?.trim()) ||
          Boolean(el.getAttribute("aria-labelledby")) ||
          Boolean(id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) ||
          Boolean(el.closest("label"));
        if (!hasLabel) unlabeledInputs.push(`${el.tagName}#${id || "no-id"}`);
      }
      const imagesWithoutAlt = Array.from(document.querySelectorAll("img")).filter(
        (img) => !img.hasAttribute("alt"),
      ).length;
      const headingLevels = Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, h6"))
        .filter((h) => h.getBoundingClientRect().height > 0)
        .map((h) => Number(h.tagName.slice(1)));
      let headingJump = false;
      for (let i = 1; i < headingLevels.length; i += 1) {
        if (headingLevels[i] - headingLevels[i - 1] > 1) headingJump = true;
      }
      let reducedMotionRules = 0;
      for (const sheet of document.styleSheets) {
        try {
          for (const rule of sheet.cssRules) {
            if (rule.cssText.includes("prefers-reduced-motion")) reducedMotionRules += 1;
          }
        } catch {
          // Cross-origin stylesheet ignored
        }
      }
      return {
        lang,
        dir,
        mainCount,
        skipLinkPresent,
        unnamedControls,
        unlabeledInputs,
        imagesWithoutAlt,
        headingLevels,
        headingJump,
        reducedMotionRules,
      };
    });
    a11yResults.push({ routeId: r.id, ...a11y });

    const touches = await page.evaluate(() => {
      const bad: Array<{ tag: string; text: string; width: number; height: number }> = [];
      for (const el of document.querySelectorAll<HTMLElement>(
        "button, a[href], summary, input:not([type='hidden']):not([type='checkbox']):not([type='radio']), select",
      )) {
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.display === "none") continue;
        if (el.getAttribute("data-merchant-v2") === "skip-to-main" || el.className.toString().includes("skipLink")) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        // Skip inline text links inside paragraphs
        if (el.tagName === "A" && el.closest("p") && rect.height < 32) continue;
        if (rect.width < 44 || rect.height < 44) {
          bad.push({
            tag: el.tagName,
            text: (el.innerText || el.getAttribute("aria-label") || el.id || "").trim().slice(0, 40),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          });
        }
      }
      return bad;
    });
    for (const v of touches) touchViolations.push({ routeId: r.id, ...v });

    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      const metrics = await page.evaluate(() => {
        const sw = document.documentElement.scrollWidth;
        const iw = window.innerWidth;
        let overlap = 0;
        let controlCount = 0;
        let unreachableCount = 0;
        const nav = document.querySelector<HTMLElement>("nav[aria-label]");
        const isFixedBottomNav = nav && getComputedStyle(nav).position === "fixed" && nav.getBoundingClientRect().top > window.innerHeight / 2;
        if (isFixedBottomNav && nav) {
          const nb = nav.getBoundingClientRect();
          for (const btn of document.querySelectorAll<HTMLElement>("main button[type='submit'], main a[data-merchant-v2]")) {
            const bb = btn.getBoundingClientRect();
            if (bb.height === 0 || bb.top < 0) continue;
            if (bb.bottom > nb.top && bb.top < nb.bottom) overlap += 1;
          }
          // Check scroll-reachability: scrolling each primary action into center/end clears the bottom nav
          if (window.innerWidth === 360 && window.innerHeight === 560) {
            for (const btn of document.querySelectorAll<HTMLElement>("main button[type='submit'], main a[data-merchant-v2]")) {
              if (btn.getBoundingClientRect().height === 0) continue;
              controlCount += 1;
              btn.scrollIntoView({ block: "center", behavior: "instant" });
              const after = btn.getBoundingClientRect();
              const nbAfter = nav.getBoundingClientRect();
              if (after.bottom > nbAfter.top + 1) unreachableCount += 1;
            }
            window.scrollTo({ top: 0, behavior: "instant" });
          }
        }
        return { scrollWidth: sw, innerWidth: iw, bottomNavOverlapCount: overlap, controlCount, unreachableCount };
      });
      if (vp.width === 360 && vp.height === 560) {
        scrollReachabilityResults.push({
          routeId: r.id,
          viewport: "360x560",
          controlCount: metrics.controlCount,
          unreachableCount: metrics.unreachableCount,
        });
      }
      responsiveResults.push({
        routeId: r.id,
        screenIds: r.screenIds,
        viewport: `${vp.width}x${vp.height}`,
        scrollWidth: metrics.scrollWidth,
        innerWidth: metrics.innerWidth,
        overflow: metrics.scrollWidth > metrics.innerWidth,
        bottomNavOverlapCount: metrics.bottomNavOverlapCount,
      });
    }

    // Visual carry-forward check: populated M48 preview + support chip gap + real price + phone tap target
    if (r.id === "preview-ar" || r.id === "preview-en") {
      await page.setViewportSize({ width: 390, height: 844 });
      await settleMerchantTheme(page, "light");
      const previewCheck = await page.evaluate((loc) => {
        const chip = Array.from(document.querySelectorAll("span")).find((s) =>
          s.textContent?.includes("+201000000077"),
        );
        const span = chip?.querySelector("span");
        const link = chip?.querySelector("a");
        const sb = span?.getBoundingClientRect();
        const lb = link?.getBoundingClientRect();
        const gapPx = sb && lb ? Math.round(Math.max(sb.left - lb.right, lb.left - sb.right)) : null;
        const phoneHeightPx = lb ? Math.round(lb.height) : null;
        const bodyText = document.body.innerText;
        const hasProductName =
          bodyText.includes(loc === "ar" ? "شاي المزرعة الأخضر" : "Farm Green Tea") ||
          bodyText.includes("شاي المزرعة الأخضر");
        const hasProductPrice = /75|٧٥/.test(bodyText);
        return {
          locale: loc,
          supportChipGapPx: gapPx,
          phoneHeightPx,
          hasProductName,
          hasProductPrice,
          chipDisplay: chip ? getComputedStyle(chip).display : null,
        };
      }, r.locale);
      writeFileSync(info.outputPath(`08b-m48-preview-check-${r.locale}.json`), JSON.stringify(previewCheck, null, 2));
      expect(previewCheck.hasProductName).toBe(true);
      expect(previewCheck.hasProductPrice).toBe(true);
      expect(previewCheck.phoneHeightPx ?? 0).toBeGreaterThanOrEqual(44);
      expect(previewCheck.supportChipGapPx ?? 0).toBeGreaterThanOrEqual(4);
      await page.screenshot({ path: info.outputPath(`08b-m48-preview-populated-${r.locale}-390x844-light.png`) });
      if (r.id === "preview-ar") {
        await settleMerchantTheme(page, "dark");
        await page.screenshot({ path: info.outputPath("08b-m48-preview-populated-ar-390x844-dark.png") });
      }
    }
    if (r.id === "products-ar" || r.id === "products-en") {
      await page.setViewportSize({ width: 390, height: 844 });
      await settleMerchantTheme(page, "light");
      const filterCheck = await page.evaluate((loc) => {
        const hasDupSelect = document.querySelector("#catalog-product-status") !== null;
        const chips = Array.from(document.querySelectorAll<HTMLAnchorElement>("nav a")).filter((a) =>
          a.href.includes("status="),
        );
        const archived = chips.find((a) => a.href.includes("status=archived"));
        const ab = archived?.getBoundingClientRect();
        const archivedVisible = ab ? ab.left >= -1 && ab.right <= window.innerWidth + 1 : false;
        return { locale: loc, hasDupSelect, chipCount: chips.length, archivedVisible };
      }, r.locale);
      writeFileSync(info.outputPath(`08b-m17-filters-check-${r.locale}.json`), JSON.stringify(filterCheck, null, 2));
      expect(filterCheck.hasDupSelect).toBe(false);
      expect(filterCheck.archivedVisible).toBe(true);
      await page.screenshot({ path: info.outputPath(`08b-m17-filters-${r.locale}-390x844-light.png`) });
    }
    if (r.id === "settings-hub-ar" || r.id === "settings-hub-en") {
      await page.setViewportSize({ width: 390, height: 844 });
      await settleMerchantTheme(page, "light");
      const supportLinks = await page.locator('a[href$="settings/storefront#store-support"]').count();
      expect(supportLinks, `expected single store-support link on ${r.id}`).toBe(1);
      if (r.id === "settings-hub-ar") {
        await page.screenshot({ path: info.outputPath("08b-settings-hub-ar-390x844-light.png") });
      }
    }
    if (r.id === "orders-ar" || r.id === "order-detail-ar" || r.id === "payments-ar" || r.id === "telegram-ar") {
      await page.setViewportSize({ width: 390, height: 844 });
      await settleMerchantTheme(page, "light");
      await page.screenshot({ path: info.outputPath(`08b-${r.id}-390x844-light.png`) });
    }
    if (r.id === "product-edit-ar" || r.id === "product-edit-en") {
      expect(a11y.headingJump, `unexpected heading jump on ${r.id}: ${a11y.headingLevels.join("->")}`).toBe(false);
    }
  }

  // Also sample M53 Reset Confirmation & M47 Storefront in Light & Dark
  const extraContrast = [];
  for (const theme of ["light", "dark"] as const) {
    for (const loc of ["ar", "en"] as const) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/${loc}/app/stores/${storeId}/settings/storefront`, { waitUntil: "networkidle" });
      await settleMerchantTheme(page, theme);
      const adv = page.locator('[data-merchant-v2="settings-advanced-options"] > summary');
      if (await adv.isVisible()) await adv.click();
      const resetBtn = page.locator('[data-merchant-v2="m53-reset-all-btn"]');
      if (await resetBtn.isVisible()) {
        const c = await measureContrast(page, '[data-merchant-v2="m53-reset-all-btn"]', {
          label: `m53 reset all btn ${loc} ${theme}`,
          theme,
          locale: loc,
          viewport: "390x844",
          required: 4.5,
        });
        if (c) extraContrast.push(c);
        if (await resetBtn.isEnabled()) {
          await resetBtn.click();
          await page.waitForSelector('[role="dialog"]', { timeout: 5_000 }).catch(() => null);
        }
        await page.screenshot({ path: info.outputPath(`08b-m53-reset-confirm-${loc}-390x844-${theme}.png`) });
      }
    }
  }

  writeFileSync(info.outputPath("08a-integrated-perf-health.json"), JSON.stringify({ consoleErrors, hydrationWarnings, pageErrors, perfResults }, null, 2));
  writeFileSync(info.outputPath("08a-integrated-a11y.json"), JSON.stringify(a11yResults, null, 2));
  writeFileSync(info.outputPath("08a-integrated-responsive.json"), JSON.stringify(responsiveResults, null, 2));
  writeFileSync(info.outputPath("08a-integrated-touch-targets.json"), JSON.stringify(touchViolations, null, 2));
  writeFileSync(info.outputPath("08a-integrated-contrast.json"), JSON.stringify(extraContrast, null, 2));
  writeFileSync(info.outputPath("08b-scroll-reachability-360x560.json"), JSON.stringify(scrollReachabilityResults, null, 2));

  // Hard sanity check on runtime errors & 360x560 scroll reachability (do not swallow real errors)
  expect(pageErrors, "unexpected page errors during 08B integrated audit").toEqual([]);
  const unreachable = scrollReachabilityResults.filter((r) => r.unreachableCount > 0);
  expect(unreachable, "primary controls unreachable above bottom nav on 360x560").toEqual([]);
});

test("08A P1 REPRO 1: product-edit lost response after real DB commit blocks M89 Safe Update", async ({
  page,
}, info) => {
  const { storeId, productId } = await seedAuditStoreFixture();
  const revB = "b".repeat(40);
  const updatedProductName = "شاي المزرعة الأخضر المعدّل";

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "en");
  await page.route("**/api/healthz", (route) => route.fulfill({ json: { sha: revB } }));

  await page.goto(`/en/app/stores/${storeId}/products/${productId}`, { waitUntil: "networkidle" });
  const nameInput = page.locator("#product-name");
  await expect(nameInput).toBeVisible({ timeout: 20_000 });
  await nameInput.fill(updatedProductName);
  let postCount = 0;
  let serverStatus = 0;
  await page.route(`**/api/stores/${storeId}/products/${productId}`, async (route) => {
    if (route.request().method() === "POST") {
      postCount += 1;
      const res = await route.fetch();
      serverStatus = res.status();
      await route.abort("connectionreset");
      return;
    }
    await route.continue();
  });
  const reqDone = page.waitForEvent("requestfailed",(req) =>
    req.url().includes(`/api/stores/${storeId}/products/${productId}`) && req.method() === "POST",
  );
  await page.locator('form button[type="submit"]').first().click();
  await reqDone;
  await triggerResume(page);
  await expect(page.locator('[data-merchant-v2="m89-reopen-trigger"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  const sheet = page.locator('[data-merchant-v2="m89-update-sheet"]');
  await expect(sheet).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.screenshot({ path: info.outputPath("08b-repro1-product-edit-blocked.png") });

  const { db, close } = createDatabase(databaseUrl!);
  try {
    const [row] = await db
      .select({ name: products.name, revision: products.revision })
      .from(products)
      .where(eq(products.id, productId));
    expect(serverStatus).toBe(200);
    expect(postCount).toBe(1);
    expect(row?.name).toBe(updatedProductName);
    expect(row?.revision).toBe(1);
    writeFileSync(
      info.outputPath("08b-repro1-product-edit.json"),
      JSON.stringify({ serverStatus, postCount, dbRow: row, blockedM89: true }, null, 2),
    );
  } finally {
    await close();
  }
});

test("08A P1 REPRO 2: storefront-settings (useMerchantEditSave) lost response blocks M89 Safe Update", async ({
  page,
}, info) => {
  const { storeId } = await seedAuditStoreFixture();
  const revB = "b".repeat(40);
  const updatedStoreName = "Audit Store Updated Name";

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "en");
  await page.route("**/api/healthz", (route) => route.fulfill({ json: { sha: revB } }));

  await page.goto(`/en/app/stores/${storeId}/settings/storefront`, { waitUntil: "networkidle" });
  await page.locator("#store-name-en").fill(updatedStoreName);
  let postCount = 0;
  let serverStatus = 0;
  await page.route(`**/api/stores/${storeId}/settings`, async (route) => {
    if (route.request().method() === "POST") {
      postCount += 1;
      const res = await route.fetch();
      serverStatus = res.status();
      await route.abort("connectionreset");
      return;
    }
    await route.continue();
  });
  const reqDone = page.waitForEvent("requestfailed",(req) =>
    req.url().includes(`/api/stores/${storeId}/settings`) && req.method() === "POST",
  );
  await page.locator('form button[type="submit"]').first().click();
  await reqDone;
  await triggerResume(page);
  await expect(page.locator('[data-merchant-v2="m89-reopen-trigger"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  const sheet = page.locator('[data-merchant-v2="m89-update-sheet"]');
  await expect(sheet).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.screenshot({ path: info.outputPath("08b-repro2-settings-blocked.png") });

  const { db, close } = createDatabase(databaseUrl!);
  try {
    const [row] = await db.select({ nameEn: stores.nameEn }).from(stores).where(eq(stores.id, storeId));
    expect(serverStatus).toBe(200);
    expect(postCount).toBe(1);
    expect(row?.nameEn).toBe(updatedStoreName);
    writeFileSync(
      info.outputPath("08b-repro2-settings.json"),
      JSON.stringify({ serverStatus, postCount, dbRow: row, blockedM89: true }, null, 2),
    );
  } finally {
    await close();
  }
});

test("08A P1 REPRO 3: order decision hold survives same-store SPA navigation and shows recovery on return", async ({
  page,
}, info) => {
  const { storeId, orderId } = await seedAuditStoreFixture();
  const revB = "b".repeat(40);

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "en");
  await page.route("**/api/healthz", (route) => route.fulfill({ json: { sha: revB } }));

  await page.goto(`/en/app/stores/${storeId}/orders/${orderId}`, { waitUntil: "networkidle" });
  let postCount = 0;
  let serverStatus = 0;
  await page.route(`**/api/stores/${storeId}/orders/${orderId}/commands`, async (route) => {
    postCount += 1;
    const res = await route.fetch();
    serverStatus = res.status();
    await route.abort("connectionreset");
  });
  await page.locator('[data-merchant-v2="order-primary-cta"]').click();
  await expect(page.locator('[data-testid="order-outcome"]')).toBeVisible();
  await triggerResume(page);
  await expect(page.locator('[data-merchant-v2="m89-reopen-trigger"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // Navigate to Products inside the SAME store via SPA bottom nav link
  await page.locator(`nav a[href="/en/app/stores/${storeId}/products"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/products`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator('[data-merchant-v2="m89-reopen-trigger"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  const sheet = page.locator('[data-merchant-v2="m89-update-sheet"]');
  await expect(sheet).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.screenshot({ path: info.outputPath("08b-repro3-same-store-nav-held.png") });
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // Navigate BACK to Orders -> Order detail via SPA (same JS heap)
  await page.locator(`nav a[href="/en/app/stores/${storeId}/orders"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/orders`);
  await page.locator(`a[href*="/orders/${orderId}"]`).first().click();
  await page.waitForURL(`**/orders/${orderId}`);
  await expect(page.locator('[data-testid="order-outcome"]')).toBeVisible();

  // Return showed order-outcome immediately. If RSC already loaded the updated
  // decisionState (changed === true), "Continue" is shown directly; otherwise
  // click "Check order status" first.
  const checkBtn = page.locator('[data-merchant-v2="order-outcome-check"]');
  const cont = page.locator('[data-merchant-v2="order-outcome-continue"]');
  if (await checkBtn.isVisible()) {
    await checkBtn.click();
  }
  await expect(cont).toBeVisible({ timeout: 15_000 });
  await cont.click();
  await expect(page.locator('[data-testid="order-outcome"]')).toHaveCount(0);

  // Now M89 Safe Update Confirm is re-enabled!
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeEnabled();
  await page.screenshot({ path: info.outputPath("08b-repro3-resolved-m89-enabled.png") });

  expect(serverStatus).toBe(200);
  expect(postCount).toBe(1);
  const { db, close } = createDatabase(databaseUrl!);
  try {
    const [orderRow] = await db
      .select({ revision: orders.revision, fulfillmentStatus: orders.fulfillmentStatus })
      .from(orders)
      .where(eq(orders.id, orderId));
    expect(orderRow?.revision).toBe(1);
    writeFileSync(
      info.outputPath("08b-repro3-same-store-unmount.json"),
      JSON.stringify({ serverStatus, postCount, dbRow: orderRow, heldAfterSameStoreNav: true, resolvedAndEnabled: true }, null, 2),
    );
  } finally {
    await close();
  }
});
