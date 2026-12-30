import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { eq, inArray } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  categories,
  inventory,
  memberships,
  products,
  productSkus,
  stores,
} from "../../src/db/schema";
import { createOrderStore } from "./fixtures/merchant-order-store";
import { merchantLanding } from "./fixtures/merchant-landing";
import { settleMerchantTheme } from "./fixtures/merchant-v2-visual";

const databaseUrl = process.env.E2E_DATABASE_URL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";
const createdStoreIds: string[] = [];

// 1x1 valid PNG bytes (used strictly for isolated media upload tests).
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for Merchant V2 08B-R1 closure tests.");
test.describe.configure({ timeout: 240_000 });

async function signIn(page: Page, locale: "ar" | "en", email = "merchant-d@example.test") {
  await page.goto(`/${locale}/login`);
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(password);
  await page.locator('[data-merchant-v2="login-submit"]').click();
  await expect(page).toHaveURL(merchantLanding(locale));
}

async function seedCatalogStore(nameEn = "R1 Closure Store") {
  const storeId = await createOrderStore("active", []);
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
          supportPhone: "+201000000088",
          greetingAr: "أهلاً",
          greetingEn: "Welcome",
        })
        .where(eq(stores.id, storeId))
        .returning();

      const [category] = await tx
        .insert(categories)
        .values({
          storeId,
          slug: `r1-cat-${randomUUID().slice(0, 6)}`,
          nameAr: "الشاي",
          nameEn: "Tea",
        })
        .returning();

      const [product] = await tx
        .insert(products)
        .values({
          storeId,
          categoryId: category.id,
          createdBy: store.createdBy,
          slug: `r1-prod-${randomUUID().slice(0, 6)}`,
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
          code: `R1-SKU-${randomUUID().slice(0, 6)}`,
          priceMinor: 7500,
        })
        .returning();

      await tx.insert(inventory).values({ skuId: sku.id, storeId, onHand: 12 });
      return { storeId, productId: product.id, categoryId: category.id };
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
    await db.delete(memberships).where(inArray(memberships.storeId, createdStoreIds));
  } finally {
    await close();
  }
});

test("08B-R1 FIX 01: cover upload lost response survives SPA nav and discard clears hold completely (no orphan)", async ({
  page,
}, info) => {
  const { storeId } = await seedCatalogStore("CoverOrphanStore");
  const revB = "f".repeat(40);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "en");
  await page.route("**/api/healthz", (route) => route.fulfill({ json: { sha: revB } }));

  await page.goto(`/en/app/stores/${storeId}/settings/storefront`, { waitUntil: "networkidle" });
  const fileInput = page.locator('[data-merchant-v2="m47-cover-field"] input[type="file"]');
  const canUpload = await fileInput.isEnabled();
  if (!canUpload) {
    test.info().annotations.push({
      type: "note",
      description: "Media storage disabled in this CI env; validating simulated lost-response path skipped.",
    });
    return;
  }

  let postCount = 0;
  let serverStatus = 0;
  await page.route(`**/api/stores/${storeId}/media`, async (route) => {
    if (route.request().method() === "POST") {
      postCount += 1;
      const res = await route.fetch();
      serverStatus = res.status();
      await route.abort("connectionreset");
      return;
    }
    await route.continue();
  });

  const failedReq = page.waitForEvent("requestfailed", (req) =>
    req.url().includes(`/api/stores/${storeId}/media`) && req.method() === "POST",
  );
  await fileInput.setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: TINY_PNG });
  await failedReq;

  await expect(page.locator('[data-merchant-v2="m47-upload-uncertain"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m47-discard-upload"]')).toBeVisible();
  await triggerResume(page);
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // Navigate away to Products (same store) -> M89 must STILL be blocked.
  await page.locator(`nav a[href="/en/app/stores/${storeId}/products"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/products`);
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // Return to Storefront settings -> discard button MUST still be visible and clear the exact hold!
  await page.locator(`nav a[href="/en/app/stores/${storeId}/settings"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/settings`);
  await page.locator(`a[href="/en/app/stores/${storeId}/settings/storefront"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/settings/storefront`);
  await expect(page.locator('[data-merchant-v2="m47-discard-upload"]')).toBeVisible();
  await page.screenshot({ path: info.outputPath("08b-r1-fix01-cover-returning-notice.png") });
  await page.locator('[data-merchant-v2="m47-discard-upload"]').click();
  await expect(page.locator('[data-merchant-v2="m47-upload-uncertain"]')).toHaveCount(0);

  // Zero orphaned holds: M89 confirm is now re-enabled!
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeEnabled();
  await page.screenshot({ path: info.outputPath("08b-r1-fix01-cover-discarded-m89-enabled.png") });

  writeFileSync(
    info.outputPath("08b-r1-fix01-cover-orphan.json"),
    JSON.stringify({ serverStatus, postCount, heldAfterSpaNav: true, clearedOnDiscard: true, orphanHolds: 0 }, null, 2),
  );
});

