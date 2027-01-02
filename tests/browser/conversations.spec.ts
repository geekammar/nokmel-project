import { merchantLanding, openMerchantStore } from "./fixtures/merchant-landing";
import { expect, test, type Page } from "@playwright/test";
import { sql } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import { viewerTelegramFixture } from "../fixtures/viewer-telegram";
import { appendReply } from "../../src/modules/conversations";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(
  !process.env.CONVERSATIONS_E2E_DATABASE_URL,
  "CONVERSATIONS_E2E_DATABASE_URL is required for conversations browser tests.",
);

// The isolated project starts a dev server; first visits compile the route on demand.
test.describe.configure({ timeout: 90_000 });
const expectSettled = expect.configure({ timeout: 25_000 });

const labels = {
  ar: {
    email: "البريد الإلكتروني",
    password: "كلمة المرور",
    signIn: "تسجيل الدخول",
    openStore: "فتح المتجر",
    nav: "التنقل في المتجر",
    navConversations: "المحادثات",
    conversations: "المحادثات",
    composer: "رد على العميل",
    send: "إرسال الرد",
    close: "إغلاق المحادثة",
    reopen: "إعادة فتح المحادثة",
    loadOlder: "تحميل رسائل أقدم",
    back: "العودة إلى المحادثات",
  },
  en: {
    email: "Email",
    password: "Password",
    signIn: "Sign in",
    openStore: "Open store",
    nav: "Store navigation",
    navConversations: "Messages",
    conversations: "Conversations",
    composer: "Reply to customer",
    send: "Send reply",
    close: "Close conversation",
    reopen: "Reopen conversation",
    loadOlder: "Load older messages",
    back: "Back to conversations",
  },
} as const;

const stores = {
  inbox: { en: "Inbox Store", ar: "Inbox Store" },
  other: { en: "Other Store", ar: "Other Store" },
  readOnly: { en: "Read-only Store", ar: "Read-only Store" },
} as const;

async function login(page: Page, email: string, locale: "ar" | "en") {
  const copy = labels[locale];
  await page.goto(`/${locale}/login`);
  await page.getByLabel(copy.email).waitFor();
  await page.getByLabel(copy.email).fill(email);
  await page.getByLabel(copy.password).fill(password);
  const submit = page.getByRole("button", { name: copy.signIn });
  await expect(submit).toBeEnabled();
  await submit.click();
  await expectSettled(page).toHaveURL(merchantLanding(locale));
}

