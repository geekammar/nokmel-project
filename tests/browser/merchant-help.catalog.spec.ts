import { expect, test, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import { channelConnections, orders, stores } from "../../src/db/schema";
import { myStoreCopy } from "../../src/i18n/my-store";
import { orderDetailCopy } from "../../src/i18n/order-detail";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { createOrderStore } from "./fixtures/merchant-order-store";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for merchant help tests.");

async function fixtures() {
  const ready = await createOrderStore("active", []);
  const unverified = await createOrderStore("active", []);
  const paused = await createOrderStore("active", []);
  const suspended = await createOrderStore("suspended", []);
  const foreign = await createOrderStore("active", [], "merchant-e@example.test");
  const withOrders = await createOrderStore("active", [
    { orderNumber: "HELP-REFUND", paymentMethod: "manual_wallet", paymentStatus: "wallet_refund_due" },
    { orderNumber: "HELP-COD" },
  ]);
  const { db, close } = createDatabase(process.env.E2E_DATABASE_URL!);
  try {
    return await db.transaction(async tx => {
      const botLinks = new Map<string, string>();
      for (const storeId of [ready, unverified, paused, suspended, withOrders, foreign]) {
        const [{ owner }] = await tx.select({ owner: stores.createdBy }).from(stores).where(eq(stores.id, storeId));
        const botId = String(BigInt(`0x${storeId.slice(0, 12).replaceAll("-", "")}`));
        const botUsername = `help_fixture_${botId}_bot`;
        await tx.insert(channelConnections).values({
          storeId, provider: "telegram", status: "active", botUsername, providerBotId: botId,
          providerVerifiedAt: storeId === unverified ? null : new Date(), activatedAt: new Date(),
          botTokenCiphertext: "fixture", webhookSecretHash: "fixture", webhookSecretCiphertext: "fixture",
          webhookUrl: "https://example.test/webhook", linkedByUserId: owner,
        });
        botLinks.set(storeId, `https://t.me/${botUsername}`);
      }
      await tx.update(stores).set({ orderIntakeEnabled: false }).where(eq(stores.id, paused));
      const list = await tx.select({ id: orders.id, number: orders.orderNumber }).from(orders).where(eq(orders.storeId, withOrders));
      const refund = list.find(order => order.number === "HELP-REFUND")!;
      await tx.update(orders).set({ fulfillmentStatus: "returned" }).where(eq(orders.id, refund.id));
      return { ready, unverified, paused, suspended, withOrders, foreign, botLinks, refund, cod: list.find(order => order.number === "HELP-COD")! };
    });
  } finally {
    await close();
  }
}

async function signIn(page: Page) {
  await page.goto("/en/login");
  const token = (await page.context().cookies()).find(cookie => cookie.name === PREAUTH_COOKIE)?.value;
  if (!token) throw new Error("Missing fixture pre-authentication cookie.");
  const response = await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token },
    data: { email: "merchant-d@example.test", password: process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple", locale: "en" },
  });
  expect(response.status()).toBe(200);
}

