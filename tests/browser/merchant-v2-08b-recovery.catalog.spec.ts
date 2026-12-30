import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  categories,
  inventory,
  manualWalletSettings,
  memberships,
  orderLines,
  orders,
  products,
  productSkus,
  stores,
} from "../../src/db/schema";
import { createOrderStore } from "./fixtures/merchant-order-store";
import { merchantLanding } from "./fixtures/merchant-landing";
import { settleMerchantTheme } from "./fixtures/merchant-v2-visual";

const databaseUrl = process.env.E2E_DATABASE_URL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for Merchant V2 08B recovery regressions.");
test.describe.configure({ timeout: 240_000 });

async function signIn(page: Page, locale: "ar" | "en", email = "merchant-d@example.test") {
  await page.goto(`/${locale}/login`);
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(password);
  await page.locator('[data-merchant-v2="login-submit"]').click();
  await expect(page).toHaveURL(merchantLanding(locale));
}

const createdStoreIds: string[] = [];

async function seedStoreWithOrder(nameEn = "Recovery Store") {
  const storeId = await createOrderStore("active", [
    {
      orderNumber: `REC-${randomUUID().slice(0, 6).toUpperCase()}`,
      paymentMethod: "cod",
      paymentStatus: "cod_pending",
      fulfillmentMethod: "delivery",
      customerName: "عميل الاسترداد",
    },
  ]);
  createdStoreIds.push(storeId);
  const { db, close } = createDatabase(databaseUrl!);
  try {
    return await db.transaction(async (tx) => {
      const [store] = await tx
        .update(stores)
        .set({
          nameEn,
          nameAr: `متجر ${nameEn}`,
          orderIntakeEnabled: false,
          supportPhone: "+201000000099",
          greetingAr: "أهلاً",
          greetingEn: "Welcome",
        })
        .where(eq(stores.id, storeId))
        .returning();

      const [category] = await tx
        .insert(categories)
        .values({
          storeId,
          slug: `rec-cat-${randomUUID().slice(0, 6)}`,
          nameAr: "عام",
          nameEn: "General",
        })
        .returning();

      const [product] = await tx
        .insert(products)
        .values({
          storeId,
          categoryId: category.id,
          createdBy: store.createdBy,
          slug: `rec-prod-${randomUUID().slice(0, 6)}`,
          nameAr: "منتج الاختبار",
          nameEn: "Test Product",
          name: "منتج الاختبار",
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
          code: `REC-SKU-${randomUUID().slice(0, 6)}`,
          priceMinor: 12000,
        })
        .returning();

      await tx.insert(inventory).values({ skuId: sku.id, storeId, onHand: 5 });

      const [order] = await tx.select().from(orders).where(eq(orders.storeId, storeId));
      await tx.insert(orderLines).values({
        storeId,
        orderId: order.id,
        skuId: sku.id,
        productId: product.id,
        skuCode: sku.code,
        nameAr: "منتج الاختبار",
        nameEn: "Test Product",
        quantity: 1,
        unitPriceMinor: 12000,
        lineTotalMinor: 12000,
      });
      await tx
        .update(orders)
        .set({ inventoryTracking: false, addressText: "123 شارع النيل" })
        .where(eq(orders.id, order.id));

      return { storeId, orderId: order.id, productId: product.id, nameEn };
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

test("08B recovery C: definite 400/403/409 errors do not hold M89 uncertain warning", async ({
  page,
}, info) => {
  const { storeId } = await seedStoreWithOrder("DefiniteErrStore");
  const revB = "c".repeat(40);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "en");
  await page.route("**/api/healthz", (route) => route.fulfill({ json: { sha: revB } }));

  const results: Array<{ status: number; uncertainWarningCount: number; confirmEnabled: boolean }> = [];
  for (const status of [400, 403, 409]) {
    await page.unroute(`**/api/stores/${storeId}/settings`).catch(() => null);
    await page.goto(`/en/app/stores/${storeId}/settings/storefront`, { waitUntil: "networkidle" });
    await page.locator("#store-name-en").fill(`Attempt ${status}`);
    await page.route(`**/api/stores/${storeId}/settings`, async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: status === 409 ? "stale_revision" : status === 403 ? "csrf_invalid" : "validation_error",
            },
          }),
        });
        return;
      }
      await route.continue();
    });
    const resWait = page.waitForResponse(
      (res) => res.url().includes(`/api/stores/${storeId}/settings`) && res.request().method() === "POST",
    );
    await page.locator('form button[type="submit"]').first().click();
    await resWait;
    await triggerResume(page);
    await expect(page.locator('[data-merchant-v2="m89-reopen-trigger"]')).toBeVisible();
    await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
    const uncertainCount = await page.locator('[data-merchant-v2="m89-uncertain-warning"]').count();
    const confirmEnabled = await page.locator('[data-merchant-v2="m89-confirm-reopen"]').isEnabled();
    await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();
    expect(uncertainCount, `definite HTTP ${status} must not register uncertain hold`).toBe(0);
    expect(confirmEnabled, `definite HTTP ${status} must keep M89 confirm enabled`).toBe(true);
    results.push({ status, uncertainWarningCount: uncertainCount, confirmEnabled });
  }
  writeFileSync(info.outputPath("08b-recovery-definite-errors.json"), JSON.stringify(results, null, 2));
});

