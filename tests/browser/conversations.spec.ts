import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(
  !process.env.CONVERSATIONS_E2E_DATABASE_URL,
  "CONVERSATIONS_E2E_DATABASE_URL is required for conversations browser tests.",
);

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
    navConversations: "Conversations",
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
  await expect(page).toHaveURL(new RegExp(`/${locale}/app$`));
}

async function openStore(page: Page, name: string, locale: "ar" | "en") {
  const card = page.locator(".store-card", { hasText: name });
  await card.getByRole("link", { name: labels[locale].openStore }).click();
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
  await page.waitForFunction(() => {
    const root = document.querySelector(".store-nav");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

async function openConversations(page: Page, locale: "ar" | "en") {
  await page.getByRole("navigation", { name: labels[locale].nav })
    .getByRole("link", { name: labels[locale].navConversations, exact: true }).click();
  await expect(page).toHaveURL(/\/conversations$/);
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
  await expect(page).toHaveURL(/\/conversations\/[0-9a-f-]+$/);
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
  await expect(page.locator(".state-message-error")).toHaveCount(0);
  await expect(page.locator(".state-message")).toBeVisible();
}

function csrfFromCookie(cookie: string): string {
  const value = cookie.split("; ").find((part) => part.startsWith("nokmel_csrf="));
  if (!value) throw new Error("CSRF cookie missing.");
  return decodeURIComponent(value.slice("nokmel_csrf=".length));
}

test("captures the inbox and detail in Arabic and English at mobile and desktop widths", async ({ browser }) => {
  test.setTimeout(180_000);
  for (const locale of ["ar", "en"] as const) {
    for (const width of [360, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const page = await context.newPage();
      await login(page, "inbox-a@example.test", locale);
      await openStore(page, stores.inbox[locale], locale);
      await openConversations(page, locale);
      const nav = page.getByRole("navigation", { name: labels[locale].nav });
      await expect(nav.getByRole("link")).toHaveCount(5);
      for (const checkWidth of [320, 360, 390, 768, 1280]) {
        await page.setViewportSize({ width: checkWidth, height: 900 });
        await expectNoHorizontalScroll(page, checkWidth);
      }
      await page.setViewportSize({ width, height: 900 });
      expect(await page.locator(".conversation-row").count()).toBe(5);
      await expect(page.getByTestId("waiting-count")).toHaveText("3");
      await expectNoHorizontalScroll(page, width);
      mkdirSync("docs/evidence/conversations", { recursive: true });
      await page.screenshot({
        path: `docs/evidence/conversations/inbox-${locale}-${width}.png`,
        fullPage: true,
      });
      await page.screenshot({
        path: `docs/evidence/conversations/inbox-${locale}-${width}-viewport.png`,
        fullPage: false,
      });

      await openFirstMatching(page, locale === "ar" ? "طلب" : "Order");
      await expect(nav.getByRole("link", { name: labels[locale].navConversations })).toHaveAttribute("aria-current", "page");
      await expect(page.locator(".delivery-unknown")).toBeVisible();
      await expect(page.locator(".delivery-unknown")).toContainText(
        locale === "ar" ? "نتيجة التسليم غير معروفة" : "Delivery result unknown",
      );
      await page.screenshot({
        path: `docs/evidence/conversations/detail-${locale}-${width}.png`,
        fullPage: true,
      });
      await page.screenshot({
        path: `docs/evidence/conversations/detail-${locale}-${width}-viewport.png`,
        fullPage: false,
      });
      await context.close();
    }
  }

  const narrow = await browser.newContext({ viewport: { width: 320, height: 800 } });
  const page = await narrow.newPage();
  await login(page, "inbox-a@example.test", "ar");
  await openStore(page, stores.inbox.ar, "ar");
  await openConversations(page, "ar");
  await expectNoHorizontalScroll(page, 320);
  await narrow.close();
});

test("AR mobile: waiting count, ordering, history pagination and a saved reply", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "inbox-a@example.test", "ar");
  await openStore(page, stores.inbox.ar, "ar");
  await openConversations(page, "ar");

  await expect(page.getByTestId("waiting-count")).toHaveText("3");
  const rows = page.locator(".conversation-row");
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText("Sara");
  await expect(rows.nth(0)).toContainText("منتج: شاي المزرعة");
  await expect(rows.nth(0)).toContainText("بانتظار ردك");
  await expect(rows.nth(1)).toContainText("Omar");
  await expect(rows.nth(1)).toContainText("طلب #");
  await expect(rows.nth(1)).toContainText("بانتظار ردك");
  await expect(rows.nth(2)).toContainText("بانتظار ردك");
  await expect(rows.nth(3)).toContainText("بانتظار العميل");
  await expect(rows.nth(4)).toContainText("مغلقة");
  await expect(rows.nth(0)).toContainText("لم تُسلَّم: لا يوجد مسار تسليم متاح");
  await expectNoHorizontalScroll(page, 360);

  await openFirstMatching(page, "منتج: شاي المزرعة");
  await expect(page.locator(".message")).toHaveCount(25);
  await page.getByRole("button", { name: labels.ar.loadOlder }).click();
  await expect(page.locator(".message")).toHaveCount(31);
  await expect(page.locator(".message").first()).toContainText("سؤال رقم 1");
  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalScroll(page, 320);
  await page.setViewportSize({ width: 360, height: 800 });

  await sendReply(page, "ar", "هذا رد تجريبي من لوحة التحكم");
  await expect(page.locator(".message")).toHaveCount(32);
  await expect(page.locator(".message").last()).toContainText("هذا رد تجريبي من لوحة التحكم");
  await expect(page.locator(".message").last()).toContainText("أُرسلت إلى تيليجرام");
  await expect(page.locator(".conversation-toolbar-state")).toContainText("بانتظار العميل");
  await page.screenshot({
    path: "docs/evidence/conversations/reply-ar-360.png",
    fullPage: true,
  });
});

test("EN desktop: unknown and blocked delivery are distinct; close/reopen; dashboard reply works", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await login(page, "inbox-a@example.test", "en");
  await openStore(page, stores.inbox.en, "en");
  await openConversations(page, "en");

  await expect(page.locator(".readiness-panel")).toContainText("Primary route");
  await expect(page.locator(".readiness-panel")).toContainText("Dashboard only");
  await expect(page.locator(".readiness-panel")).toContainText("Waiting for pairing");
  await expect(page.locator(".readiness-panel")).toContainText("Store bot fallback consent");
  await expect(page.locator(".readiness-panel")).toContainText("Notification bot: No");
  await expect(page.locator(".form-notice").first()).toContainText("No merchant notification route");

  await openFirstMatching(page, "General store inquiry");
  await expect(page.locator(".message").filter({ hasText: "من العاشرة صباحًا حتى السادسة مساءً" }))
    .toContainText("The recipient blocked the bot");

  await page.getByRole("link", { name: labels.en.back }).click();
  await expect(page).toHaveURL(/\/conversations$/);
  await openFirstMatching(page, "Order #");

  const unknown = page.locator(".message").filter({ hasText: "نجهّز الطلب صباح الغد" });
  await expect(unknown.locator(".delivery-unknown")).toBeVisible();
  await expect(unknown).toContainText("Delivery result unknown");
  await expect(unknown).toContainText("Telegram may have delivered this");

  await sendReply(page, "en", "A dashboard reply without a merchant bot");
  await expect(page.locator(".message").last()).toContainText("A dashboard reply without a merchant bot");
  await expect(page.locator(".message").last()).toContainText("Sent to Telegram");
  await expect(page.locator(".conversation-toolbar-state")).toContainText("Waiting for customer");

  await page.getByRole("button", { name: labels.en.close }).click();
  await expect(page.locator(".conversation-toolbar-state")).toContainText("Closed");
  await expect(page.locator(".composer")).toHaveCount(0);
  await expect(page.locator(".composer-closed")).toContainText("This conversation is closed");
  await page.screenshot({
    path: "docs/evidence/conversations/closed-en-1280.png",
    fullPage: true,
  });
  await page.locator(".composer-closed").getByRole("button", { name: labels.en.reopen }).click();
  await expect(page.locator(".conversation-toolbar-state")).toContainText("Waiting for customer");
  await expect(page.getByLabel(labels.en.composer)).toBeVisible();
  await expectNoHorizontalScroll(page, 1280);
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
  await expect(settings.getByRole("heading", { name: "Customer conversations" })).toBeVisible();
  const storeBot = settings.getByRole("group", { name: "Store Bot", exact: true });
  await expect(storeBot.getByRole("button", { name: "Use existing link" })).toBeDisabled();
  await storeBot.getByRole("button", { name: "Pair through Telegram" }).click();
  await expect(storeBot.getByRole("link", { name: "Open Telegram" }))
    .toHaveAttribute("href", /^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=conv_/);
  await expect(storeBot.getByRole("button", { name: "Confirm pairing and consent" })).toBeDisabled();
});