async function openStore(page: Page, name: string, locale: "ar" | "en") {
  await openMerchantStore(page, name);
  await expectSettled(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-merchant-v2="nav"]');
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

async function openConversations(page: Page, locale: "ar" | "en") {
  await page.getByRole("navigation", { name: labels[locale].nav })
    .getByRole("link", { name: labels[locale].navConversations, exact: true }).click();
  await expectSettled(page).toHaveURL(/\/conversations$/);
  await expect(page.getByRole("heading", { level: 1, name: labels[locale].conversations })).toBeVisible();
  await page.waitForFunction(() => {
    const root = document.querySelector(".conversation-row");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function openFirstMatching(page: Page, text: string) {
  const row = page.locator(".conversation-row", { hasText: text }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expectSettled(page).toHaveURL(/\/conversations\/[0-9a-f-]+$/);
  await page.waitForFunction(() => {
    const root = document.querySelector(".conversation-thread");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

async function sendReply(page: Page, locale: "ar" | "en", text: string) {
  await page.getByLabel(labels[locale].composer).fill(text);
  await page.getByRole("button", { name: labels[locale].send }).click();
  await expectSettled(page.locator(".state-message")).toBeVisible();
  await expect(page.locator(".state-message-error")).toHaveCount(0);
}

function csrfFromCookie(cookie: string): string {
  const value = cookie.split("; ").find((part) => part.startsWith("nokmel_csrf="));
  if (!value) throw new Error("CSRF cookie missing.");
  return decodeURIComponent(value.slice("nokmel_csrf=".length));
}

test("keeps a private reply draft across inbox navigation without sending or browser storage", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await login(page, "inbox-a@example.test", "ar");
  await openStore(page, stores.inbox.ar, "ar");
  await openConversations(page, "ar");
  await openFirstMatching(page, "منتج: شاي المزرعة");
  const composer = page.getByLabel(labels.ar.composer);
  const text = "هذه مسودة اختبار لا تُرسل";
  let sends = 0;
  page.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/messages")) sends++; });
  const older = page.getByRole("button", { name: labels.ar.loadOlder });
  await older.click();
  await expect(page.locator(".message")).toHaveCount(31);
  await page.locator(".message").first().getByRole("button").click();
  await expect(page.locator(".reply-context")).toBeVisible();
  await composer.fill(text);
  await page.getByRole("link", { name: labels.ar.back }).click();
  await openFirstMatching(page, "منتج: شاي المزرعة");
  await expect(composer).toHaveValue(text);
  await expect(page.locator(".reply-context")).toContainText("رسالة أقدم");
  await page.locator(".reply-context button").click();
  await expect(page.locator(".reply-context")).toHaveCount(0);
  await expect(composer).toHaveValue(text);
  expect(await page.evaluate(() => JSON.stringify([Object.entries(sessionStorage), Object.entries(localStorage)]))).not.toContain(text);
  expect(sends).toBe(0);
  await composer.fill("");
});

test("captures the light and dark inbox and detail in Arabic and English at mobile and desktop widths", async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  for (const locale of ["ar", "en"] as const) {
    const context = await browser.newContext({ colorScheme: "light" });
    await context.addInitScript(() => localStorage.setItem("nokmel-merchant-appearance", "system"));
    const page = await context.newPage();
    await login(page, "inbox-a@example.test", locale);
    await openStore(page, stores.inbox[locale], locale);
    const home = page.url();
    const inbox = new URL(home).pathname + "/conversations";
    for (const [width, height] of [[360, 640], [390, 844], [412, 915], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      await page.goto(home);
      const messageTask = page.locator('[data-merchant-v2-row="attention-conversations"]');
      await expect(messageTask).toBeVisible();
      await expect(messageTask.locator('[dir="ltr"]')).toHaveText("3");
      await expect(messageTask).toHaveAttribute("href", `${inbox}?view=waiting`);
      // The Home number counts only threads waiting for this merchant, not every thread.
      await expect(page.locator('[data-merchant-v2="home-m11"] a[data-merchant-v2-row^="attention-"]').last()).toHaveAttribute("href", `${inbox}?view=waiting`);
      await messageTask.click();
      await expectSettled(page).toHaveURL(`${inbox}?view=waiting`);
      await expect(page.locator(".conversation-row")).toHaveCount(3);
      await expect(page.locator('.conversation-row:not([data-status="waiting_for_merchant"])')).toHaveCount(0);
      // The normal navigation remains an unfiltered inbox.
      await openConversations(page, locale);
      const nav = page.getByRole("navigation", { name: labels[locale].nav });
      await expect(nav.getByRole("link")).toHaveCount(5);
      for (const checkWidth of [320, 360, 390, 768, 1280]) {
        await page.setViewportSize({ width: checkWidth, height: 900 });
        await expectNoHorizontalScroll(page, checkWidth);
      }
      await page.setViewportSize({ width, height });
      await expect(page.locator(".conversation-row")).toHaveCount(5);
      await expect(page.getByTestId("waiting-count")).toHaveText("3");
      if (width <= 412) {
        await page.evaluate(() => window.scrollTo(0, 0));
        const first = page.locator(".conversation-row").first();
        await expect.poll(() => first.evaluate(el =>
          el.getBoundingClientRect().top + 44 <= document.querySelector('[data-merchant-v2="nav"]')!.getBoundingClientRect().top,
        )).toBe(true);
      }
      await expectNoHorizontalScroll(page, width);
      await page.screenshot({
        path: testInfo.outputPath(`inbox-${locale}-${width}.png`),
        fullPage: true,
      });
      await page.emulateMedia({ colorScheme: "dark" });
      await expect(page.locator("body")).toHaveCSS("background-color", "rgb(18, 26, 41)");
      await expectNoHorizontalScroll(page, width);
      await page.screenshot({
        path: testInfo.outputPath(`inbox-${locale}-${width}-dark.png`),
        fullPage: true,
      });

      await openFirstMatching(page, locale === "ar" ? "طلب" : "Order");
      await expect(page.locator("body")).toHaveCSS("background-color", "rgb(18, 26, 41)");
      await expectNoHorizontalScroll(page, width);
      await expect(nav.getByRole("link", { name: labels[locale].navConversations })).toHaveAttribute("aria-current", "page");
      if (width <= 412) {
        await page.evaluate(() => window.scrollTo(0, 0));
        const history = page.locator(".conversation-history");
        await expect.poll(() => history.evaluate(el =>
          el.getBoundingClientRect().top + 44 <= document.querySelector('[data-merchant-v2="nav"]')!.getBoundingClientRect().top,
        )).toBe(true);
        await page.getByRole("button", { name: labels[locale].composer, exact: true }).click();
        await expect(page.getByRole("textbox", { name: labels[locale].composer })).toBeFocused();
        await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); window.scrollTo(0, 0); });
      }
      await expect(page.locator(".delivery-unknown")).toBeVisible();
      await expect(page.locator(".delivery-unknown")).toContainText(
        locale === "ar" ? "نتيجة التسليم غير معروفة" : "Delivery result unknown",
      );
      await expect(page.getByRole("link", { name: locale === "ar" ? "عرض الطلب" : "View order" }))
        .toHaveAttribute("href", new RegExp(`/${locale}/app/stores/${storeIdOf(page)}/orders/[0-9a-f-]+$`));
      await page.screenshot({
        path: testInfo.outputPath(`detail-${locale}-${width}-dark.png`),
        fullPage: true,
      });
      await page.emulateMedia({ colorScheme: "light" });
      await expect(page.locator("body")).toHaveCSS("background-color", "rgb(245, 247, 251)");
      await page.screenshot({
        path: testInfo.outputPath(`detail-${locale}-${width}.png`),
        fullPage: true,
      });
    }
    await context.close();
  }

  const narrow = await browser.newContext({ viewport: { width: 320, height: 800 } });
  const page = await narrow.newPage();
  await login(page, "inbox-a@example.test", "ar");
  await openStore(page, stores.inbox.ar, "ar");
  await openConversations(page, "ar");
  await expectNoHorizontalScroll(page, 320);
  await narrow.close();
});

test("AR mobile: ordering, history position, keyboard reply and safe retry after a lost response", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "inbox-a@example.test", "ar");
  await openStore(page, stores.inbox.ar, "ar");
  await openConversations(page, "ar");

  await expect(page.getByTestId("waiting-count")).toHaveText("3");
  const rows = page.locator(".conversation-row");
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText("Sara");
  const rowRef = rows.nth(0).locator(".conversation-buyer-ref");
  await expect(rowRef).toHaveAttribute("dir", "ltr");
  await expect(rowRef).toHaveText(/^#[0-9a-f]{8}$/);
  const buyerRef = (await rowRef.textContent())!;
  await expect(rows.nth(0)).toContainText("منتج: شاي المزرعة");
  await expect(rows.nth(0)).toContainText("تحتاج إلى رد");
  await expect(rows.nth(1)).toContainText("Omar");
  await expect(rows.nth(1)).toContainText("طلب #");
  await expect(rows.nth(1)).toContainText("تحتاج إلى رد");
  await expect(rows.nth(2)).toContainText("تحتاج إلى رد");
  await expect(rows.nth(3)).toContainText("بانتظار العميل");
  await expect(rows.nth(4)).toContainText("مغلقة");
  await expect(rows.nth(0)).toContainText("لم تُسلَّم: لا يوجد مسار تسليم متاح");
  await expectNoHorizontalScroll(page, 360);

  await openFirstMatching(page, "منتج: شاي المزرعة");
  const header = page.getByTestId("conversation-detail").getByRole("heading", { level: 1 });
  await expect(header).toContainText("Sara");
  await expect(header.locator(".conversation-buyer-ref")).toHaveAttribute("dir", "ltr");
  await expect(header.locator(".conversation-buyer-ref")).toHaveText(buyerRef);
  await expect(page.getByRole("link", { name: "عرض المنتج" }))
    .toHaveAttribute("href", new RegExp(`/ar/app/stores/${storeIdOf(page)}/products/[0-9a-f-]+$`));
  const card = page.locator('[data-merchant-v2="thread-product"]');
  await expect(card).toBeVisible();
  await card.locator("summary").click();
  await expect(card.getByText(/السعر والمخزون/)).toBeVisible();
  const price = (await card.locator("strong bdi").innerText()).trim();
  const priceDraft = page.locator("#conversation-reply");
  await priceDraft.fill("السعر");
  await page.locator('[data-merchant-v2="insert-product-price"]').click();
  await expect(priceDraft).toHaveValue("السعر " + price);
  await expect(priceDraft).toBeFocused();
  await priceDraft.fill("");
  await card.locator("summary").click();
  await expect(page.locator(".message")).toHaveCount(25);
  const history = page.locator(".conversation-history");
  const oldestInitially = page.locator(".message").first();
  const oldestId = await oldestInitially.getAttribute("data-message-id");
  const anchor = page.locator(`[data-message-id="${oldestId}"]`);
  await history.evaluate((element) => { element.scrollTop = 0; });
  const anchorOffset = () => anchor.evaluate((element) =>
    Math.round(element.getBoundingClientRect().top - element.closest(".conversation-history")!.getBoundingClientRect().top) || 0);
  const offset = await anchorOffset();
  const loadOlder = page.getByRole("button", { name: labels.ar.loadOlder });
  await page.route((url) => url.pathname.includes("/api/stores/") && url.searchParams.has("cursor"),
    (route) => route.abort(), { times: 1 });
  await loadOlder.click();
  await expect(page.getByTestId("conversation-detail").getByRole("alert")).toContainText("تعذّر تحميل الرسائل الأقدم.");
  await expect(page.locator(".message")).toHaveCount(25);
  await loadOlder.click();
  await expectSettled(page.locator(".message")).toHaveCount(31);
  await expect(page.locator(".message").first()).toContainText("سؤال رقم 1");
  await expect.poll(anchorOffset).toBe(offset);
  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalScroll(page, 320);
  await page.setViewportSize({ width: 360, height: 800 });

  const target = page.locator(".message").first();
  const targetId = await target.getAttribute("data-message-id");
  const reply = target.getByRole("button", { name: "الرد على هذه الرسالة" });
  await reply.focus();
  await reply.press("Enter");
  const composer = page.getByLabel(labels.ar.composer);
  await expect(composer).toBeFocused();
  const text = "هذا رد تجريبي من لوحة التحكم";
  await composer.fill(text);

  const submissions: { text: string; parentId: string; operationKey: string }[] = [];
  await page.route("**/api/stores/*/conversations/*/messages", async (route) => {
    submissions.push(route.request().postDataJSON());
    if (submissions.length === 1) {
      const committed = await route.fetch();
      expect(committed.ok()).toBe(true);
      await route.abort();
    } else {
      await route.continue();
    }
  });
  await composer.evaluate((element: HTMLTextAreaElement) => {
    element.form?.requestSubmit();
    element.form?.requestSubmit();
  });
  await expectSettled(page.locator(".state-message-error")).toContainText("بقي نصك محفوظًا");
  expect(submissions).toHaveLength(1);
  await expect(composer).toHaveValue(text);
  await expect(composer).toBeFocused();
  await expect(page.locator(".reply-context")).toContainText("سؤال رقم 1");
  const refresh = page.getByRole("button", { name: "تحديث المحادثة", exact: true });
  const refreshPath = new URL(page.url()).pathname.replace(/^\/ar\/app/, "/api");
  await page.route((url) => url.pathname === refreshPath && !url.search,
    (route) => route.abort(), { times: 1 });
  await refresh.focus();
  await refresh.press("Enter");
  await expectSettled(page.getByTestId("conversation-detail").getByRole("alert"))
    .toContainText("تعذّر تحديث المحادثة.");
  await expect(refresh).toBeFocused();
  await expect(composer).toHaveValue(text);
  await expect(page.locator(".reply-context")).toContainText("سؤال رقم 1");
  await expect(page.locator(".message")).toHaveCount(31);

  await refresh.press("Enter");
  await expectSettled(page.locator(".message")).toHaveCount(32);
  await expect(page.locator(".reply-context")).toContainText("سؤال رقم 1");
  await expect(composer).toHaveValue(text);
  await composer.press("Control+Enter");
  await expectSettled(page.locator(".state-message-success")).toBeVisible();
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toMatchObject({ parentId: targetId, text });
  expect(submissions[1]).toEqual(submissions[0]);
  await expect(page.locator(".message")).toHaveCount(32);
  await expect(composer).toHaveValue("");
  await expect(page.locator(".message").last()).toContainText("هذا رد تجريبي من لوحة التحكم");
  await expect(page.locator(".message").last().locator("blockquote")).toContainText("سؤال رقم 1");
  await expect(page.locator(".message").last()).toContainText("أُرسلت إلى تيليجرام");
  await expect(page.locator(".conversation-toolbar-state")).toContainText("بانتظار العميل");
  await page.screenshot({
    path: testInfo.outputPath("reply-ar-360.png"),
    fullPage: true,
  });
});

test("EN desktop: unknown and blocked delivery are distinct; close/reopen; dashboard reply works", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page, "inbox-a@example.test", "en");
  await openStore(page, stores.inbox.en, "en");
  await openConversations(page, "en");

  const details = page.locator(".merchant-readiness-details");
  await expect(details).not.toHaveAttribute("open", "");
  await details.locator("summary").click();
  await expect(details.locator(".readiness-grid")).toBeVisible();
  await expect(page.locator(".readiness-panel")).toContainText("Primary route");
  await expect(page.locator(".readiness-panel")).toContainText("Dashboard only");
  await expect(page.locator(".readiness-panel")).toContainText("Waiting for pairing");
  await expect(page.locator(".readiness-panel")).toContainText("Store bot fallback consent");
  await expect(page.locator(".readiness-panel")).toContainText("Notification bot: No");
  await expect(page.locator(".form-notice").first()).toContainText("No merchant notification route");

  await openFirstMatching(page, "General store inquiry");
  await expect(page.locator(".message").filter({
    has: page.locator(".message-text", { hasText: "من العاشرة صباحًا حتى السادسة مساءً" }),
  }))
    .toContainText("The recipient blocked the bot");

  await page.getByRole("link", { name: labels.en.back }).click();
  await expect(page).toHaveURL(/\/conversations$/);
  await openFirstMatching(page, "Order #");

  const unknown = page.locator(".message").filter({
    has: page.locator(".message-text", { hasText: "نجهّز الطلب صباح الغد" }),
  });
  await expect(unknown.locator(".delivery-unknown")).toBeVisible();
  await expect(unknown.getByRole("button", { name: "Retry delivery" })).toHaveCount(0);
  await expect(unknown).toContainText("Delivery result unknown");
  await expect(unknown).toContainText("Telegram may have delivered this");

  const composer = page.getByRole("textbox", { name: labels.en.composer });
  await page.context().setOffline(true);
  await composer.fill("Draft while offline");
  await expect(page.getByRole("button", { name: labels.en.send })).toBeDisabled();
  await expect(page.getByRole("button", { name: labels.en.close })).toBeDisabled();
  await composer.press("Control+Enter");
  await expect(composer).toHaveValue("Draft while offline");
  await page.context().setOffline(false);
  await expect(page.getByRole("button", { name: labels.en.send })).toBeEnabled();
  await sendReply(page, "en", "A dashboard reply without a merchant bot");
  await expect(page.locator(".message").last()).toContainText("A dashboard reply without a merchant bot");
  await expect(page.locator(".message").last()).toContainText("Sent to Telegram");
  await expect(page.locator(".conversation-toolbar-state")).toContainText("Waiting for customer");

  await page.getByRole("button", { name: labels.en.close }).click();
  await expectSettled(page.locator(".conversation-toolbar-state")).toContainText("Closed");
  await expect(page.locator(".composer")).toHaveCount(0);
  await expect(page.locator(".composer-closed")).toContainText("This conversation is closed");
  await page.screenshot({
    path: testInfo.outputPath("closed-en-1280.png"),
    fullPage: true,
  });
  await page.locator(".composer-closed").getByRole("button", { name: labels.en.reopen }).click();
  await expect(page.locator(".conversation-toolbar-state")).toContainText("Waiting for customer");
  await expect(page.getByLabel(labels.en.composer)).toBeVisible();
  await expect(page.getByRole("button", { name: labels.en.close })).toBeFocused();
  await expectNoHorizontalScroll(page, 1280);

  await page.getByRole("button", { name: labels.en.close }).click();
  await expect(page.locator(".conversation-toolbar-state")).toContainText("Closed");
  const storeId = storeIdOf(page);
  const conversationId = new URL(page.url()).pathname.split("/").at(-1)!;
  const historyPath = `/api/stores/${storeId}/conversations/${conversationId}`;
  const { conversation, messages } = await (await page.request.get(historyPath)).json();
  const connection = createDatabase(process.env.CONVERSATIONS_E2E_DATABASE_URL!);
  try {
    // The native Telegram adapter is covered separately; persist the same
    // canonical buyer reply in this synthetic store without a network send.
    await appendReply(connection.db, {
      storeId,
      conversationId,
      actor: {
        kind: "buyer",
        buyerId: conversation.buyerId,
        channel: async (_tx, scopedStoreId) => { expect(scopedStoreId).toBe(storeId); },
      },
      source: { kind: "channel", endpoint: "e2e-inbound", updateKey: crypto.randomUUID(), messageKey: crypto.randomUUID() },
      text: "Inbound fixture reopened the conversation",
      parentId: messages.at(-1).id,
      route: { kind: "unavailable" },
    });
  } finally {
    await connection.close();
  }
  await page.getByRole("button", { name: "Refresh conversation", exact: true }).click();
  await expect(page.locator(".conversation-toolbar-state")).toContainText("Needs reply");
  await expect(page.locator(".message-text").last()).toHaveText("Inbound fixture reopened the conversation");
  await expect(page.getByLabel(labels.en.composer)).toBeVisible();
});

test("R08: the Conversations shortcut stays private and resolves only eligible stores", async ({ page, browser }) => {
  test.setTimeout(150_000);
  const databaseUrl = process.env.CONVERSATIONS_E2E_DATABASE_URL!;
  expect(new URL(databaseUrl).hostname).toMatch(/^(?:localhost|127\.0\.0\.1|\[::1\])$/u);
  await page.setViewportSize({ width: 390, height: 844 });
  const shortcut = "/ar/app/shortcuts/conversations";
  const arabic = "/ar/app/manifest.webmanifest";
  const english = "/en/app/manifest.webmanifest";
  const arOrders = [{ name: "الطلبات", url: "/ar/app/shortcuts/orders" }];
  expect((await (await page.request.get(arabic)).json()).shortcuts).toEqual(arOrders);

  // Opening a previously installed shortcut signed out must keep only the
  // generic destination, not the old account or its store in the login URL.
  await page.goto(shortcut);
  await expectSettled(page).toHaveURL(/\/ar\/login\?next=/);
  expect([...new URL(page.url()).searchParams]).toEqual([["next", shortcut]]);
  await page.getByLabel(labels.ar.email).fill("inbox-a@example.test");
  await page.getByLabel(labels.ar.password).fill(password);
  await page.getByRole("button", { name: labels.ar.signIn }).click();
  await expectSettled(page).toHaveURL(/\/ar\/app\/stores\/[a-f0-9-]+\/conversations$/);
  const first = storeIdOf(page);
  await expect(page.getByRole("heading", { name: "المحادثات", level: 1 })).toBeVisible();

  for (const [path, expected] of [
    [arabic, [...arOrders, { name: "المحادثات", url: shortcut }]],
    [english, [
      { name: "Orders", url: "/en/app/shortcuts/orders" },
      { name: "Conversations", url: "/en/app/shortcuts/conversations" },
    ]],
  ] as const) {
    const manifest = await page.request.get(path);
    expect(manifest.ok()).toBe(true);
    expect(manifest.headers()["cache-control"]).toContain("private, no-store");
    expect(manifest.headers().vary?.toLowerCase()).toContain("cookie");
    expect((await manifest.json()).shortcuts).toEqual(expected);
  }

  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const otherPage = await other.newPage();
    await login(otherPage, "inbox-b@example.test", "en");
    await openStore(otherPage, stores.other.en, "en");
    const otherStore = storeIdOf(otherPage);
    expect(otherStore).not.toBe(first);
    await otherPage.goto(`/en/app/shortcuts/conversations?storeId=${first}`);
    await expectSettled(otherPage).toHaveURL(`/en/app/stores/${otherStore}/conversations`);
    expect((await otherPage.request.get(`/api/stores/${first}/conversations`)).status()).toBe(403);
  } finally {
    await other.close();
  }

  // Change only the disposable fixture. Simulate retaining the shortcut after
  // access changes, while still having a store that is outside the pilot.
  const connection = createDatabase(databaseUrl);
  let outside: string | undefined;
  try {
    outside = await connection.db.transaction(async (tx) => {
      const [revoked] = await tx.execute<{ user_id: string }>(sql`
        update memberships set status = 'revoked', revoked_at = now()
        where store_id = ${first} and status = 'active'
          and user_id = (select id from users where email = 'inbox-a@example.test')
        returning user_id
      `);
      if (!revoked) throw new Error("Expected an active synthetic membership.");
      const [store] = await tx.execute<{ id: string }>(sql`
        with fixture as (
          insert into stores (name, status, created_by)
          values ('Outside shortcut pilot fixture', 'active', ${revoked.user_id})
          returning id, created_by
        )
        insert into memberships (store_id, user_id, role)
        select id, created_by, 'owner' from fixture returning store_id as id
      `);
      return store.id;
    });
    expect((await (await page.request.get(arabic)).json()).shortcuts).toEqual(arOrders);
    await page.goto(shortcut);
    await expectSettled(page).toHaveURL(`/ar/app/stores/${outside}`);
    await expect(page.locator('[data-merchant-v2="store-name"]')).toHaveText("Outside shortcut pilot fixture");
    await page.goto(`/ar/app/stores/${outside}/conversations`);
    await expect(page.getByRole("heading", { name: "المحادثات غير مفعّلة لهذا المتجر." })).toBeVisible();
    expect((await page.request.get(`/api/stores/${outside}/conversations`)).status()).toBe(404);
  } finally {
    try {
      if (outside) {
        await connection.db.transaction(async (tx) => {
          await tx.execute(sql`delete from stores where id = ${outside} and name = 'Outside shortcut pilot fixture'`);
          await tx.execute(sql`
            update memberships set status = 'active', revoked_at = null
            where store_id = ${first}
              and user_id = (select id from users where email = 'inbox-a@example.test')
          `);
        });
      }
    } finally {
      await connection.close();
    }
  }
});

