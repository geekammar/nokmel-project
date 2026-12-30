import { merchantLanding } from "./fixtures/merchant-landing";
import { expect, test, type Page } from "@playwright/test";
import { createOrderStore } from "./fixtures/merchant-order-store";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for order browser tests.");

async function signIn(page: Page, locale: "ar" | "en", merchant: "d" | "e", destination?: string) {
  if (destination) {
    await page.goto(destination);
    await expect(page).toHaveURL(`/${locale}/login?next=${encodeURIComponent(destination)}`);
  } else {
    await page.goto(`/${locale}/login`);
  }
  const ar = locale === "ar";
  const submit = page.getByRole("button", { name: ar ? "تسجيل الدخول" : "Sign in" });
  // The form enables submit only once React can record the controlled input values.
  await expect(submit).toBeEnabled();
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").fill(`merchant-${merchant}@example.test`);
  await page.getByLabel(ar ? "كلمة المرور" : "Password").fill(
    process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple",
  );
  const [login] = await Promise.all([
    page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/api/auth/login"),
    submit.click(),
  ]);
  expect(login.status()).toBe(200);
  await expect(page).toHaveURL(destination ?? merchantLanding(locale));
}

const copy = {
  ar: {
    filters: "تصفية الطلبات", all: "كل الطلبات", attention: "يحتاج تدخلك",
    transfers: "مراجعة التحويلات", next: "التالي", first: "الصفحة الأولى",
    openTransfer: "عرض إثبات التحويل", back: "العودة إلى الطلبات",
    reviewOrders: "راجع الطلبات", reviewTransfers: "راجع التحويلات",
    missing: "غير محدد", pickup: "استلام من المتجر", delivery: "توصيل",
    awaiting: "بانتظار إثبات التحويل", underReview: "إثبات التحويل قيد المراجعة",
  },
  en: {
    filters: "Order filters", all: "All orders", attention: "Attention",
    transfers: "Transfer Review", next: "Next", first: "First page",
    openTransfer: "View transfer proof", back: "Back to orders",
    reviewOrders: "Review orders", reviewTransfers: "Review transfers",
    missing: "Not set", pickup: "Store pickup", delivery: "Delivery",
    awaiting: "Awaiting transfer proof", underReview: "Transfer proof under review",
  },
};

