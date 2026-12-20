import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  categories, manualPaymentEvidence, manualPaymentEvidenceBlobs, manualPaymentReviews,
  orderLines, orders, products, productSkus, stores,
} from "../../src/db/schema";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { createOrderStore } from "./fixtures/merchant-order-store";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for order browser tests.");

function catalogDatabase() {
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

async function captureUncertainOrder(page: Page, info: TestInfo, locale: string) {
  await expect(page.getByTestId("order-outcome")).toBeFocused();
  for (const [width, height] of [[360, 640], [390, 844], [412, 915], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      const notice = page.getByTestId("order-outcome");
      await expect(notice.getByRole("button")).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await notice.screenshot({ path: info.outputPath(`uncertain-${locale}-${width}-${colorScheme}.png`) });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
}

async function walletOrder(status: "active" | "suspended", screenshot = false) {
  const storeId = await createOrderStore(status, [{
    orderNumber: "WORKSPACE-PICKUP",
    paymentMethod: "manual_wallet",
    paymentStatus: "wallet_under_review",
    fulfillmentMethod: "pickup",
    customerName: null,
  }]);
  const { db, close } = catalogDatabase();
  try {
    return await db.transaction(async (tx) => {
      const [store] = await tx.select().from(stores).where(eq(stores.id, storeId));
      const [order] = await tx.update(orders).set({
        inventoryTracking: false,
        customerPhone: null,
        pickupInstructionsAr: "نافذة الاستلام القديمة\nالطابق الأول",
        pickupInstructionsEn: "Original pickup window\nFirst floor",
        paymentRecipientName: "Original wallet recipient",
        paymentRecipientPhone: "01000000000",
        paymentExpiresAt: new Date(Date.now() + 3_600_000),
      }).where(eq(orders.storeId, storeId)).returning();
      const [category] = await tx.insert(categories).values({
        storeId, slug: "workspace", nameAr: "فئة تجريبية", nameEn: "Fixture category",
      }).returning();
      const [product] = await tx.insert(products).values({
        storeId, categoryId: category.id, createdBy: store.createdBy, slug: "workspace-item",
        nameAr: "اسم الكتالوج الحالي", nameEn: "Current catalog name",
      }).returning();
      const [sku] = await tx.insert(productSkus).values({
        storeId, productId: product.id, code: "CURRENT-SKU", priceMinor: 99999,
      }).returning();
      await tx.insert(orderLines).values({
        storeId, orderId: order.id, skuId: sku.id, productId: product.id,
        skuCode: "SNAPSHOT-SKU", nameAr: "اسم المنتج وقت الشراء", nameEn: "Purchased item snapshot",
        quantity: 2, unitPriceMinor: 5000, lineTotalMinor: 10000,
      });
      const bytes = screenshot ? readFileSync("tests/fixtures/catalog-product.png") : null;
      const [evidence] = await tx.insert(manualPaymentEvidence).values({
        storeId, orderId: order.id, buyerId: order.buyerId,
        kind: screenshot ? "screenshot" : "reference",
        referenceText: screenshot ? null : "SYNTHETIC-WALLET-REFERENCE",
        senderPhone: "01100000009", submissionKey: randomUUID(), submittedAt: new Date(),
        contentType: bytes ? "image/png" : null, byteSize: bytes?.length,
      }).returning();
      if (bytes) {
        await tx.insert(manualPaymentEvidenceBlobs).values({ evidenceId: evidence.id, storeId, bytes });
      }
      return { order, evidence, path: `/app/stores/${storeId}/orders/${order.id}` };
    });
  } finally {
    await close();
  }
}

const labels = {
  en: {
    item: "Purchased item snapshot", pickup: "Original pickup window", missing: "Not set",
    review: "Review transfer proof", reason: "Decision reason", verify: "Verify transfer",
    prepare: "Start preparing", accept: "Accept the order", ready: "Mark ready for pickup",
    collect: "Confirm buyer pickup", shipping: "Shipping", wallet: "Transfer verified",
    expected: "Expected amount", currency: "en-EG", unpaid: "The order is not paid yet.",
    stale: "This item was changed elsewhere.",
  },
  ar: {
    item: "اسم المنتج وقت الشراء", pickup: "نافذة الاستلام القديمة", missing: "غير محدد",
    review: "راجع إثبات التحويل", reason: "سبب القرار", verify: "اعتماد التحويل",
    prepare: "ابدأ التجهيز", accept: "اقبل الطلب", ready: "حدّد الطلب جاهزًا للاستلام",
    collect: "تأكيد تسليم الطلب للعميل", shipping: "الشحن", wallet: "تم التحقق من التحويل",
    expected: "المبلغ المتوقع", currency: "ar-EG", unpaid: "لا يُعد الطلب مدفوعًا بعد.",
    stale: "عُدّل هذا العنصر من مكان آخر.",
  },
};

for (const locale of ["ar", "en"] as const) {
  test(`${locale}: wallet review, stored pickup snapshots and handover`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const copy = labels[locale];
    const { order, evidence, path } = await walletOrder("active");
    await signIn(page, locale);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`/${locale}${path}`);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await expect(page.locator(".order-next strong")).toHaveText(copy.review);
    await expect(page.getByText(copy.unpaid, { exact: false })).toBeVisible();
    const reference = page.getByText("SYNTHETIC-WALLET-REFERENCE", { exact: true });
    await expect(reference).toBeVisible();
    const referenceRow = reference.locator("..");
    // Latin evidence reads left-to-right but sits against the label's logical start.
    await expect(reference).toHaveCSS("direction", "ltr");
    await expect(referenceRow).toHaveCSS("direction", locale === "ar" ? "rtl" : "ltr");
    await expect.poll(() => reference.evaluate((el, rtl) => {
      const text = el.getBoundingClientRect();
      const row = el.closest("dd")!.getBoundingClientRect();
      return Math.abs(rtl ? row.right - text.right : text.left - row.left);
    }, locale === "ar")).toBeLessThan(2);
    await expect(page.locator(".badge-payment-wallet_verified")).toHaveCount(0);
    await expect(page.getByRole("button", { name: copy.accept, exact: true })).toHaveCount(0);
    await expect(page.getByText(copy.item, { exact: true })).toBeVisible();
    await expect(page.getByText("SNAPSHOT-SKU", { exact: true })).toBeVisible();
    await expect(page.getByText(/Current catalog name|اسم الكتالوج الحالي/)).toHaveCount(0);
    await expect(page.getByText(copy.pickup, { exact: false })).toBeVisible();
    await expect(page.locator("#customer-title + dl").getByText(copy.missing, { exact: true })).toHaveCount(2);
    await expect(page.getByText(copy.shipping, { exact: true })).toHaveCount(0);
    const amount = new Intl.NumberFormat(copy.currency, { style: "currency", currency: "EGP" }).format(100);
    await expect(page.getByText(copy.expected, { exact: true }).locator("..").locator("dd")).toHaveText(amount);
    await expect(page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) })
      .locator("strong bdi")).toHaveText(amount);
    for (const width of [320, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }

    const { db, close } = catalogDatabase();
    try {
      const reason = page.getByLabel(copy.reason);
      const verify = page.getByRole("button", { name: copy.verify, exact: true });
      // The textarea is editable in server HTML, before React can record input.
      await page.waitForFunction(() => {
        const field = document.querySelector(".payment-review textarea");
        return Boolean(field && Object.keys(field).some((key) => key.startsWith("__reactProps$")));
      });
      await expect(reason).toHaveAccessibleDescription(locale === "ar" ? /3 أحرف/ : /3 characters/);
      await reason.fill(" x ");
      await expect(verify).toBeDisabled();
      await page.context().setOffline(true);
      await reason.fill("Synthetic wallet match.");
      await expect(verify).toBeDisabled();
      await expect(reason).toBeEditable();
      await page.context().setOffline(false);
      await expect(reason).toHaveValue("Synthetic wallet match.");
      await expect(verify).toBeEnabled();
      // Simulate a concurrent edit after this operator loaded the review.
      await db.update(orders).set({ revision: order.revision + 1 }).where(eq(orders.id, order.id));
      const [response] = await Promise.all([
        page.waitForResponse((result) => result.request().method() === "POST" && result.url().endsWith("/payment/review")),
        verify.click(),
      ]);
      expect(response.status()).toBe(409);
      await expect(page.locator(".payment-review .form-error")).toContainText(copy.stale);
      await expect(reason).toBeEnabled();
      expect(await db.select().from(manualPaymentReviews).where(eq(manualPaymentReviews.evidenceId, evidence.id)))
        .toHaveLength(0);

      const reviewRequests: { decision: string; operationKey: string; reason: string }[] = [];
      await page.route("**/payment/review", async (route) => {
        reviewRequests.push(route.request().postDataJSON());
        if (locale === "en") {
          // First request never reaches the server. The second commits, but its
          // response is lost. Both are indistinguishable to the browser.
          if (reviewRequests.length === 2) expect((await route.fetch()).status()).toBe(200);
          await route.abort();
        } else {
          await route.continue();
        }
      });
      await reason.fill("Synthetic wallet match after refresh.");
      await expect(verify).toBeEnabled();
      await verify.evaluate((button: HTMLButtonElement) => {
        button.form?.requestSubmit(button);
        button.form?.requestSubmit(button);
      });
      if (locale === "en") {
        const outcome = page.getByTestId("order-outcome");
        await expect(outcome.getByRole("alert")).toContainText("hasn’t been confirmed");
        await captureUncertainOrder(page, info, "en");
        await expect(verify).toBeDisabled();
        await expect(reason).toBeDisabled();
        await expect(page.getByRole("button", { name: "Review rejection options" })).toBeDisabled();
        await expect(outcome.getByRole("button", { name: "Retry the same request" })).toHaveCount(0);
        await outcome.getByRole("button", { name: "Check order status" }).click();
        await expect(outcome.getByRole("alert")).toContainText("has not changed");
        expect(reviewRequests).toHaveLength(1); // Checking the real order is read-only.
        await outcome.getByRole("button", { name: "Retry the same request" }).click();
        await expect(outcome.getByRole("alert")).toContainText("hasn’t been confirmed");
        expect(reviewRequests).toHaveLength(2);
        expect(reviewRequests[1].operationKey).toBe(reviewRequests[0].operationKey);
        expect(reviewRequests[1].reason).toBe(reviewRequests[0].reason);
        await outcome.getByRole("button", { name: "Check order status" }).click();
        await expect(outcome.getByRole("alert")).toContainText("order has changed");
        await expect(outcome.getByRole("button", { name: "Retry the same request" })).toHaveCount(0);
        await outcome.getByRole("button", { name: "Continue with the updated order" }).click();
        expect(reviewRequests).toHaveLength(2);
      }
      await expect(page.locator(".badge-payment-wallet_verified")).toHaveText(copy.wallet);
      expect(reviewRequests.every(({ decision }) => decision === "verified")).toBe(true);
      expect(await db.select().from(manualPaymentReviews).where(eq(manualPaymentReviews.evidenceId, evidence.id)))
        .toHaveLength(1);

      for (const action of [copy.accept, copy.prepare, copy.ready, copy.collect]) {
        const next = page.getByRole("button", { name: action, exact: true });
        await expect(next).toBeEnabled();
        await next.click();
      }
      await expect(page.locator(".badge-order-collected")).toBeVisible();
      await expect(page.locator(".badge-payment-wallet_verified")).toHaveText(copy.wallet);
      await expect(page.getByRole("button", { name: copy.collect, exact: true })).toHaveCount(0);
      const history = page.locator("details").filter({ has: page.locator(".order-audit") });
      const summary = history.locator("summary");
      await expect(summary).toHaveText(locale === "ar" ? "سجل الطلب" : "Order history");
      await expect(history.locator("li")).toHaveCount(4);
      await expect(history.locator("li").first()).toBeHidden();
      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(history.locator("li").first()).toBeVisible();
      await page.keyboard.press("Space");
      await expect(history.locator("li").first()).toBeHidden();
    } finally {
      await close();
    }
  });
}

