import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  manualPaymentEvidence,
  orders,
} from "../../src/db/schema";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { createOrderStore } from "./fixtures/merchant-order-store";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for order recovery browser tests.");
test.describe.configure({ timeout: 240_000 });

function dbClient() {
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

async function createCodOrder() {
  const storeId = await createOrderStore("active", [{
    orderNumber: `RCV-COD-${randomUUID().slice(0, 6)}`,
    paymentMethod: "cod",
    paymentStatus: "cod_pending",
    fulfillmentMethod: "delivery",
    customerName: "عميل استرداد",
  }]);
  const { db, close } = dbClient();
  try {
    const [order] = await db.update(orders).set({ inventoryTracking: false }).where(eq(orders.storeId, storeId)).returning();
    return { storeId, order };
  } finally {
    await close();
  }
}

async function createWalletOrder() {
  const storeId = await createOrderStore("active", [{
    orderNumber: `RCV-WAL-${randomUUID().slice(0, 6)}`,
    paymentMethod: "manual_wallet",
    paymentStatus: "wallet_under_review",
    fulfillmentMethod: "delivery",
    customerName: "عميل محفظة",
  }]);
  const { db, close } = dbClient();
  try {
    const [order] = await db.update(orders).set({
      inventoryTracking: false,
      paymentRecipientName: "متجر اختبار",
      paymentRecipientPhone: "01000000000",
      paymentExpiresAt: new Date(Date.now() + 86_400_000),
    }).where(eq(orders.storeId, storeId)).returning();
    const [evidence] = await db.insert(manualPaymentEvidence).values({
      storeId,
      orderId: order.id,
      buyerId: order.buyerId,
      kind: "reference",
      referenceText: "REF-RECOVERY-01",
      senderPhone: "01100000009",
      submissionKey: randomUUID(),
      submittedAt: new Date(),
    }).returning();
    return { storeId, order, evidence };
  } finally {
    await close();
  }
}

async function openCancelSheet(page: Page) {
  await page.locator("details summary").filter({ hasText: "إجراءات أخرى للطلب" }).click();
  await page.locator('[data-merchant-v2="order-open-cancel-sheet"]').click();
  const sheet = page.locator('[data-merchant-v2="m35-cancel-sheet"]');
  await expect(sheet).toBeVisible();
  return sheet;
}

test("M35 Cancel Sheet: concurrent revision keeps recovery interactive inside open modal (no hidden banner, single notice, no stale retry)", async ({ page }, info) => {
  const { storeId, order } = await createCodOrder();
  const { db, close } = dbClient();
  try {
    await signIn(page, "ar");
    await page.goto(`/ar/app/stores/${storeId}/orders/${order.id}`);
    const sheet = await openCancelSheet(page);
    await sheet.locator("#order-action-detail").fill("سبب إلغاء متزامن");

    const payloads: Array<{ operationKey: string; reason: string; expectedVersion: number }> = [];
    await page.route("**/commands", async (route) => {
      payloads.push(route.request().postDataJSON());
      await route.abort("failed");
    });

    // Double submission fires only one POST.
    await sheet.locator('[data-merchant-v2="m35-confirm-cancel"]').evaluate((btn: HTMLButtonElement) => {
      btn.form?.requestSubmit(btn);
      btn.form?.requestSubmit(btn);
    });
    expect(payloads).toHaveLength(1);

    const outcome = page.getByTestId("order-outcome");
    await expect(outcome).toHaveCount(1);
    await expect(sheet.locator('[data-merchant-v2="order-outcome-in-sheet"]')).toBeVisible();
    await expect(outcome).toBeFocused();

    // Concurrent edit bumps revision while `cancel` REMAINS allowed!
    await db.update(orders).set({ revision: order.revision + 1 }).where(eq(orders.id, order.id));
    await outcome.locator('[data-merchant-v2="order-outcome-check"]').click();

    // CRITICAL P1 ASSERTION: sheet stays open, ONLY 1 notice, interactive INSIDE modal, NO retry button!
    await expect(sheet).toBeVisible();
    await expect(outcome).toHaveCount(1);
    await expect(sheet.locator('[data-merchant-v2="order-outcome-in-sheet"]')).toBeVisible();
    await expect(outcome.getByRole("alert")).toContainText("تغيّرت حالة الطلب");
    await expect(outcome.locator('[data-merchant-v2="order-outcome-retry"]')).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("m35-concurrent-revision-in-sheet-ar-dark.png"),
      animations: "disabled",
    });

    // Clicking "Continue with the updated order" clears recovery and closes the sheet cleanly.
    const continueBtn = outcome.locator('[data-merchant-v2="order-outcome-continue"]');
    await expect(continueBtn).toBeEnabled();
    await continueBtn.click();
    await expect(sheet).toBeHidden();
    await expect(outcome).toHaveCount(0);
    await page.unroute("**/commands");
  } finally {
    await close();
  }
});