test("08B recovery D/E/L: two independent holds, offline/reconnect zero auto-POST, resolve one keeps other blocked", async ({
  page,
}, info) => {
  const { storeId, orderId } = await seedStoreWithOrder("DualHoldStore");
  const revB = "d".repeat(40);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "en");
  await page.route("**/api/healthz", (route) => route.fulfill({ json: { sha: revB } }));

  // 1) Create uncertain hold #1 on Order decision
  let orderPostCount = 0;
  await page.goto(`/en/app/stores/${storeId}/orders/${orderId}`, { waitUntil: "networkidle" });
  await page.route(`**/api/stores/${storeId}/orders/${orderId}/commands`, async (route) => {
    orderPostCount += 1;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await page.locator('[data-merchant-v2="order-primary-cta"]').click();
  await expect(page.locator('[data-testid="order-outcome"]')).toBeVisible();

  // 2) Navigate within same store to Storefront settings and create uncertain hold #2
  await page.locator(`nav a[href="/en/app/stores/${storeId}/settings"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/settings`);
  await page.locator(`a[href="/en/app/stores/${storeId}/settings/storefront"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/settings/storefront`);
  await page.locator("#store-name-en").fill("Dual Hold Updated");

  let settingsPostCount = 0;
  await page.route(`**/api/stores/${storeId}/settings`, async (route) => {
    if (route.request().method() === "POST") {
      settingsPostCount += 1;
      await route.fetch();
      await route.abort("connectionreset");
      return;
    }
    await route.continue();
  });
  const settingsFail = page.waitForEvent("requestfailed", (req) =>
    req.url().includes(`/api/stores/${storeId}/settings`) && req.method() === "POST",
  );
  await page.locator('form button[type="submit"]').first().click();
  await settingsFail;

  // 3) Offline/reconnect must NOT auto-POST either mutation
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await page.context().setOffline(false);
  await triggerResume(page);
  expect(orderPostCount).toBe(1);
  expect(settingsPostCount).toBe(1);

  // 4) Both holds active -> M89 blocked
  await expect(page.locator('[data-merchant-v2="m89-reopen-trigger"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // 5) Navigate back to Order and resolve hold #1 -> hold #2 (settings) MUST STILL block M89!
  await page.locator(`nav a[href="/en/app/stores/${storeId}/orders"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/orders`);
  await page.locator(`a[href*="/orders/${orderId}"]`).first().click();
  await page.waitForURL(`**/orders/${orderId}`);
  const checkBtn = page.locator('[data-merchant-v2="order-outcome-check"]');
  const contBtn = page.locator('[data-merchant-v2="order-outcome-continue"]');
  if (await checkBtn.isVisible()) await checkBtn.click();
  await expect(contBtn).toBeVisible({ timeout: 15_000 });
  await contBtn.click();
  await expect(page.locator('[data-testid="order-outcome"]')).toHaveCount(0);

  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.screenshot({ path: info.outputPath("08b-dual-hold-one-resolved-still-blocked.png") });
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  writeFileSync(
    info.outputPath("08b-recovery-dual-hold.json"),
    JSON.stringify({ orderPostCount, settingsPostCount, oneResolvedOtherStillHeld: true, noAutoPostOnReconnect: true }, null, 2),
  );
});

test("08B recovery H/J: cross-store non-leaking warning & logout clears holds", async ({
  page,
}, info) => {
  const storeA = await seedStoreWithOrder("SecretStoreAlpha");
  const storeB = await seedStoreWithOrder("TargetStoreBeta");
  const revB = "e".repeat(40);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "en");
  await page.route("**/api/healthz", (route) => route.fulfill({ json: { sha: revB } }));

  // Create uncertain hold in Store A
  await page.goto(`/en/app/stores/${storeA.storeId}/orders/${storeA.orderId}`, { waitUntil: "networkidle" });
  await page.route(`**/api/stores/${storeA.storeId}/orders/${storeA.orderId}/commands`, async (route) => {
    await route.fetch();
    await route.abort("connectionreset");
  });
  await page.locator('[data-merchant-v2="order-primary-cta"]').click();
  await expect(page.locator('[data-testid="order-outcome"]')).toBeVisible();

  // Switch to Store B via SPA using the store switcher sheet
  await page.locator('[data-merchant-v2="store-switcher-trigger"]').click();
  await page.locator(`a[href="/en/app/stores/${storeB.storeId}"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeB.storeId}`);
  await triggerResume(page);

  await expect(page.locator('[data-merchant-v2="m89-reopen-trigger"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  const otherWarn = page.locator('[data-merchant-v2="m89-other-scope-warning"]');
  await expect(otherWarn).toBeVisible();
  const warnText = await otherWarn.innerText();
  // Must NOT leak Store A name or UUID
  expect(warnText).not.toContain(storeA.nameEn);
  expect(warnText).not.toContain(storeA.storeId);
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.screenshot({ path: info.outputPath("08b-cross-store-non-leaking-warning.png") });
  // Explicit ack enables confirm without leaking details
  await page.locator('[data-merchant-v2="m89-other-scope-ack"]').check();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeEnabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // Sign out -> sign back in -> stale hold must be cleared
  await page.locator('[data-merchant-v2="account-trigger"], button[aria-haspopup="dialog"]').first().click();
  await page.locator('[data-merchant-v2="sign-out"]').click();
  await expect(page).toHaveURL(/\/en\/login/);
  await signIn(page, "en");
  await page.goto(`/en/app/stores/${storeB.storeId}`, { waitUntil: "networkidle" });
  await triggerResume(page);
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-other-scope-warning"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeEnabled();

  writeFileSync(
    info.outputPath("08b-recovery-cross-store-logout.json"),
    JSON.stringify({ nonLeaking: true, ackRequired: true, clearedAfterLogout: true }, null, 2),
  );
});

test("08B P2/P3 visual checks: F-011 auth offline single notice & F-017 wallet incomplete full width", async ({
  page,
}, info) => {
  const { storeId } = await seedStoreWithOrder("WalletIncompleteStore");
  const { db, close } = createDatabase(databaseUrl!);
  try {
    await db
      .insert(manualWalletSettings)
      .values({
        storeId,
        enabled: true,
        recipientName: "",
        recipientPhone: "",
        expiryHours: 24,
        revision: 1,
      })
      .onConflictDoUpdate({
        target: manualWalletSettings.storeId,
        set: { enabled: true, recipientName: "", recipientPhone: "" },
      });
  } finally {
    await close();
  }

  // F-011: offline login shows exactly 1 offline alert
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ar/login", { waitUntil: "networkidle" });
  await page.context().setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event("offline")));
  await page.locator("#login-email").fill("merchant-d@example.test");
  await page.locator("#login-password").fill(password);
  await page.locator("#login-password").press("Enter");
  await expect(page.locator('[data-merchant-v2="auth-offline-notice"]')).toBeVisible();
  const errorBoxes = await page.locator("form .form-error").count();
  expect(errorBoxes, "offline login must not duplicate the offline banner as a form-error").toBe(0);
  await page.screenshot({ path: info.outputPath("08b-f011-auth-offline-ar-390x844.png") });
  await page.context().setOffline(false);

  // F-017: incomplete wallet readiness cell spans full width
  await signIn(page, "ar");
  await page.goto(`/ar/app/stores/${storeId}/settings/payments`, { waitUntil: "networkidle" });
  await settleMerchantTheme(page, "light");
  const gridCheck = await page.evaluate(() => {
    const grid = document.querySelector('[data-merchant-v2="m56-state-summary"]');
    const readiness = document.querySelector('[data-merchant-v2="m56-readiness-state"]')?.parentElement;
    if (!grid || !readiness) return null;
    const gb = grid.getBoundingClientRect();
    const rb = readiness.getBoundingClientRect();
    return {
      gridWidth: Math.round(gb.width),
      readinessWidth: Math.round(rb.width),
      spansFullWidth: rb.width >= gb.width - 4,
    };
  });
  expect(gridCheck?.spansFullWidth, "wallet incomplete readiness must span full stateGrid width").toBe(true);
  await page.screenshot({ path: info.outputPath("08b-f017-wallet-incomplete-ar-390x844-light.png") });
  writeFileSync(info.outputPath("08b-f011-f017-checks.json"), JSON.stringify({ errorBoxes, gridCheck }, null, 2));
});