test("mobile inbox can focus on waiting threads and keeps the filter after refresh and back", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "inbox-a@example.test", "ar");
  await openStore(page, stores.inbox.ar, "ar");
  await openConversations(page, "ar");
  const storeId = storeIdOf(page);
  const inbox = `/ar/app/stores/${storeId}/conversations`;
  const filters = page.getByRole("navigation", { name: "تصفية المحادثات" });
  const waiting = filters.getByRole("link", { name: "بانتظار ردك", exact: true });
  await waiting.click();
  await expectSettled(page).toHaveURL(`${inbox}?view=waiting`);
  await expect(waiting).toHaveAttribute("aria-current", "page");
  const rows = page.locator(".conversation-row");
  const count = Number(await page.getByTestId("waiting-count").textContent());
  expect(count).toBeGreaterThan(0);
  await expect(rows).toHaveCount(count);
  await expect(page.locator('.conversation-row:not([data-status="waiting_for_merchant"])')).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);

  const refresh = page.waitForResponse((response) => response.url().endsWith(`/api/stores/${storeId}/conversations?view=waiting`));
  await page.locator(".inbox-panel").getByRole("button").click();
  expect((await refresh).ok()).toBe(true);
  await expect(rows).toHaveCount(count);
  await rows.first().click();
  await expect(page).toHaveURL(/inboxView=waiting$/);
  const back = page.getByRole("link", { name: labels.ar.back });
  await expect(back).toHaveAttribute("href", `${inbox}?view=waiting`);
  await back.click();
  await expect(waiting).toHaveAttribute("aria-current", "page");
  await filters.getByRole("link", { name: "كل المحادثات", exact: true }).click();
  await expect(page).toHaveURL(inbox);
  await expect(page.locator('.conversation-row:not([data-status="waiting_for_merchant"])').first()).toBeVisible();
});

