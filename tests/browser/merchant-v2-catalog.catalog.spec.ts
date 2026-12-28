import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import postgres from "postgres";
import { merchantLanding, openMerchantStore } from "./fixtures/merchant-landing";
import { measureContrast, settleMerchantTheme, type ContrastMeasurement } from "./fixtures/merchant-v2-visual";

async function withE2eDatabase<T>(run: (sql: ReturnType<typeof postgres>) => Promise<T>) {
  const url = process.env.E2E_DATABASE_URL;
  if (!url) throw new Error("E2E_DATABASE_URL is required.");
  const sql = postgres(url, { max: 1, prepare: false, ssl: false });
  try {
    return await run(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for catalog browser tests.");
test.describe.configure({ timeout: 360_000 });

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";
const viewports = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
] as const;

async function signIn(page: Page, locale: "ar" | "en", email = "merchant-a@example.test") {
  await page.goto(`/${locale}/login`);
  await page.getByLabel(locale === "ar" ? "البريد الإلكتروني" : "Email").fill(email);
  await page.getByLabel(locale === "ar" ? "كلمة المرور" : "Password").fill(password);
  await page.getByRole("button", { name: locale === "ar" ? "تسجيل الدخول" : "Sign in" }).click();
  await expect(page).toHaveURL(merchantLanding(locale));
}

async function openStore(page: Page, name: string, locale: "ar" | "en") {
  await openMerchantStore(page, name);
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
  return new URL(page.url()).pathname.split("/").at(-1)!;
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

async function captureScreen(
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

test("captures M17–M26 catalog screens, contrast metrics, touch targets and archive/inline flows", async ({ page }, info) => {
  const contrastResults: ContrastMeasurement[] = [];
  const emptyStoreId = randomUUID();
  const suffix = randomUUID().slice(0, 6);

  // Seed an isolated empty catalog store owned by merchant-a for M18 (0 products).
  const [owner] = await withE2eDatabase((sql) =>
    sql`select id from users where email = 'merchant-a@example.test' limit 1`,
  );
  await withE2eDatabase(async (sql) => {
    await sql`
      insert into stores (id, name, name_ar, name_en, status, default_locale, currency, order_intake_enabled, created_by)
      values (${emptyStoreId}, ${`Empty Catalog ${suffix}`}, 'متجر فارغ', 'Empty Catalog Store', 'draft', 'ar', 'EGP', false, ${owner.id})
    `;
    await sql`
      insert into memberships (store_id, user_id, role, status)
      values (${emptyStoreId}, ${owner.id}, 'owner', 'active')
    `;
  });

  try {
    await signIn(page, "ar");
    const storeId = await openStore(page, "Store A", "ar");

    for (const locale of ["ar", "en"] as const) {
      const productsBase = `/${locale}/app/stores/${storeId}/products`;
      const emptyProductsBase = `/${locale}/app/stores/${emptyStoreId}/products`;

      // M17: Products list
      await page.goto(productsBase);
      await expect(page.locator('[data-merchant-v2="m17-products-list"], [data-merchant-v2="m18-empty-catalog"]')).toBeVisible();
      await expectTouchTargets(page, '[data-merchant-v2="add-product-cta"], nav[aria-label] a');
      for (const vp of viewports) {
        for (const theme of ["light", "dark"] as const) {
          if (vp.width === 390 || vp.width === 360 || (vp.width === 1440 && theme === "dark")) {
            await captureScreen(page, info, "m17-products", locale, theme, vp.width, vp.height);
          }
          if (vp.width === 390) {
            const h1 = await measureContrast(page, "h1", {
              label: "m17 heading", theme, locale, viewport: "390x844", required: 4.5,
            });
            const addCta = await measureContrast(page, '[data-merchant-v2="add-product-cta"]', {
              label: "m17 add product cta", theme, locale, viewport: "390x844", required: 4.5,
            });
            expect(h1, `m17 h1 contrast ${theme} ${locale}`).not.toBeNull();
            expect(addCta, `m17 cta contrast ${theme} ${locale}`).not.toBeNull();
            if (h1) {
              contrastResults.push(h1);
              expect(h1.pass, `m17 h1 contrast ${theme} ${locale}`).toBe(true);
            }
            if (addCta) {
              contrastResults.push(addCta);
              expect(addCta.pass, `m17 cta contrast ${theme} ${locale}`).toBe(true);
            }
          }
        }
      }

      // M18: Empty catalog (0 products, unfiltered)
      await page.goto(emptyProductsBase);
      await expect(page.locator('[data-merchant-v2="m18-empty-catalog"]')).toBeVisible();
      await captureScreen(page, info, "m18-empty-catalog", locale, "light", 390, 844);
      await captureScreen(page, info, "m18-empty-catalog", locale, "dark", 390, 844);

      // M18: Empty search results
      await page.goto(`${productsBase}?q=zzz-no-match-${suffix}`);
      await expect(page.locator('[data-merchant-v2="m18-empty-catalog"]')).toBeVisible();
      await captureScreen(page, info, "m18-empty-search", locale, "light", 390, 844);

      // M19: Quick product creation + M22 inline category sheet
      await page.goto(`${productsBase}?new=1`);
      await expect(page.locator('[data-merchant-v2="m19-product-create"]')).toBeVisible();
      await captureScreen(page, info, "m19-create", locale, "light", 390, 844);
      await captureScreen(page, info, "m19-create", locale, "dark", 390, 844);
      await captureScreen(page, info, "m19-create", locale, "dark", 360, 640);

      // Open M22 sheet over unsaved draft
      await page.locator('[data-merchant-v2="open-m22-category"]').click();
      const catSheet = page.locator('[data-merchant-v2="m22-category-sheet"]');
      await expect(catSheet).toBeVisible();
      await captureScreen(page, info, "m22-category-sheet", locale, locale === "ar" ? "dark" : "light", 390, 844);
      await page.keyboard.press("Escape");
      await expect(catSheet).toBeHidden();

      // M23: Categories management
      await page.goto(`${productsBase}/categories`);
      await expect(page.locator('[data-merchant-v2="m23-categories"]')).toBeVisible();
      await captureScreen(page, info, "m23-categories", locale, "light", 390, 844);
      await captureScreen(page, info, "m23-categories", locale, "dark", 390, 844);
      await captureScreen(page, info, "m23-categories", locale, "light", 360, 640);

      if (locale === "ar") {
        // Capture M24 inline edit form, M20 edit product, M25 preview sheet, M26 archive sheet
        const editBtn = page.locator('[data-merchant-v2="m23-categories"] button').filter({ hasText: "تعديل" }).first();
        if (await editBtn.count()) {
          await editBtn.click();
          await expect(page.locator('[data-merchant-v2="m24-category-edit-form"]')).toBeVisible();
          await captureScreen(page, info, "m24-category-edit", "ar", "light", 390, 844);
          await captureScreen(page, info, "m24-category-edit", "ar", "dark", 390, 844);
        }
      }

      // Create a draft product (with inline price/name) to capture M20, M25, M26
      if (locale === "ar") {
        await page.goto(`${productsBase}?new=1`);
        await page.locator("#new-product-name").fill(`منتج بصري ${suffix}`);
        await page.locator("#new-product-price").fill("85.00");
        const stockInput = page.locator("#new-product-stock");
        if (await stockInput.count()) await stockInput.fill("4");
        await page.locator('[data-merchant-v2="product-create-actions"] button[value="draft"]').click();
        await expect(page).toHaveURL(/\/products\/[0-9a-f-]+$/);
        const createdPath = new URL(page.url()).pathname;

        // M20 Edit product (AR + EN)
        await expect(page.locator('[data-merchant-v2="m20-product-edit"]')).toBeVisible();
        await captureScreen(page, info, "m20-edit", "ar", "light", 390, 844);
        await captureScreen(page, info, "m20-edit", "ar", "dark", 390, 844);

        // M25 Preview & publish sheet
        await page.locator('[data-merchant-v2="open-m25-preview"]').click();
        await expect(page.locator('[data-merchant-v2="m25-preview-sheet"]')).toBeVisible();
        await captureScreen(page, info, "m25-preview-sheet", "ar", "light", 390, 844);
        await captureScreen(page, info, "m25-preview-sheet", "ar", "dark", 390, 844);
        await page.keyboard.press("Escape");

        // M26 Archive confirmation sheet (actually archive to verify real transition!)
        await page.locator('[data-merchant-v2="open-m26-archive"]').click();
        await expect(page.locator('[data-merchant-v2="m26-archive-sheet"]')).toBeVisible();
        await captureScreen(page, info, "m26-archive-sheet", "ar", "light", 390, 844);
        await captureScreen(page, info, "m26-archive-sheet", "ar", "dark", 390, 844);
        await page.locator('[data-merchant-v2="confirm-archive-button"]').click();
        await expect(page.locator(".badge-archived")).toBeVisible({ timeout: 20_000 });

        // EN M20 edit sanity check (archived read-only product)
        await page.goto(createdPath.replace(/^\/ar\//, "/en/"));
        await expect(page.locator('[data-merchant-v2="m20-product-edit"]')).toBeVisible();
        await captureScreen(page, info, "m20-edit-archived", "en", "dark", 390, 844);
      }
    }

    writeFileSync(info.outputPath("merchant-v2-catalog-contrast.json"), JSON.stringify(contrastResults, null, 2));
  } finally {
    await withE2eDatabase(async (sql) => {
      await sql`delete from memberships where store_id = ${emptyStoreId}`;
      await sql`delete from stores where id = ${emptyStoreId}`;
    });
  }
});