test("normal rejection cancels the order; closing late proof only records the exception", async ({ page }) => {
  const { order, path } = await walletOrder("active");
  await signIn(page, "en");
  await page.goto(`/en${path}`);
  await page.getByLabel("Decision reason").fill("Synthetic proof did not match.");
  await page.getByRole("button", { name: "Review rejection options" }).click();
  await expect(page.getByText(/Rejecting this proof cancels the order/)).toBeVisible();
  await page.getByRole("button", { name: "Reject transfer and cancel order" }).click();
  await expect(page.locator(".badge-order-cancelled")).toBeVisible();
  await expect(page.locator(".badge-payment-wallet_rejected")).toBeVisible();

  const { db, close } = catalogDatabase();
  try {
    await db.insert(manualPaymentEvidence).values({
      storeId: order.storeId, orderId: order.id, buyerId: order.buyerId,
      kind: "reference", referenceText: "SYNTHETIC-LATE-REFERENCE", late: true,
      senderPhone: "01100000009", submissionKey: randomUUID(), submittedAt: new Date(),
    });
  } finally {
    await close();
  }
  await page.reload();
  await expect(page.locator(".order-next strong")).toHaveText("Financial exception — late proof");
  await expect(page.getByText(/it does not reopen the order/)).toBeVisible();
  await page.getByLabel("Decision reason").fill("Synthetic late transfer matched.");
  await page.getByRole("button", { name: "Record late transfer as verified" }).click();
  await expect(page.getByText("Financial exception reviewed", { exact: true })).toBeVisible();
  await expect(page.locator(".badge-order-cancelled")).toBeVisible();
  await expect(page.locator(".badge-payment-wallet_rejected")).toBeVisible();
});