test("M35 Cancel Sheet: unchanged retry preserves exact operationKey & payload; Escape during uncertain moves single notice to top page", async ({ page }) => {
  const { storeId, order } = await createCodOrder();
  await signIn(page, "ar");
  await page.goto(`/ar/app/stores/${storeId}/orders/${order.id}`);
  const sheet = await openCancelSheet(page);
  await sheet.locator("#order-action-detail").fill("سبب إعادة المحاولة");

  const payloads: Array<{ operationKey: string; reason: string }> = [];
  await page.route("**/commands", async (route) => {
    payloads.push(route.request().postDataJSON());
    if (payloads.length === 1) {
      await route.abort("failed");
      return;
    }
    await route.continue();
  });

  await sheet.locator('[data-merchant-v2="m35-confirm-cancel"]').click();
  const outcome = page.getByTestId("order-outcome");
  await expect(sheet.locator('[data-merchant-v2="order-outcome-in-sheet"]')).toBeVisible();

  // Check status with unchanged server -> Retry button appears.
  await outcome.locator('[data-merchant-v2="order-outcome-check"]').click();
  await expect(outcome.getByRole("alert")).toContainText("لم تتغير");
  await expect(outcome.locator('[data-merchant-v2="order-outcome-retry"]')).toBeVisible();

  // Press Escape while recovery is held (NOT pending): sheet closes & single top banner takes focus!
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(outcome).toHaveCount(1);
  await expect(page.locator('[data-merchant-v2="order-outcome-banner"]')).toBeVisible();
  await expect(outcome).toBeFocused();
  // Commands remain locked while recovery is held.
  await expect(page.locator('[data-merchant-v2="order-primary-cta"]')).toBeDisabled();

  // Retry same request from banner uses exact same operationKey & reason!
  await outcome.locator('[data-merchant-v2="order-outcome-retry"]').click();
  await expect(page.locator(".badge-order-cancelled")).toBeVisible({ timeout: 15_000 });
  expect(payloads).toHaveLength(2);
  expect(payloads[1].operationKey).toBe(payloads[0].operationKey);
  expect(payloads[1].reason).toBe(payloads[0].reason);
  await page.unroute("**/commands");
});

test("M35 Cancel Sheet: stale_revision shows inline error inside open sheet", async ({ page }) => {
  const { storeId, order } = await createCodOrder();
  const { db, close } = dbClient();
  try {
    await signIn(page, "ar");
    await page.goto(`/ar/app/stores/${storeId}/orders/${order.id}`);
    const sheet = await openCancelSheet(page);
    await sheet.locator("#order-action-detail").fill("سبب تعارض الإصدار");
    await db.update(orders).set({ revision: order.revision + 1 }).where(eq(orders.id, order.id));
    await sheet.locator('[data-merchant-v2="m35-confirm-cancel"]').click();
    await expect(sheet.locator('[data-merchant-v2="m35-cancel-error"]')).toBeVisible({ timeout: 15_000 });
    await expect(sheet).toBeVisible();
  } finally {
    await close();
  }
});

