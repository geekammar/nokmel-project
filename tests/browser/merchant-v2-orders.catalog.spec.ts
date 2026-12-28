import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  categories,
  manualPaymentEvidence,
  manualPaymentEvidenceBlobs,
  orderLines,
  orders,
  products,
  productSkus,
  stores,
} from "../../src/db/schema";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { createOrderStore } from "./fixtures/merchant-order-store";
import {
  measureContrast,
  settleMerchantTheme,
  type ContrastMeasurement,
} from "./fixtures/merchant-v2-visual";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for order browser tests.");
test.describe.configure({ timeout: 420_000 });

function ordersDb() {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error("E2E_DATABASE_URL is required.");
  return createDatabase(url);
}

async function signIn(page: Page, locale: "ar" | "en", merchant = "d") {
  await page.goto(`/${locale}/login`);
  const token = (await page.context().cookies()).find((cookie) => cookie.name === PREAUTH_COOKIE)?.value;
  if (!token) throw new Error("Missing pre-authentication cookie.");
  const response = await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token },
    data: {
      email: `merchant-${merchant}@example.test`,
      password: process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple",
      locale,
    },
  });
  expect(response.status()).toBe(200);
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

async function sample(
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

async function seedOrdersFixture() {
  const storeId = await createOrderStore("active", [
    { orderNumber: "M28-COD-NEW", paymentMethod: "cod", paymentStatus: "cod_pending", fulfillmentMethod: "delivery", customerName: "سارة أحمد" },
    { orderNumber: "M29-ACCEPTED", paymentMethod: "cod", paymentStatus: "cod_pending", fulfillmentMethod: "delivery", customerName: "أحمد علي" },
    { orderNumber: "M30-PREP-DEL", paymentMethod: "cod", paymentStatus: "cod_pending", fulfillmentMethod: "delivery", customerName: "منى حسن" },
    { orderNumber: "M30-PREP-PKP", paymentMethod: "manual_wallet", paymentStatus: "wallet_verified", fulfillmentMethod: "pickup", customerName: "كريم محمد" },
    { orderNumber: "M31-SHIPPED", paymentMethod: "cod", paymentStatus: "cod_pending", fulfillmentMethod: "delivery", customerName: "ريم خالد" },
    { orderNumber: "M31-PKP-RDY", paymentMethod: "manual_wallet", paymentStatus: "wallet_verified", fulfillmentMethod: "pickup", customerName: "طارق نبيل" },
    { orderNumber: "M32-COD-DLV", paymentMethod: "cod", paymentStatus: "cod_pending", fulfillmentMethod: "delivery", customerName: "عمر سعيد" },
    { orderNumber: "M33-WALLET", paymentMethod: "manual_wallet", paymentStatus: "wallet_under_review", fulfillmentMethod: "delivery", customerName: "ندى طارق — اسم عميل طويل جدًا للتحقق من عدم الفيضان" },
    { orderNumber: "M36-CANCEL", paymentMethod: "cod", paymentStatus: "cod_cancelled", fulfillmentMethod: "delivery", customerName: "مازن فؤاد" },
    { orderNumber: "M36-REFUND", paymentMethod: "manual_wallet", paymentStatus: "wallet_refund_due", fulfillmentMethod: "delivery", customerName: "هبة سامي" },
    { orderNumber: "M36-DONE", paymentMethod: "cod", paymentStatus: "cod_collected", fulfillmentMethod: "delivery", customerName: "يوسف محمود" },
  ]);

  const { db, close } = ordersDb();
  try {
    return await db.transaction(async (tx) => {
      const [store] = await tx.select().from(stores).where(eq(stores.id, storeId));
      await tx.update(stores).set({ orderIntakeEnabled: false }).where(eq(stores.id, storeId));

      const [category] = await tx.insert(categories).values({
        storeId, slug: "v2-orders", nameAr: "قسم تجريبي", nameEn: "Fixture category",
      }).returning();
      const [product] = await tx.insert(products).values({
        storeId, categoryId: category.id, createdBy: store.createdBy, slug: "v2-item",
        nameAr: "قميص قطن أصلي", nameEn: "Original Cotton Shirt",
      }).returning();
      const [sku] = await tx.insert(productSkus).values({
        storeId, productId: product.id, code: "MV2-SKU", priceMinor: 10000,
      }).returning();

      const rows = await tx.select().from(orders).where(eq(orders.storeId, storeId));
      const byNum = new Map(rows.map((r) => [r.orderNumber, r]));

      for (const order of rows) {
        await tx.insert(orderLines).values({
          storeId, orderId: order.id, skuId: sku.id, productId: product.id,
          skuCode: "MV2-SKU", nameAr: "قميص قطن أصلي", nameEn: "Original Cotton Shirt",
          quantity: 1, unitPriceMinor: 10000, lineTotalMinor: 10000,
        });
      }

      const patchOrder = async (num: string, set: Partial<typeof orders.$inferInsert>) => {
        const ord = byNum.get(num)!;
        await tx.update(orders).set({ inventoryTracking: true, ...set }).where(eq(orders.id, ord.id));
        return ord.id;
      };

      const m28 = await patchOrder("M28-COD-NEW", { addressText: "10 شارع التحرير، القاهرة" });
      const m29 = await patchOrder("M29-ACCEPTED", { fulfillmentStatus: "accepted", addressText: "15 شارع النيل، الجيزة" });
      const m30Del = await patchOrder("M30-PREP-DEL", { fulfillmentStatus: "preparing", addressText: "22 مدينة نصر، القاهرة" });
      const m30Pkp = await patchOrder("M30-PREP-PKP", {
        fulfillmentStatus: "preparing",
        pickupInstructionsAr: "الاستلام من الفرع الرئيسي — الدور الأول",
        pickupInstructionsEn: "Pickup from main branch — 1st floor",
      });
      const m31 = await patchOrder("M31-SHIPPED", {
        fulfillmentStatus: "shipped",
        carrier: "شركة توصيل محلية",
        trackingNumber: "TRK-2026-009-LONG-REF",
        addressText: "8 المعادي، القاهرة",
      });
      const m31PkpReady = await patchOrder("M31-PKP-RDY", {
        fulfillmentStatus: "ready_for_pickup",
        pickupInstructionsAr: "جاهز للاستلام في الفرع الرئيسي",
        pickupInstructionsEn: "Ready for pickup at main branch",
      });
      const m32 = await patchOrder("M32-COD-DLV", { fulfillmentStatus: "delivered", addressText: "40 مصر الجديدة، القاهرة" });
      const m33 = await patchOrder("M33-WALLET", {
        paymentRecipientName: "متجر اختبار",
        paymentRecipientPhone: "01000000000",
        paymentExpiresAt: new Date(Date.now() + 86_400_000),
        addressText: "5 الزمالك، القاهرة",
      });
      const m36Cancel = await patchOrder("M36-CANCEL", {
        fulfillmentStatus: "cancelled",
        cancellationReason: "طلب العميل الإلغاء قبل الشحن",
        cancelledAt: new Date("2026-01-11T09:00:00.000Z"),
        addressText: "9 المهندسين، الجيزة",
      });
      const m36Refund = await patchOrder("M36-REFUND", {
        fulfillmentStatus: "returned",
        stockReturnedAt: new Date("2026-01-11T10:00:00.000Z"),
        addressText: "12 الدقي، الجيزة",
      });
      const m36Done = await patchOrder("M36-DONE", {
        fulfillmentStatus: "collected",
        addressText: "3 شبرا، القاهرة",
      });

      const walletOrd = byNum.get("M33-WALLET")!;
      const bytes = readFileSync("tests/fixtures/catalog-product.png");
      const [evidence] = await tx.insert(manualPaymentEvidence).values({
        storeId, orderId: walletOrd.id, buyerId: walletOrd.buyerId,
        kind: "screenshot", senderPhone: "01100000009", submissionKey: randomUUID(),
        submittedAt: new Date("2026-01-10T12:20:00.000Z"),
        contentType: "image/png", byteSize: bytes.length,
      }).returning();
      await tx.insert(manualPaymentEvidenceBlobs).values({ evidenceId: evidence.id, storeId, bytes });

      return {
        storeId,
        ids: { m28, m29, m30Del, m30Pkp, m31, m31PkpReady, m32, m33, m36Cancel, m36Refund, m36Done },
      };
    });
  } finally {
    await close();
  }
}

test("captures M27–M36 visual matrix, responsive sweep, dynamic system theme, contrast JSON and touch targets", async ({ page }, info) => {
  const contrastResults: ContrastMeasurement[] = [];
  const { storeId, ids } = await seedOrdersFixture();
  const widths = [320, 360, 390, 412, 1440] as const;

  const screenList: Array<{ key: string; id: string }> = [
    { key: "m28-new-cod", id: ids.m28 },
    { key: "m29-accepted", id: ids.m29 },
    { key: "m30-preparing-delivery", id: ids.m30Del },
    { key: "m30-preparing-pickup", id: ids.m30Pkp },
    { key: "m31-shipped", id: ids.m31 },
    { key: "m31-pickup-ready", id: ids.m31PkpReady },
    { key: "m32-delivered-cod", id: ids.m32 },
    { key: "m33-wallet-review", id: ids.m33 },
    { key: "m36-cancelled", id: ids.m36Cancel },
    { key: "m36-refund-due", id: ids.m36Refund },
    { key: "m36-completed", id: ids.m36Done },
  ];

  const responsiveChecks: Array<{ screen: string; locale: string; width: number; height: number; scrollWidth: number; ok: boolean }> = [];

  for (const locale of ["ar", "en"] as const) {
    await signIn(page, locale);
    const ordersBase = `/${locale}/app/stores/${storeId}/orders`;

    // M27: Orders List (active + paused intake notice visible, >= 2 cards visible at 390x844)
    await page.goto(ordersBase);
    await expect(page.locator('[data-merchant-v2="m27-orders-list"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="orders-paused-notice"]')).toBeVisible();
    await expectTouchTargets(page, '[data-merchant-v2="orders-filter-bar"] a, [data-merchant-v2="order-open-cta"]');

    // Verify >= 2 order cards intersect initial 390x844 viewport (compact M27 acceptance)
    await page.setViewportSize({ width: 390, height: 844 });
    const visibleCardsCount = await page.locator('[data-merchant-v2="order-card"]').evaluateAll((cards) => {
      const nav = document.querySelector('[data-merchant-v2="nav"]');
      const limit = nav ? nav.getBoundingClientRect().top : window.innerHeight;
      return cards.filter((c) => {
        const r = c.getBoundingClientRect();
        return r.top < limit && r.bottom > 0;
      }).length;
    });
    expect(visibleCardsCount, `visible order cards in 390x844 (${locale})`).toBeGreaterThanOrEqual(2);

    for (const vp of [
      { width: 320, height: 640 },
      { width: 360, height: 560 },
      { width: 390, height: 844 },
      { width: 412, height: 915 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      const sw = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(sw).toBeLessThanOrEqual(vp.width);
      responsiveChecks.push({ screen: "m27", locale, width: vp.width, height: vp.height, scrollWidth: sw, ok: sw <= vp.width });
      if (vp.width === 390 || vp.width === 360 || vp.width === 1440) {
        await capture(page, info, "m27-orders-list", locale, "light", vp.width, vp.height);
        await capture(page, info, "m27-orders-list", locale, "dark", vp.width, vp.height);
      }
      if (vp.width === 390) {
        for (const theme of ["light", "dark"] as const) {
          await settleMerchantTheme(page, theme);
          await sample(page, contrastResults, "h1", { label: "m27 heading", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="orders-filter-all"]', { label: "m27 active filter tab", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="orders-filter-attention"]', { label: "m27 inactive filter tab", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, ".order-card .badge-payment", { label: "m27 payment badge", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="order-open-cta"]', { label: "m27 card open link", theme, locale, viewport: "390x844", required: 4.5 });
        }
      }
    }

    // M28–M33 & M36 detail screens across ALL widths (320/360/390/412/1440) + short heights 560/640
    for (const screen of screenList) {
      await page.goto(`${ordersBase}/${screen.id}`);
      await expect(page.locator("h1")).toBeVisible();

      for (const width of widths) {
        const height = width === 360 ? 560 : width === 320 ? 640 : width === 1440 ? 900 : 844;
        await page.setViewportSize({ width, height });
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw, `${screen.key} ${locale} ${width}x${height}`).toBeLessThanOrEqual(width);
        responsiveChecks.push({ screen: screen.key, locale, width, height, scrollWidth: sw, ok: sw <= width });
      }

      // Verify primary action (if present) is reachable at short height 360x560
      const primary = page.locator('[data-merchant-v2="order-primary-cta"]');
      if (await primary.count()) {
        await page.setViewportSize({ width: 360, height: 560 });
        await primary.scrollIntoViewIfNeeded();
        await expect(primary).toBeVisible();
      }

      await capture(page, info, screen.key, locale, "light", 390, 844);
      await capture(page, info, screen.key, locale, "dark", 390, 844);

      if (screen.key === "m32-delivered-cod") {
        for (const theme of ["light", "dark"] as const) {
          await settleMerchantTheme(page, theme);
          await sample(page, contrastResults, '[data-merchant-v2="order-detail-payment-status"] > span', { label: "m32 cod_pending badge", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="order-primary-cta"]', { label: "m32 collect cod cta", theme, locale, viewport: "390x844", required: 4.5 });
        }
      }
      if (screen.key === "m33-wallet-review") {
        // Offline disables review button without losing form text
        await page.context().setOffline(true);
        const reasonInput = page.locator(".payment-review textarea");
        await reasonInput.fill("Offline note kept");
        await expect(page.locator('[data-merchant-v2="m33-verify-button"]')).toBeDisabled();
        await page.context().setOffline(false);
        await expect(reasonInput).toHaveValue("Offline note kept");
        await reasonInput.fill("");

        for (const theme of ["light", "dark"] as const) {
          await settleMerchantTheme(page, theme);
          await sample(page, contrastResults, '[data-merchant-v2="order-detail-payment-status"] > span', { label: "m33 under_review badge", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="m33-verify-button"]', { label: "m33 verify button", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="m33-open-reject-sheet"]', { label: "m33 open reject sheet", theme, locale, viewport: "390x844", required: 4.5 });
        }
        await page.locator('[data-merchant-v2="m33-open-reject-sheet"]').click();
        await expect(page.locator('[data-merchant-v2="m34-reject-sheet"]')).toBeVisible();
        await expectTouchTargets(page, '[data-merchant-v2="m34-confirm-reject"], [data-merchant-v2="m34-cancel-reject"]');
        for (const width of [320, 360, 412] as const) {
          await page.setViewportSize({ width, height: 640 });
          await expectNoOverflow(page, width);
        }
        for (const theme of ["light", "dark"] as const) {
          await capture(page, info, "m34-reject-sheet", locale, theme, 390, 844);
          await sample(page, contrastResults, '[data-merchant-v2="m34-confirm-reject"]', { label: "m34 confirm reject btn", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="m34-cancel-reject"]', { label: "m34 cancel reject btn", theme, locale, viewport: "390x844", required: 4.5 });
        }
        await page.locator('[data-merchant-v2="m34-cancel-reject"]').click();
        await expect(page.locator('[data-merchant-v2="m34-reject-sheet"]')).toBeHidden();
      }
      if (screen.key === "m28-new-cod") {
        await page.locator("details summary").filter({ hasText: locale === "ar" ? "إجراءات أخرى للطلب" : "More order actions" }).click();
        await page.locator('[data-merchant-v2="order-open-cancel-sheet"]').click();
        await expect(page.locator('[data-merchant-v2="m35-cancel-sheet"]')).toBeVisible();
        await expectTouchTargets(page, '[data-merchant-v2="m35-confirm-cancel"], [data-merchant-v2="m35-dismiss-cancel"]');
        for (const width of [320, 360, 412] as const) {
          await page.setViewportSize({ width, height: 640 });
          await expectNoOverflow(page, width);
        }
        for (const theme of ["light", "dark"] as const) {
          await capture(page, info, "m35-cancel-sheet", locale, theme, 390, 844);
          await sample(page, contrastResults, '[data-merchant-v2="m35-confirm-cancel"]', { label: "m35 confirm cancel btn", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="m35-dismiss-cancel"]', { label: "m35 dismiss cancel btn", theme, locale, viewport: "390x844", required: 4.5 });
        }
        await page.locator('[data-merchant-v2="m35-dismiss-cancel"]').click();
        await expect(page.locator('[data-merchant-v2="m35-cancel-sheet"]')).toBeHidden();
      }
      if (screen.key === "m36-refund-due") {
        for (const theme of ["light", "dark"] as const) {
          await settleMerchantTheme(page, theme);
          await sample(page, contrastResults, '[data-merchant-v2="order-detail-payment-status"] > span', { label: "m36 refund_due badge", theme, locale, viewport: "390x844", required: 4.5 });
        }
      }
    }

    // Dynamic System Theme verification: toggle OS preference between dark and light under `system` mode!
    if (locale === "ar") {
      await page.goto(ordersBase);
      // Clear any forced theme override so document follows system color scheme.
      await page.evaluate(() => {
        document.documentElement.removeAttribute("data-merchant-appearance");
        try { localStorage.removeItem("nokmel:merchant-appearance"); } catch {}
      });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.waitForTimeout(150);
      const darkBg = await page.evaluate(() => getComputedStyle(document.querySelector('[data-merchant-v2="m27-orders-list"]')!).color);
      await page.emulateMedia({ colorScheme: "light" });
      await page.waitForTimeout(150);
      const lightBg = await page.evaluate(() => getComputedStyle(document.querySelector('[data-merchant-v2="m27-orders-list"]')!).color);
      expect(darkBg, "system theme computed color must change between dark and light").not.toBe(lightBg);

      await page.emulateMedia({ colorScheme: "dark" });
      await page.setViewportSize({ width: 390, height: 844 });
      await expectNoOverflow(page, 390);
      await page.screenshot({
        path: info.outputPath("m27-system-dark-ar-390x844.png"),
        animations: "disabled",
      });
      await page.emulateMedia({ colorScheme: "light" });
      await page.screenshot({
        path: info.outputPath("m27-system-light-ar-390x844.png"),
        animations: "disabled",
      });
    }
  }

  expect(contrastResults.length).toBeGreaterThanOrEqual(60);
  expect(contrastResults.every((c) => c.pass)).toBe(true);
  writeFileSync(info.outputPath("merchant-v2-orders-contrast.json"), JSON.stringify(contrastResults, null, 2));
  writeFileSync(info.outputPath("merchant-v2-orders-responsive.json"), JSON.stringify(responsiveChecks, null, 2));
});