test("suspended owner can read authorized proof; another merchant cannot read the order or proof", async ({ page }) => {
  const { path } = await walletOrder("suspended", true);
  await signIn(page, "en");
  await page.goto(`/en${path}`);
  await expect(page.getByText("Orders are read only because the store is suspended.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Verify transfer|Reject transfer/ })).toHaveCount(0);
  await expect(page.getByText("More order actions", { exact: true })).toHaveCount(0);
  const screenshot = page.getByRole("link", { name: "View screenshot" });
  await expect(screenshot).toBeVisible();
  const href = await screenshot.getAttribute("href");
  if (!href) throw new Error("Missing private evidence URL.");
  expect((await page.request.get(href)).headers()["content-type"]).toContain("image/png");

  await page.context().clearCookies();
  await signIn(page, "en", "e");
  expect((await page.goto(`/en${path}`))?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "WORKSPACE-PICKUP" })).toHaveCount(0);
  expect((await page.request.get(href)).status()).toBe(403);
});

test("cancellation with a lost response reads the order instead of cancelling twice", async ({ page }, info) => {
  test.setTimeout(60_000);
  const storeId = await createOrderStore("active", [{
    orderNumber: "RECOVERY-CANCEL", paymentMethod: "cod", paymentStatus: "cod_pending",
    fulfillmentMethod: "delivery", customerName: "Synthetic buyer",
  }]);
  const { db, close } = catalogDatabase();
  try {
    const [order] = await db.update(orders).set({ inventoryTracking: false })
      .where(eq(orders.storeId, storeId)).returning();
    await signIn(page, "ar");
    await page.goto(`/ar/app/stores/${storeId}/orders/${order.id}`);
    await page.getByText("إجراءات أخرى للطلب", { exact: true }).click();
    await page.getByRole("button", { name: "إلغاء قبل الشحن" }).click();
    await page.locator("#order-action-detail").fill("سبب تجريبي");
    let requests = 0;
    await page.route("**/commands", async (route) => {
      requests++;
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    });
    await page.locator(".order-actions form.subform button[type=submit]").click();
    const outcome = page.getByTestId("order-outcome");
    await expect(outcome.getByRole("alert")).toContainText("لم تتأكد");
    await captureUncertainOrder(page, info, "ar");
    await expect(page.locator("#order-action-detail")).toBeDisabled();
    await expect(page.getByRole("button", { name: labels.ar.accept, exact: true })).toBeDisabled();
    await outcome.getByRole("button", { name: "تحقّق من حالة الطلب" }).click();
    await expect(outcome.getByRole("alert")).toContainText("تغيّرت حالة الطلب");
    await expect(page.locator(".badge-order-cancelled")).toBeVisible();
    await expect(page.locator(".order-audit li")).toHaveCount(1);
    await expect(outcome.getByRole("button", { name: "أعد نفس العملية" })).toHaveCount(0);
    expect(requests).toBe(1);
  } finally { await close(); }
});