test("M34 Reject Sheet: concurrent revision stays interactive inside modal, unchanged retry preserves key, and Escape restores top notice", async ({ page }, info) => {
  const { storeId, order } = await createWalletOrder();
  const { db, close } = dbClient();
  try {
    await signIn(page, "ar");
    await page.goto(`/ar/app/stores/${storeId}/orders/${order.id}`);
    await page.locator('[data-merchant-v2="m33-open-reject-sheet"]').click();
    const sheet = page.locator('[data-merchant-v2="m34-reject-sheet"]');
    await expect(sheet).toBeVisible();
    await sheet.locator("textarea").fill("سبب رفض متزامن");

    const payloads: Array<{ operationKey: string; decision: string; reason: string }> = [];
    await page.route("**/payment/review", async (route) => {
      payloads.push(route.request().postDataJSON());
      await route.abort("failed");
    });

    await sheet.locator('[data-merchant-v2="m34-confirm-reject"]').click();
    const outcome = page.getByTestId("order-outcome");
    await expect(outcome).toHaveCount(1);
    await expect(sheet.locator('[data-merchant-v2="order-outcome-in-sheet"]')).toBeVisible();
    await expect(outcome).toBeFocused();

    // Concurrent revision bump while rejection stays permitted
    await db.update(orders).set({ revision: order.revision + 1 }).where(eq(orders.id, order.id));
    await outcome.locator('[data-merchant-v2="order-outcome-check"]').click();

    await expect(sheet).toBeVisible();
    await expect(outcome).toHaveCount(1);
    await expect(sheet.locator('[data-merchant-v2="order-outcome-in-sheet"]')).toBeVisible();
    await expect(outcome.getByRole("alert")).toContainText("تغيّرت حالة الطلب");
    await expect(outcome.locator('[data-merchant-v2="order-outcome-retry"]')).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("m34-concurrent-revision-in-sheet-ar-dark.png"),
      animations: "disabled",
    });

    await outcome.locator('[data-merchant-v2="order-outcome-continue"]').click();
    await expect(sheet).toBeHidden();
    await expect(outcome).toHaveCount(0);

    // Second pass: unchanged state -> Escape closes sheet -> top banner keeps recovery + retries same key!
    await page.unroute("**/payment/review");
    const retryPayloads: Array<{ operationKey: string; reason: string }> = [];
    await page.route("**/payment/review", async (route) => {
      retryPayloads.push(route.request().postDataJSON());
      if (retryPayloads.length === 1) {
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    await page.locator('[data-merchant-v2="m33-open-reject-sheet"]').click();
    await expect(sheet).toBeVisible();
    await sheet.locator("textarea").fill("سبب رفض نهائي");
    await sheet.locator('[data-merchant-v2="m34-confirm-reject"]').click();
    await expect(sheet.locator('[data-merchant-v2="order-outcome-in-sheet"]')).toBeVisible();
    await outcome.locator('[data-merchant-v2="order-outcome-check"]').click();
    await expect(outcome.locator('[data-merchant-v2="order-outcome-retry"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(outcome).toHaveCount(1);
    await expect(page.locator('[data-merchant-v2="order-outcome-banner"]')).toBeVisible();
    await expect(outcome).toBeFocused();
    await outcome.locator('[data-merchant-v2="order-outcome-retry"]').click();
    await expect(page.locator(".badge-payment-wallet_rejected")).toBeVisible({ timeout: 15_000 });
    expect(retryPayloads).toHaveLength(2);
    expect(retryPayloads[1].operationKey).toBe(retryPayloads[0].operationKey);
    expect(retryPayloads[1].reason).toBe(retryPayloads[0].reason);
    await page.unroute("**/payment/review");
  } finally {
    await close();
  }
});

test("M34 Reject Sheet: lost response after server commit transitions cleanly to top-of-page updated notice", async ({ page }) => {
  const { storeId, order } = await createWalletOrder();
  await signIn(page, "ar");
  await page.goto(`/ar/app/stores/${storeId}/orders/${order.id}`);
  await page.locator('[data-merchant-v2="m33-open-reject-sheet"]').click();
  const sheet = page.locator('[data-merchant-v2="m34-reject-sheet"]');
  await sheet.locator("textarea").fill("سبب رفض ضاع الرد");

  let requests = 0;
  await page.route("**/payment/review", async (route) => {
    requests++;
    expect((await route.fetch()).status()).toBe(200);
    await route.abort("failed");
  });

  await sheet.locator('[data-merchant-v2="m34-confirm-reject"]').click();
  const outcome = page.getByTestId("order-outcome");
  await expect(sheet.locator('[data-merchant-v2="order-outcome-in-sheet"]')).toBeVisible();
  await outcome.locator('[data-merchant-v2="order-outcome-check"]').click();

  await expect(sheet).toBeHidden();
  await expect(outcome).toHaveCount(1);
  await expect(outcome.getByRole("alert")).toContainText("تغيّرت حالة الطلب");
  await expect(page.locator(".badge-order-cancelled")).toBeVisible();
  await expect(page.locator(".badge-payment-wallet_rejected")).toBeVisible();
  await expect(outcome.locator('[data-merchant-v2="order-outcome-retry"]')).toHaveCount(0);
  expect(requests).toBe(1);
  await page.unroute("**/payment/review");
});