test("an inbox page restores its cursor after reading a conversation", async ({ page }) => {
  await login(page, "inbox-a@example.test", "en");
  await openStore(page, stores.inbox.en, "en");
  const storeId = storeIdOf(page);
  const response = await page.request.get(`/api/stores/${storeId}/conversations?limit=1`);
  expect(response.ok()).toBe(true);
  const { nextCursor, waitingForMerchant, items } = await response.json();
  expect(nextCursor).toBeTruthy();
  const inbox = `/en/app/stores/${storeId}/conversations`;
  const firstRow = page.locator(`a.conversation-row[href*="/${items[0].id}"]`);
  await page.goto(`${inbox}?cursor=expired`);
  await expect(page).toHaveURL(inbox);
  await expect(firstRow).toBeVisible();

  const olderInbox = `${inbox}?cursor=${nextCursor}`;
  await page.goto(olderInbox);
  await expect(page.getByTestId("waiting-count")).toHaveText(String(waitingForMerchant));
  await expect(firstRow).toHaveCount(0);
  const refresh = page.getByRole("button", { name: "Refresh", exact: true });
  const refreshPath = `/api/stores/${storeId}/conversations?cursor=${nextCursor}`;
  const rows = page.locator(".conversation-row");
  const previousRows = await rows.allTextContents();
  let releaseFailure!: () => void;
  const failAfterLoading = new Promise<void>((resolve) => { releaseFailure = resolve; });
  await page.route((url) => url.pathname + url.search === refreshPath, async (route) => {
    await failAfterLoading;
    await route.fulfill({ status: 503, json: { error: { code: "internal" } } });
  }, { times: 1 });
  await refresh.focus();
  await refresh.press("Enter");
  try {
    await expect(refresh).toHaveAttribute("aria-busy", "true");
    await expect(page.getByText("Loading…", { exact: true })).toBeVisible();
  } finally {
    releaseFailure();
  }
  const error = page.locator(".inbox-panel").getByRole("alert");
  await expect(error).toHaveText("Couldn’t load conversations.");
  await expect(refresh).toBeFocused();
  await expect(rows).toHaveText(previousRows);
  await expect(page).toHaveURL(olderInbox);

  const retry = page.waitForResponse((response) => response.url().endsWith(refreshPath));
  await refresh.press("Enter");
  expect((await retry).ok()).toBe(true);
  await expect(error).toHaveCount(0);
  await expect(refresh).toBeFocused();
  await expect(rows).toHaveText(previousRows);
  await expect(page).toHaveURL(olderInbox);
  const row = page.locator(".conversation-row").first();
  await row.focus();
  await row.press("Enter");
  await expect(page.getByTestId("conversation-detail")).toBeVisible();
  const back = page.getByRole("link", { name: labels.en.back });
  await expect(back).toHaveAttribute("href", olderInbox);
  await back.click();
  await expect(page).toHaveURL(new RegExp(`\\?cursor=${nextCursor}$`));
});