test("contextual help and storefront sharing respect order state, access and verification in AR and EN", async ({ page }) => {
  test.setTimeout(120_000);
  const data = await fixtures();
  await page.setViewportSize({ width: 360, height: 800 });
  await signIn(page);
  const writes: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname !== "/__nextjs_original-stack-frames") {
      writes.push(request.url());
    }
  });

  for (const locale of ["ar", "en"] as const) {
    const copy = myStoreCopy[locale];
    const path = (store: string) => `/${locale}/app/stores/${store}`;
    const share = page.getByRole("link", { name: copy.shareStore, exact: true });
    const help = page.getByRole("link", { name: copy.help, exact: true });
    const helpSection = page.locator("#section-help");
    const shareSummary = page.locator("summary#storefront-sharing");
    const shareDetails = page.locator("details").filter({ has: shareSummary });

    const shareBox = page.locator('[data-merchant-v2="share-box"]');
    await page.goto(path(data.ready));
    await expect(shareBox).toBeVisible();
    await expect(shareBox).toContainText(data.botLinks.get(data.ready)!);
    await expect(help).toHaveCount(0);

    // Functional check for M12 StoreShareBox: copy success + fallback when share/clipboard fail.
    await page.evaluate(() => {
      const w = window as unknown as { __copied?: string; __origShare?: unknown; __origClipboard?: unknown };
      w.__origShare = navigator.share;
      w.__origClipboard = navigator.clipboard;
      Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (text: string) => { w.__copied = text; } },
        configurable: true,
      });
    });
    await shareBox.getByRole("button", { name: locale === "ar" ? "نسخ الرابط" : "Copy link" }).click();
    await expect(shareBox.getByRole("status")).toHaveText(locale === "ar" ? "تم نسخ الرابط" : "Link copied");
    expect(await page.evaluate(() => (window as unknown as { __copied?: string }).__copied)).toBe(data.botLinks.get(data.ready)!);

    // When Web Share API is unavailable, Share falls back cleanly to copy.
    await page.evaluate(() => {
      (window as unknown as { __copied?: string }).__copied = "";
    });
    await shareBox.getByRole("button", { name: locale === "ar" ? "مشاركة رابط المتجر" : "Share store link" }).click();
    expect(await page.evaluate(() => (window as unknown as { __copied?: string }).__copied)).toBe(data.botLinks.get(data.ready)!);

    // When clipboard write fails, show graceful recovery feedback without throwing.
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async () => { throw new Error("denied"); } },
        configurable: true,
      });
    });
    await shareBox.getByRole("button", { name: locale === "ar" ? "نسخ الرابط" : "Copy link" }).click();
    await expect(shareBox.getByRole("status")).toContainText(
      locale === "ar" ? "تعذر نسخ الرابط تلقائيًا" : "Could not copy automatically",
    );

    // The existing My Store sharing section remains directly accessible too.
    await page.goto(`${path(data.ready)}/settings#storefront-sharing`);
    await expect(shareSummary).toBeFocused();
    await expect(shareSummary).toBeInViewport();
    await expect(shareDetails).not.toHaveAttribute("open");
    await page.keyboard.press("Enter");
    await expect(shareDetails.getByRole("textbox")).toHaveValue(data.botLinks.get(data.ready)!);

    for (const storedId of [data.unverified, data.paused, data.withOrders, data.suspended]) {
      await page.goto(path(storedId));
      await expect(shareBox).toHaveCount(0);
      await expect(share).toHaveCount(0);
    }
    await expect(help).toHaveAttribute("href", `${path(data.suspended)}/settings#section-help`);
    await expect(page.getByRole("link", { name: locale === "ar" ? "إضافة منتج" : "Add product" })).toHaveCount(0);
    await help.click();
    await expect(page).toHaveURL(`${path(data.suspended)}/settings#section-help`, { timeout: 20_000 });
    await expect(helpSection).toBeFocused();
    await expect(helpSection).toBeInViewport();
    await expect(helpSection).toContainText(copy.suspendedHelp);
    await expect(shareSummary).toHaveCount(0);

    const orderPath = `${path(data.withOrders)}/orders/`;
    await page.goto(orderPath + data.cod.id);
    await expect(help).toHaveCount(0);
    await page.goto(orderPath + data.refund.id);
    await expect(page.getByText(orderDetailCopy[locale].refundDue, { exact: true })).toBeVisible();
    await expect(help).toHaveAttribute("href", `${path(data.withOrders)}/settings#section-help`);
    await expect(page.getByRole("button", { name: /refund|ردّ المبلغ/iu })).toHaveCount(0);
    await help.click();
    await expect(page).toHaveURL(`${path(data.withOrders)}/settings#section-help`, { timeout: 20_000 });
    await expect(helpSection).toBeFocused();
    await expect(helpSection).toBeInViewport();
    await expect(helpSection).toContainText(copy.refundHelp);

    expect((await page.goto(path(data.foreign)))?.status()).toBe(404);
    await expect(help).toHaveCount(0);
    await expect(share).toHaveCount(0);
  }
  expect(writes).toEqual([]);
});