async function expectMobileHeaderContained(page: Page, locale: "ar" | "en", width: number) {
  const ar = locale === "ar";
  const header = page.locator('[data-merchant-v2="header"]');
  const home = header.locator('[data-merchant-v2="brand-link"]');
  const switcher = header.locator('[data-merchant-v2="store-switcher-trigger"]');
  const account = header.locator('[data-merchant-v2="account-trigger"]');
  await expect(home).toHaveAttribute("href", `/${locale}/app`);
  await expect(switcher).toHaveAccessibleName(ar ? "تبديل المتجر" : "Switch store");
  await expect(account).toHaveAccessibleName(ar ? "الحساب" : "Account");

  const [brandBox, switchBox, accountBox] = await Promise.all(
    [home, switcher, account].map(control => control.boundingBox()),
  );
  const bounds = [brandBox!, switchBox!, accountBox!].sort((a, b) => a.x - b.x);
  for (const [index, box] of bounds.entries()) {
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    if (index > 0) expect(box.x - bounds[index - 1].x - bounds[index - 1].width).toBeGreaterThanOrEqual(4);
  }
  const wordmark = home.locator('[data-merchant-v2="wordmark"]');
  await expect(header.locator('[data-merchant-v2="store-name"]')).toBeVisible();
  expect((await header.boundingBox())!.height).toBeLessThanOrEqual(60);
  if (width === 320) {
    await expect(wordmark).toBeHidden();
  } else {
    await expect(wordmark).toBeVisible();
    expect(await wordmark.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const box = (await wordmark.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(brandBox!.x);
    expect(box.x + box.width).toBeLessThanOrEqual(brandBox!.x + brandBox!.width + 0.5);
  }
}

for (const locale of ["ar", "en"] as const) {
  test(`${locale}: mobile order views and catalog controls stay aligned and reachable`, async ({ page }) => {
    const storeId = await createOrderStore("active", []);
    const base = `/${locale}/app/stores/${storeId}`;
    await signIn(page, locale, "d", `${base}/orders`);
    const filters = page.getByRole("navigation", { name: copy[locale].filters });
    const links = filters.getByRole("link");
    await expect(links).toHaveCount(3);
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await expectMobileHeaderContained(page, locale, width);
      const rects = await links.evaluateAll((items) => items.map(item => {
        const { top, height, width } = item.getBoundingClientRect();
        return { top, height, width };
      }));
      for (const rect of rects) {
        expect(Math.abs(rect.top - rects[0].top)).toBeLessThan(1);
        expect(Math.abs(rect.height - rects[0].height)).toBeLessThan(1);
        expect(rect.height).toBeGreaterThanOrEqual(44);
        expect(rect.width).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await page.getByRole("link", { name: locale === "ar" ? "عرض المنتجات" : "View products", exact: true }).click();
    await expect(page).toHaveURL(`${base}/products`);
    const add = page.getByRole("link", { name: locale === "ar" ? "إضافة منتج" : "Add product", exact: true });
    const categories = page.getByRole("link", { name: locale === "ar" ? "الأقسام" : "Categories", exact: true });
    await expect(add).toHaveAttribute("href", `${base}/products?new=1`);
    await expect(categories).toHaveAttribute("href", `${base}/products/categories`);
    const form = page.getByRole("search");
    const submit = form.getByRole("button", { name: locale === "ar" ? "بحث" : "Search", exact: true });
    const draftChip = page.locator('nav a[href*="status=draft"]').first();
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await expectMobileHeaderContained(page, locale, width);
      const [primary, secondary, status, search] = await Promise.all(
        [add, categories, draftChip, submit].map(control => control.boundingBox()),
      );
      for (const [first, second] of [[primary!, secondary!]]) {
        expect(Math.abs(first.y - second.y)).toBeLessThan(1);
        expect(Math.abs(first.height - second.height)).toBeLessThan(1);
        expect(Math.min(first.height, second.height)).toBeGreaterThanOrEqual(44);
        const gap = locale === "ar" ? first.x - second.x - second.width : second.x - first.x - first.width;
        expect(gap).toBeGreaterThanOrEqual(8);
      }
      // Single authoritative status chip row + full-height submit control.
      expect(status!.height).toBeGreaterThanOrEqual(44);
      expect(search!.height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await add.click();
    await expect(page.locator("#new-product-category")).toBeVisible();
    const priceLabel = page.locator('label[for="new-product-price"]');
    await expect(priceLabel).toHaveCSS("display", "block");
    const actions = page.locator(".product-create-actions");
    const price = page.locator("#new-product-price");
    for (const { width, height } of [{ width: 320, height: 640 }, { width: 360, height: 640 }, { width: 390, height: 800 }]) {
      await page.setViewportSize({ width, height });
      await expect(actions).not.toHaveCSS("position", "sticky");
      await price.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      // Playwright's trial click verifies that the field actually receives pointer
      // events, rather than merely intersecting the viewport behind a sticky row.
      await price.click({ trial: true });
      await price.focus();
      await expect(price).toBeFocused();
      await price.blur();
      await actions.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await expect(actions).toBeInViewport();
      const [actionBox, navBox] = await Promise.all([actions.boundingBox(), page.locator('[data-merchant-v2="nav"]').boundingBox()]);
      expect(actionBox!.y + actionBox!.height).toBeLessThan(navBox!.y);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  });

  test(`${locale}: one Orders list, filter/count parity across pages and snapshot facts`, async ({ page, context }) => {
    test.setTimeout(60_000);
    const labels = copy[locale];
    const storeId = await createOrderStore("active", [
      ...Array.from({ length: 21 }, (_, index) => ({
        orderNumber: `REVIEW-${index + 1}`,
        paymentMethod: "manual_wallet" as const,
        paymentStatus: "wallet_under_review" as const,
        fulfillmentMethod: "pickup" as const,
        customerName: null,
      })),
      { orderNumber: "DELIVERY-COD", customerName: "Delivery Customer" },
      {
        orderNumber: "BUYER-PROOF",
        paymentMethod: "manual_wallet",
        paymentStatus: "wallet_awaiting_proof",
        customerName: "Waiting Customer",
      },
    ]);
    const home = `/${locale}/app/stores/${storeId}`;
    const orders = `${home}/orders`;
    await page.setViewportSize({ width: 360, height: 800 });
    await signIn(page, locale, "d");
    await page.goto(home);
    const tasks = page.locator('[data-merchant-v2="home-m11"] ol, [data-merchant-v2="home-m11"] ul');
    await expect(tasks.locator('[dir="ltr"]').first()).toHaveText("21");
    await expect(tasks.locator('[dir="ltr"]').nth(1)).toHaveText("22");
    await expect(tasks.getByRole("link", { name: new RegExp(labels.reviewTransfers) }))
      .toHaveAttribute("href", `${orders}?view=transfers`);
    await tasks.getByRole("link", { name: new RegExp(labels.reviewOrders) }).click();
    await expect(page).toHaveURL(new RegExp(`${orders}\\?view=attention$`));

    const filters = page.getByRole("navigation", { name: labels.filters });
    const rows = page.locator(".order-list .order-card");
    const refs = () => rows.locator(".entity-title").allTextContents();
    const next = page.getByRole("link", { name: labels.next, exact: true });
    const firstPage = page.getByRole("link", { name: labels.first, exact: true });
    await expect(filters.getByRole("link", { name: labels.attention })).toHaveAttribute("aria-current", "page");
    await expect(rows).toHaveCount(20);
    const attentionFirst = await refs();
    expect(attentionFirst).toContain("DELIVERY-COD");
    expect(attentionFirst).not.toContain("BUYER-PROOF");
    await next.click();
    await expect(page).toHaveURL(/view=attention&orderCursor=/);
    const attentionUrl = new URL(page.url());
    const attentionDestination = attentionUrl.pathname + attentionUrl.search;
    await expect(rows).toHaveCount(2);
    const attentionSecond = await refs();
    expect(new Set([...attentionFirst, ...attentionSecond]).size).toBe(22);
    await page.reload();
    await expect(rows.locator(".entity-title")).toHaveText(attentionSecond);

    await page.goto(`${orders}?view=attention&orderCursor=expired`);
    await expect(page).toHaveURL(new RegExp(`${orders}\\?view=attention$`));
    await expect(rows.locator(".entity-title")).toHaveText(attentionFirst);
    await page.goto(attentionDestination);

    // Switching views from page two clears its cursor; transfer pagination
    // then issues its own view-specific links.
    await filters.getByRole("link", { name: labels.transfers }).click();
    await expect(page).toHaveURL(new RegExp(`${orders}\\?view=transfers$`));
    await expect(rows).toHaveCount(20);
    await page.setViewportSize({ width: 360, height: 640 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const proofAction = rows.first().getByRole("link", { name: labels.openTransfer, exact: true });
    await expect.poll(() => proofAction.evaluate(el => {
      const box = el.getBoundingClientRect();
      const bottomNav = document.querySelector('[data-merchant-v2="nav"]')!.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= bottomNav.top;
    })).toBe(true);
    await rows.first().locator("summary").click();
    await expect(rows.first().locator("details")).toHaveAttribute("open", "");
    await page.setViewportSize({ width: 360, height: 800 });
    const transferFirst = await refs();
    const pickup = rows.filter({ has: page.getByRole("link", { name: "REVIEW-21", exact: true }) });
    await expect(pickup.locator(".badge-payment-wallet_under_review")).toHaveText(labels.underReview);
    await expect(pickup.locator(".badge-order-pending")).toBeVisible();
    await expect(pickup).toContainText(labels.missing);
    await expect(pickup).toContainText(labels.pickup);
    await expect(pickup.locator("time")).toHaveAttribute("datetime", "2026-01-10T12:20:00.000Z");
    const money = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-EG", {
      style: "currency", currency: "EGP",
    });
    await expect(pickup.locator(".order-total")).toHaveText(money.format(100));
    await next.click();
    await expect(page).toHaveURL(/view=transfers&orderCursor=/);
    await expect(rows).toHaveCount(1);
    expect(new Set([...transferFirst, ...await refs()]).size).toBe(21);
    await expect(firstPage).toHaveAttribute("href", `${orders}?view=transfers`);
    await expect(next).toHaveCount(0);

    const transferPage = new URL(page.url());
    const transferRef = await refs();
    await rows.getByRole("link", { name: labels.openTransfer, exact: true }).click();
    await expect(page).toHaveURL(/view=transfers&orderCursor=[A-Za-z0-9_-]+#order-payment$/);
    await expect(page.getByRole("heading", { name: transferRef[0], exact: true })).toBeVisible();
    await expect(page.locator("#order-payment")).toBeVisible();
    const back = page.getByRole("link", { name: labels.back, exact: true });
    await expect(back).toHaveAttribute("href", transferPage.pathname + transferPage.search);
    await back.click();
    await expect(page).toHaveURL(transferPage.href);
    await expect(rows.locator(".entity-title")).toHaveText(transferRef);

    await filters.getByRole("link", { name: labels.all, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${orders}$`));
    await expect(page.locator(".order-list")).toHaveCount(1);
    await expect(rows).toHaveCount(20);
    const allFirst = await refs();
    await expect(page.getByText("DELIVERY-COD", { exact: true })).toHaveCount(1);
    const delivery = rows.filter({ hasText: "DELIVERY-COD" });
    await expect(delivery).toContainText("Delivery Customer");
    await expect(delivery).toContainText(labels.delivery);
    await expect(delivery.locator(".order-total")).toHaveText(money.format(135));
    await expect(rows.filter({ hasText: "BUYER-PROOF" }).locator(".badge-payment-wallet_awaiting_proof"))
      .toHaveText(labels.awaiting);
    for (const width of [320, 360, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
    await next.click();
    await expect(rows).toHaveCount(3);
    expect(new Set([...allFirst, ...await refs()]).size).toBe(23);

    await context.clearCookies();
    await signIn(page, locale, "d", attentionDestination);
    await expect(filters.getByRole("link", { name: labels.attention })).toHaveAttribute("aria-current", "page");
    await expect(rows.locator(".entity-title")).toHaveText(attentionSecond);
  });
}

test("a different catalog merchant cannot open another store's Home or Orders views", async ({ page }) => {
  const storeId = await createOrderStore("active", [{ orderNumber: "PRIVATE-ORDER" }]);
  await signIn(page, "en", "e");
  const home = `/en/app/stores/${storeId}`;
  for (const path of [home, `${home}/orders`, `${home}/orders?view=attention`, `${home}/orders?view=transfers`]) {
    expect((await page.goto(path))?.status()).toBe(404);
    await expect(page.getByText("PRIVATE-ORDER", { exact: true })).toHaveCount(0);
    await expect(page.getByText("MX-B Orders Fixture", { exact: true })).toHaveCount(0);
    await expect(page.locator('[data-merchant-v2="home-m11"]')).toHaveCount(0);
  }
});