test("an authorized store outside the pilot cannot open an inbox or a thread", async ({ page }) => {
  await login(page, "inbox-a@example.test", "en");
  const connection = createDatabase(process.env.CONVERSATIONS_E2E_DATABASE_URL!);
  try {
    const [store] = await connection.db.execute<{ id: string }>(sql`
      with fixture as (
        insert into stores (name, status, created_by)
        select 'Outside pilot fixture', 'active', id from users where email = 'inbox-a@example.test'
        returning id, created_by
      )
      insert into memberships (store_id, user_id, role)
      select id, created_by, 'owner' from fixture returning store_id as id
    `);
    const base = `/en/app/stores/${store.id}/conversations`;
    await page.goto(base);
    await expect(page.getByRole("heading", { name: "Conversations are not enabled for this store." })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Store navigation" })
      .getByRole("link", { name: "Messages", exact: true })).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Store navigation" })
      .getByRole("link", { name: "Conversations", exact: true })).toHaveCount(0);
    await expect(page.locator('[data-merchant-v2-nav="conversations"]')).toHaveCount(0);
    await expect(page.getByTestId("waiting-count")).toHaveCount(0);
    await page.goto(`${base}/${crypto.randomUUID()}`);
    await expect(page.getByRole("heading", { name: "Conversations are not enabled for this store." })).toBeVisible();
    await expect(page.locator(".conversation-thread")).toHaveCount(0);
    expect((await page.request.get(`/api/stores/${store.id}/conversations`)).status()).toBe(404);
  } finally {
    await connection.close();
  }
});