test("08B-R1 FIX 02: returning product-edit & storefront-settings & malformed receipt all resolve cleanly with zero orphans", async ({
  page,
}, info) => {
  const { storeId, productId } = await seedCatalogStore("ResolvePathStore");
  const revB = "b".repeat(40);
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, "en");
  await page.route("**/api/healthz", (route) => route.fulfill({ json: { sha: revB } }));

  // A: Product edit lost response -> navigate away -> return -> abandon -> M89 re-enabled
  await page.goto(`/en/app/stores/${storeId}/products/${productId}`, { waitUntil: "networkidle" });
  await page.locator("#product-name").fill("R1 Edited Product");
  let prodPosts = 0;
  await page.route(`**/api/stores/${storeId}/products/${productId}`, async (route) => {
    if (route.request().method() === "POST") {
      prodPosts += 1;
      await route.fetch();
      await route.abort("connectionreset");
      return;
    }
    await route.continue();
  });
  const prodFail = page.waitForEvent("requestfailed", (req) =>
    req.url().includes(`/api/stores/${storeId}/products/${productId}`) && req.method() === "POST",
  );
  await page.locator('form button[type="submit"]').first().click();
  await prodFail;

  // B: Storefront settings lost response (create a second independent hold!)
  await page.locator(`nav a[href="/en/app/stores/${storeId}/settings"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/settings`);
  await page.locator(`a[href="/en/app/stores/${storeId}/settings/storefront"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/settings/storefront`);
  await page.locator("#store-name-en").fill("R1 Settings Updated");
  let settingsPosts = 0;
  await page.route(`**/api/stores/${storeId}/settings`, async (route) => {
    if (route.request().method() === "POST") {
      settingsPosts += 1;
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

  await triggerResume(page);
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // Return to product-edit -> dismiss product-edit hold ONLY -> M89 MUST stay blocked (settings hold still active!)
  await page.locator(`nav a[href="/en/app/stores/${storeId}/products"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/products`);
  await page.locator(`a[href*="/products/${productId}"]`).first().click();
  await page.waitForURL(`**/products/${productId}`);
  await expect(page.locator('[data-merchant-v2="product-recovery-abandon"]')).toBeVisible();
  await page.screenshot({ path: info.outputPath("08b-r1-fix02-product-return-abandon.png") });
  await page.locator('[data-merchant-v2="product-recovery-abandon"]').click();
  await expect(page.locator('[data-merchant-v2="product-recovery-abandon"]')).toHaveCount(0);

  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // Return to storefront-settings -> dismiss settings hold -> NOW M89 MUST be re-enabled!
  await page.locator(`nav a[href="/en/app/stores/${storeId}/settings"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/settings`);
  await page.locator(`a[href="/en/app/stores/${storeId}/settings/storefront"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/settings/storefront`);
  await expect(page.locator('[data-merchant-v2="edit-recovery-dismiss"]')).toBeVisible();
  await page.screenshot({ path: info.outputPath("08b-r1-fix02-settings-return-dismiss.png") });
  await page.locator('[data-merchant-v2="edit-recovery-dismiss"]').click();

  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toHaveCount(0);
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeEnabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();

  // C: Malformed HTTP 200 receipt on product edit MUST block M89 AND resolve via abandon
  await page.unroute(`**/api/stores/${storeId}/products/${productId}`).catch(() => null);
  await page.locator(`nav a[href="/en/app/stores/${storeId}/products"]`).first().click();
  await page.waitForURL(`**/en/app/stores/${storeId}/products`);
  await page.locator(`a[href*="/products/${productId}"]`).first().click();
  await page.waitForURL(`**/products/${productId}`);
  await page.route(`**/api/stores/${storeId}/products/${productId}`, async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ product: { id: "wrong-id", revision: 999 } }),
      });
      return;
    }
    await route.continue();
  });
  await page.locator("#product-name").fill("Malformed Receipt Test");
  const malWait = page.waitForResponse(
    (res) => res.url().includes(`/api/stores/${storeId}/products/${productId}`) && res.request().method() === "POST",
  );
  await page.locator('form button[type="submit"]').first().click();
  await malWait;
  await expect(page.locator('[data-merchant-v2="product-recovery-abandon"]')).toBeVisible();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-uncertain-warning"]')).toBeVisible();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeDisabled();
  await page.locator('[data-merchant-v2="m89-cancel-reopen"]').click();
  await page.locator('[data-merchant-v2="product-recovery-abandon"]').click();
  await page.locator('[data-merchant-v2="m89-reopen-trigger"]').click();
  await expect(page.locator('[data-merchant-v2="m89-confirm-reopen"]')).toBeEnabled();

  expect(prodPosts).toBe(1);
  expect(settingsPosts).toBe(1);
  writeFileSync(
    info.outputPath("08b-r1-fix02-resolution-paths.json"),
    JSON.stringify({ prodPosts, settingsPosts, productReturnResolved: true, settingsReturnResolved: true, malformedReceiptBlockedAndResolved: true }, null, 2),
  );
});

