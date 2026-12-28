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
    { orderNumber: "M32-COD-DLV", paymentMethod: "cod", paymentStatus: "cod_pending", fulfillmentMethod: "delivery", customerName: "عمر سعيد" },
    { orderNumber: "M33-WALLET", paymentMethod: "manual_wallet", paymentStatus: "wallet_under_review", fulfillmentMethod: "delivery", customerName: "ندى طارق" },
    { orderNumber: "M36-REFUND", paymentMethod: "manual_wallet", paymentStatus: "wallet_refund_due", fulfillmentMethod: "delivery", customerName: "هبة سامي" },
    { orderNumber: "M36-DONE", paymentMethod: "cod", paymentStatus: "cod_collected", fulfillmentMethod: "delivery", customerName: "يوسف محمود" },
  ]);

  const { db, close } = ordersDb();
  try {
    return await db.transaction(async (tx) => {
      const [store] = await tx.select().from(stores).where(eq(stores.id, storeId));
      // Keep store active with order intake paused to verify existing orders remain operable.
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
        trackingNumber: "TRK-2026-009",
        addressText: "8 المعادي، القاهرة",
      });
      const m32 = await patchOrder("M32-COD-DLV", { fulfillmentStatus: "delivered", addressText: "40 مصر الجديدة، القاهرة" });
      const m33 = await patchOrder("M33-WALLET", {
        paymentRecipientName: "متجر اختبار",
        paymentRecipientPhone: "01000000000",
        paymentExpiresAt: new Date(Date.now() + 86_400_000),
        addressText: "5 الزمالك، القاهرة",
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

      return { storeId, ids: { m28, m29, m30Del, m30Pkp, m31, m32, m33, m36Refund, m36Done } };
    });
  } finally {
    await close();
  }
}

test("captures M27–M36 visual matrix, contrast JSON, touch targets, sheets and recovery", async ({ page }, info) => {
  const contrastResults: ContrastMeasurement[] = [];
  const { storeId, ids } = await seedOrdersFixture();

  const screenList: Array<{ key: string; id: string }> = [
    { key: "m28-new-cod", id: ids.m28 },
    { key: "m29-accepted", id: ids.m29 },
    { key: "m30-preparing-delivery", id: ids.m30Del },
    { key: "m30-preparing-pickup", id: ids.m30Pkp },
    { key: "m31-shipped", id: ids.m31 },
    { key: "m32-delivered-cod", id: ids.m32 },
    { key: "m33-wallet-review", id: ids.m33 },
    { key: "m36-refund-due", id: ids.m36Refund },
    { key: "m36-completed", id: ids.m36Done },
  ];

  for (const locale of ["ar", "en"] as const) {
    await signIn(page, locale);
    const ordersBase = `/${locale}/app/stores/${storeId}/orders`;

    // M27: Orders List (active + paused intake notice visible, orders remain operable!)
    await page.goto(ordersBase);
    await expect(page.locator('[data-merchant-v2="m27-orders-list"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="orders-paused-notice"]')).toBeVisible();
    await expectTouchTargets(page, '[data-merchant-v2="orders-filter-bar"] a, [data-merchant-v2="order-open-cta"]');

    for (const vp of [
      { width: 320, height: 640 },
      { width: 360, height: 560 },
      { width: 390, height: 844 },
      { width: 412, height: 915 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await expectNoOverflow(page, vp.width);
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
          await sample(page, contrastResults, '[data-merchant-v2="order-open-cta"]', { label: "m27 card open cta", theme, locale, viewport: "390x844", required: 4.5 });
        }
      }
    }

    // M28–M33 & M36 detail screens across AR/EN × Light/Dark
    for (const screen of screenList) {
      await page.goto(`${ordersBase}/${screen.id}`);
      await expect(page.locator("h1")).toBeVisible();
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
        for (const theme of ["light", "dark"] as const) {
          await settleMerchantTheme(page, theme);
          await sample(page, contrastResults, '[data-merchant-v2="order-detail-payment-status"] > span', { label: "m33 under_review badge", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="m33-verify-button"]', { label: "m33 verify button", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="m33-open-reject-sheet"]', { label: "m33 open reject sheet", theme, locale, viewport: "390x844", required: 4.5 });
        }
        // Open M34 Reject Transfer Confirmation sheet and measure contrast + capture
        await page.locator('[data-merchant-v2="m33-open-reject-sheet"]').click();
        await expect(page.locator('[data-merchant-v2="m34-reject-sheet"]')).toBeVisible();
        await expectTouchTargets(page, '[data-merchant-v2="m34-confirm-reject"], [data-merchant-v2="m34-cancel-reject"]');
        for (const theme of ["light", "dark"] as const) {
          await capture(page, info, "m34-reject-sheet", locale, theme, 390, 844);
          await sample(page, contrastResults, '[data-merchant-v2="m34-confirm-reject"]', { label: "m34 confirm reject btn", theme, locale, viewport: "390x844", required: 4.5 });
          await sample(page, contrastResults, '[data-merchant-v2="m34-cancel-reject"]', { label: "m34 cancel reject btn", theme, locale, viewport: "390x844", required: 4.5 });
        }
        await page.locator('[data-merchant-v2="m34-cancel-reject"]').click();
        await expect(page.locator('[data-merchant-v2="m34-reject-sheet"]')).toBeHidden();
      }
      if (screen.key === "m28-new-cod") {
        // Open M35 Cancel Order sheet and measure contrast + capture
        await page.locator("details summary").filter({ hasText: locale === "ar" ? "إجراءات أخرى للطلب" : "More order actions" }).click();
        await page.locator('[data-merchant-v2="order-open-cancel-sheet"]').click();
        await expect(page.locator('[data-merchant-v2="m35-cancel-sheet"]')).toBeVisible();
        await expectTouchTargets(page, '[data-merchant-v2="m35-confirm-cancel"], [data-merchant-v2="m35-dismiss-cancel"]');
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

    // M34 Inline error / unknown-outcome recovery check inside open sheet (AR only to keep runtime tight)
    if (locale === "ar") {
      await page.goto(`${ordersBase}/${ids.m33}`);
      await page.route("**/payment/review", async (route) => {
        await route.abort("failed");
      });
      await page.locator('[data-merchant-v2="m33-open-reject-sheet"]').click();
      const rejectSheet = page.locator('[data-merchant-v2="m34-reject-sheet"]');
      await expect(rejectSheet).toBeVisible();
      await rejectSheet.locator("textarea").fill("سبب رفض تجريبي لاختبار الاسترداد");
      await page.locator('[data-merchant-v2="m34-confirm-reject"]').click();
      await expect(rejectSheet.locator('[data-merchant-v2="order-outcome-in-sheet"]')).toBeVisible({ timeout: 15_000 });
      await capture(page, info, "m34-reject-recovery", "ar", "dark", 390, 844);
      await page.unroute("**/payment/review");

      // System color scheme sanity check on M27
      await page.goto(ordersBase);
      await page.emulateMedia({ colorScheme: "dark" });
      await page.setViewportSize({ width: 390, height: 844 });
      await expectNoOverflow(page, 390);
      await page.screenshot({
        path: info.outputPath("m27-system-dark-ar-390x844.png"),
        animations: "disabled",
      });
    }
  }

  writeFileSync(info.outputPath("merchant-v2-orders-contrast.json"), JSON.stringify(contrastResults, null, 2));
});