test("duplicate dashboard submit is idempotent in the browser", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "inbox-a@example.test", "ar");
  await openStore(page, stores.inbox.ar, "ar");
  await openConversations(page, "ar");
  await openFirstMatching(page, "هل يمكن إضافة كيس شاي مجاني؟");

  const storeId = storeIdOf(page);
  const conversationId = new URL(page.url()).pathname.split("/").at(-1)!;
  const parentId = await page.locator(".message").last().getAttribute("data-message-id");
  expect(parentId).toBeTruthy();
  const csrf = csrfFromCookie(await page.evaluate(() => document.cookie));
  const result = await page.evaluate(async (input) => {
    const response = async () => fetch(
      `/api/stores/${input.storeId}/conversations/${input.conversationId}/messages`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-nokmel-csrf": input.csrf },
        body: JSON.stringify({
          text: "رسالة تكرار واحدة فقط",
          parentId: input.parentId,
          operationKey: input.key,
        }),
      },
    ).then(async (res) => ({ status: res.status, body: await res.json() }));
    const first = await response();
    const second = await response();
    return { first, second };
  }, { storeId, conversationId, parentId, csrf, key: crypto.randomUUID() });

  expect(result.first.status).toBe(200);
  expect(result.second.status).toBe(200);
  expect(result.second.body.replayed).toBe(true);
  expect(result.second.body.message.id).toBe(result.first.body.message.id);
  await page.reload();
  await page.waitForFunction(() => document.querySelector(".composer"));
  await expect(page.getByText("رسالة تكرار واحدة فقط")).toHaveCount(1);
});