test("08B-R1 P3: M17 EN/AR availability badge fits cleanly with zero clipping across 320/360/390/412px Light & Dark", async ({
  page,
}, info) => {
  const { storeId } = await seedCatalogStore("BadgePolishStore");
  await signIn(page, "en");

  const checks: Array<{ locale: string; theme: string; viewport: string; overflow: boolean; badgeClipped: boolean }> = [];
  for (const locale of ["ar", "en"] as const) {
    await page.goto(`/${locale}/app/stores/${storeId}/products`, { waitUntil: "networkidle" });
    for (const theme of ["light", "dark"] as const) {
      await settleMerchantTheme(page, theme);
      for (const width of [320, 360, 390, 412]) {
        const height = width === 360 ? 560 : width === 320 ? 640 : width === 390 ? 844 : 915;
        await page.setViewportSize({ width, height });
        const result = await page.evaluate(() => {
          const overflow = document.documentElement.scrollWidth > window.innerWidth;
          const card = document.querySelector<HTMLElement>(".product-list-item");
          const cardRect = card?.getBoundingClientRect();
          let badgeClipped = false;
          if (card && cardRect) {
            for (const badge of card.querySelectorAll<HTMLElement>("span")) {
              const txt = badge.innerText || "";
              if (/Listed|معروض للبيع/.test(txt)) {
                const br = badge.getBoundingClientRect();
                if (br.right > cardRect.right + 1 || br.left < cardRect.left - 1) {
                  badgeClipped = true;
                }
              }
            }
          }
          return { overflow, badgeClipped };
        });
        checks.push({ locale, theme, viewport: `${width}x${height}`, ...result });
        expect(result.overflow, `horizontal overflow on M17 ${locale} ${theme} ${width}`).toBe(false);
        expect(result.badgeClipped, `availability badge clipped on M17 ${locale} ${theme} ${width}`).toBe(false);
        if ((width === 390 && (theme === "light" || locale === "en")) || (locale === "en" && theme === "light" && width === 320)) {
          await page.screenshot({ path: info.outputPath(`08b-r1-m17-badge-${locale}-${width}x${height}-${theme}.png`) });
        }
      }
    }
  }
  writeFileSync(info.outputPath("08b-r1-m17-badge-checks.json"), JSON.stringify(checks, null, 2));
});