for (const locale of ["ar", "en"] as const) {
  test(`active-store viewer remains read only after refreshing messages (${locale})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, "inbox-viewer@example.test", locale);
    await openStore(page, stores.inbox[locale], locale);
    await openConversations(page, locale);
    const roleNotice = locale === "ar" ? "يمكنك مراجعة الرسائل دون الرد" : "You can review messages but cannot reply";
    await expect(page.getByText(roleNotice, { exact: false })).toBeVisible();
    await openFirstMatching(page, locale === "ar" ? "منتج: شاي المزرعة" : "Product: Farm tea");
    await expect(page.getByText(roleNotice, { exact: false })).toBeVisible();
    await expect(page.getByLabel(labels[locale].composer)).toHaveCount(0);
    await expect(page.getByRole("button", { name: labels[locale].close, exact: true })).toHaveCount(0);
    const refresh = page.getByRole("button", { name: locale === "ar" ? "تحديث المحادثة" : "Refresh conversation", exact: true });
    const read = page.waitForResponse(res => res.request().method() === "GET"
      && res.url().includes(`/api/stores/${storeIdOf(page)}/conversations/`));
    await refresh.click();
    const response = await read;
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({ readOnly: true, readOnlyReason: "viewer" });
    await expect(page.getByLabel(labels[locale].composer)).toHaveCount(0);
    await expect(page.getByRole("button", { name: labels[locale].close, exact: true })).toHaveCount(0);
    await expectNoHorizontalScroll(page, 390);
  });
}

test("viewer never receives temporary Telegram linking material in JSON or the server-rendered payload", async ({ browser }) => {
  let settingsPath: string;
  let channelPath: string;
  const owner = await browser.newContext();
  try {
    const page = await owner.newPage();
    await login(page, "linking-owner@example.test", "en");
    await openStore(page, "Private Linking Fixture", "en");
    const storeId = storeIdOf(page);
    settingsPath = `/en/app/stores/${storeId}/settings/telegram`;
    channelPath = `/api/stores/${storeId}/channel`;
    const [html, channel] = await Promise.all([owner.request.get(settingsPath), owner.request.get(channelPath)]);
    expect(html.status()).toBe(200);
    expect(await html.text()).toContain(viewerTelegramFixture.storefront);
    expect(channel.status()).toBe(200);
    expect(await channel.text()).toContain(viewerTelegramFixture.storefront);
  } finally {
    await owner.close();
  }

  const viewer = await browser.newContext();
  try {
    const page = await viewer.newPage();
    await login(page, "inbox-viewer@example.test", "en");
    const [html, channel] = await Promise.all([viewer.request.get(settingsPath), viewer.request.get(channelPath)]);
    expect(html.status()).toBe(200);
    expect(channel.status()).toBe(200);
    const serverPayload = await html.text();
    const channelRaw = await channel.text();
    expect(serverPayload).toContain("Your access to this store is read only.");
    // The raw document includes Next's serialized Server Component props, so
    // CSS-disabled/hidden controls alone cannot satisfy this assertion.
    for (const marker of Object.values(viewerTelegramFixture)) {
      expect(serverPayload).not.toContain(marker);
      expect(channelRaw).not.toContain(marker);
    }
    expect(JSON.parse(channelRaw)).toMatchObject({ status: {
      attempt: { state: "candidate_recorded", deepLink: null, candidate: null },
    } });
  } finally {
    await viewer.close();
  }
});

test("read-only store can review but cannot reply and the server rejects the write", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "inbox-readonly@example.test", "ar");
  await openStore(page, stores.readOnly.ar, "ar");
  await openConversations(page, "ar");
  await expect(page.locator(".form-notice").first()).toContainText("المتجر موقوف");
  await expect(page.locator(".composer")).toHaveCount(0);

  await openFirstMatching(page, "استفسار تجريبي لمتجر موقوف");
  await expect(page.locator(".composer")).toHaveCount(0);
  await expect(page.locator(".composer-closed")).toHaveCount(0);
  const storeId = storeIdOf(page);
  const conversationId = new URL(page.url()).pathname.split("/").at(-1)!;
  const csrf = csrfFromCookie(await page.evaluate(() => document.cookie));
  const response = await page.evaluate(async (input) => {
    const result = await fetch(
      `/api/stores/${input.storeId}/conversations/${input.conversationId}/messages`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-nokmel-csrf": input.csrf },
        body: JSON.stringify({
          text: "must be denied",
          parentId: input.parentId,
          operationKey: input.key,
        }),
      },
    );
    return { status: result.status, body: await result.json() };
  }, { storeId, conversationId, parentId: await page.locator(".message").last().getAttribute("data-message-id"), csrf, key: crypto.randomUUID() });
  expect(response.status).toBe(403);
  expect(response.body.error.code).toBe("store_suspended");
});

test("a merchant from another store cannot read or reply to this store's conversations", async ({ browser }) => {
  const discover = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const discoverPage = await discover.newPage();
  await login(discoverPage, "inbox-a@example.test", "en");
  await openStore(discoverPage, stores.inbox.en, "en");
  await openConversations(discoverPage, "en");
  const inboxStoreId = storeIdOf(discoverPage);
  const conversationHref = await discoverPage.locator(".conversation-row").first().getAttribute("href");
  expect(conversationHref).toBeTruthy();
  await discover.close();

  const intruder = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await intruder.newPage();
  await login(page, "inbox-b@example.test", "en");
  await openStore(page, stores.other.en, "en");
  await openConversations(page, "en");
  await expect(page.locator(".readiness-panel")).toContainText("Notification bot");
  await expect(page.locator(".readiness-panel")).toContainText("Ready");
  await expect(page.locator(".readiness-panel")).toContainText("Primary route");
  await expect(page.getByTestId("waiting-count")).toHaveText("1");
  const listResponse = await page.goto(`/en/app/stores/${inboxStoreId}/conversations`);
  expect(listResponse?.status()).toBe(404);
  const detailResponse = await page.goto(conversationHref!);
  expect(detailResponse?.status()).toBe(404);

  const api = await page.evaluate(async (storeId) => {
    const response = await fetch(`/api/stores/${storeId}/conversations`);
    return { status: response.status, body: await response.json() };
  }, inboxStoreId);
  expect(api.status).toBe(403);
  expect(api.body.error.code).toBe("forbidden");
  await intruder.close();
});

test("C22: user text is rendered as plain text, not HTML", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "inbox-a@example.test", "ar");
  await openStore(page, stores.inbox.ar, "ar");
  await openConversations(page, "ar");
  await openFirstMatching(page, "سلة المشتري · 1 منتج");

  const payload = "<img src=x onerror=\"window.__xss=1\">نص عادي";
  await sendReply(page, "ar", payload);
  await expect(page.getByText(payload)).toBeVisible();
  await expect(page.locator(".message-text", { hasText: "<img src=x" })).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
});

test("the owner can open Telegram pairing from the inbox", async ({ page }) => {
  await login(page, "inbox-a@example.test", "en");
  await openStore(page, stores.inbox.en, "en");
  await openConversations(page, "en");
  await page.locator('a[href$="#conversation-pairing"]').click();
  const settings = page.locator("#conversation-pairing");
  await expectSettled(settings).toHaveAttribute("open", "");
  await expect(settings.getByText("Additional conversation settings", { exact: true })).toBeVisible();
  await expect(settings.getByText(/Customer messages always appear in the dashboard/)).toBeVisible();
  await expect(settings.getByText(/This does not change order or transfer alerts/)).toBeVisible();
  await expect(settings.getByRole("radio")).toHaveCount(3);
  const backup = settings.getByRole("radio", { name: /with the Store Bot as backup/ });
  if (!(await backup.isChecked())) {
    await backup.check();
    await settings.getByRole("button", { name: "Save changes" }).click();
    await expectSettled(settings.getByText("Saved.", { exact: true })).toBeVisible();
  }
  const assistant = settings.getByRole("group", { name: "Merchant Assistant", exact: true });
  await expect(assistant.getByRole("button", { name: "Link receiving account" })).toHaveCount(0);
  await expect(assistant.getByRole("button", { name: "Stop receiving messages here" })).toHaveCount(0);
  const storeBot = settings.getByRole("group", { name: "Store Bot (fallback)", exact: true });
  // No confirmed owner link: the secure pairing flow is only revealed on demand.
  await expect(storeBot.getByRole("button", { name: "Enable message delivery" })).toHaveCount(0);
  await expect(storeBot.getByLabel("Confirmation code from the bot")).toHaveCount(0);
  await storeBot.getByRole("button", { name: "Link receiving account" }).click();
  await expectSettled(storeBot.getByRole("link", { name: "Open Telegram" }))
    .toHaveAttribute("href", /^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=conv_/);
  await expect(storeBot.getByRole("button", { name: "Confirm pairing" })).toBeDisabled();
});

test("the Merchant Assistant card states the server-computed conversation destination and consent state", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "inbox-b@example.test", "en");
  await openStore(page, stores.other.en, "en");
  await page.goto(`/en/app/stores/${storeIdOf(page)}/settings/telegram`);
  const panel = page.locator(".notification-panel");
  await expectSettled(panel.getByRole("heading", { name: "Merchant Assistant" })).toBeVisible();
  // The server-computed destination is shown next to the assistant card and
  // the assistant is marked conversation-ready from its consent binding.
  await expect(panel.getByText(/Customer conversations currently go to/)).toBeVisible();
  await expect(panel.getByText(/Merchant Assistant — Assistant: Ready/)).toBeVisible();
  await expect(panel.getByText(/ready to receive customer conversations/)).toBeVisible();
  await expectNoHorizontalScroll(page, 360);

  // The same page in Arabic states the same server truth.
  await page.goto(`/ar/app/stores/${storeIdOf(page)}/settings/telegram`);
  await expectSettled(panel.getByRole("heading", { name: "مساعد متجرك" })).toBeVisible();
  await expect(panel.getByText(/محادثات العملاء تصل الآن إلى/)).toBeVisible();
  await expect(panel.getByText(/المساعد جاهز لاستقبال محادثات العملاء/)).toBeVisible();
  await expectNoHorizontalScroll(page, 360);
});

test("a store without a conversation-ready assistant shows the honest destination", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "inbox-a@example.test", "en");
  await openStore(page, stores.inbox.en, "en");
  await page.goto(`/en/app/stores/${storeIdOf(page)}/settings/telegram`);
  const panel = page.locator(".notification-panel");
  await expectSettled(panel.getByRole("heading", { name: "Merchant Assistant" })).toBeVisible();
  await expect(panel.getByText(/Customer conversations currently go to/)).toBeVisible();
  await expect(panel.getByText(/Dashboard only — Assistant: Not configured/)).toBeVisible();
  const additional = panel.locator("#conversation-pairing");
  await expect(additional).not.toHaveAttribute("open", "");
  await expect(additional.getByRole("group", { name: "Store Bot (fallback)" })).toBeHidden();
  await expect(additional.getByLabel("Confirmation code from the bot")).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);
});

test("a waiting-thread deep link survives signing in and returns to the same filtered inbox", async ({ browser }) => {
  const source = await browser.newContext();
  const page = await source.newPage();
  await login(page, "inbox-a@example.test", "en");
  await openStore(page, stores.inbox.en, "en");
  const inbox = new URL(page.url()).pathname + "/conversations?view=waiting";
  await page.goto(inbox);
  const row = page.locator(".conversation-row").first();
  await expect(row).toBeVisible();
  await row.click();
  await expectSettled(page).toHaveURL(/inboxView=waiting$/);
  const target = new URL(page.url());
  await source.close();

  const fresh = await browser.newContext();
  const resume = await fresh.newPage();
  await resume.goto(target.pathname + target.search);
  await expectSettled(resume).toHaveURL(/\/en\/login\?next=/);
  expect(new URL(resume.url()).searchParams.get("next")).toBe(target.pathname + target.search);
  await resume.getByLabel("Email").fill("inbox-a@example.test");
  await resume.getByLabel("Password").fill(password);
  await resume.getByRole("button", { name: "Sign in" }).click();
  await expectSettled(resume).toHaveURL(target.href);
  await expect(resume.getByRole("link", { name: labels.en.back })).toHaveAttribute("href", inbox);
  await fresh.close();
});

test("merchant explicitly retries the original rejected delivery without resending the draft or duplicating the reply", async ({ page }) => {
  test.setTimeout(150_000);
  expect(new URL(process.env.CONVERSATIONS_E2E_DATABASE_URL!).hostname).toMatch(/^(?:localhost|127\.0\.0\.1|\[::1\])$/u);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, "inbox-a@example.test", "en");
  await openStore(page, stores.inbox.en, "en");
  await openConversations(page, "en");
  await openFirstMatching(page, "General store inquiry");
  const message = page.locator(".message").filter({ hasText: "من العاشرة صباحًا حتى السادسة مساءً" });
  const retry = message.getByRole("button", { name: "Retry delivery" });
  await expectSettled(retry).toBeEnabled();
  const messageId = await message.getAttribute("data-message-id");
  const count = await page.locator(".message").count();
  const composer = page.getByRole("textbox", { name: labels.en.composer });
  await composer.fill("Private draft that is not part of this retry");
  const attempts: unknown[] = [];
  await page.route(`**/messages/${messageId}/retry`, async (route) => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length > 1) return route.continue();
    const upstream = await route.fetch({ maxRetries: 0 });
    expect(upstream.status()).toBe(200);
    expect(await upstream.json()).toMatchObject({
      queued: true, message: { id: messageId, delivery: { status: "sent" } },
    });
    await route.abort("failed"); // the scoped delivery committed; only the browser response is missing
  });
  expect(attempts).toHaveLength(0);
  await retry.click();
  await expectSettled(page.getByText("The retry request wasn’t confirmed.", { exact: false })).toBeVisible();
  await expect(composer).toHaveValue("Private draft that is not part of this retry");
  await expect(retry).toBeEnabled();
  const result = page.waitForResponse(response => response.url().endsWith(`/messages/${messageId}/retry`));
  await retry.click();
  expect(await (await result).json()).toMatchObject({
    queued: false, replayed: true, message: { id: messageId, delivery: { status: "sent" } },
  });
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  await expect(message).toContainText("Sent to Telegram");
  await expect(retry).toHaveCount(0);
  await expect(page.locator(".message")).toHaveCount(count);
  await expect(composer).toHaveValue("Private draft that is not part of this retry");
});
