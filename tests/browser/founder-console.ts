import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import type { Server as HttpsServer } from "node:https";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import { generateSync } from "otplib";
import {
  administrativeAuditEvents,
  categories,
  channelConnections,
  channelUpdates,
  inventory,
  products,
  productSkus,
  stores,
  users,
} from "../../src/db/schema";
import { issueSession } from "../../src/modules/identity";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../src/shared/cookies";
import { createDisposableDatabase, openDatabase } from "../db/support";
import { configureTestMfa, seedVerifiedFounder } from "../fixtures/founder-mfa";
import { startFounderBrowserTlsProxy } from "../fixtures/founder-browser-tls";

const productionBuild = process.env.FOUNDER_CONSOLE_PRODUCTION === "1";
const serverPort = Number(process.env.FOUNDER_CONSOLE_PORT ?? 3150);
const tlsPort = Number(process.env.FOUNDER_CONSOLE_TLS_PORT ?? 3151);
const origin = productionBuild ? `https://127.0.0.1:${tlsPort}` : `http://127.0.0.1:${serverPort}`;
const screenshotDir = "test-results/founder-console";

function waitForStoreRefresh(page: Page, storeId: string) {
  return page.waitForResponse((response) => {
    if (response.request().method() !== "GET") return false;
    if (!response.request().headers()["rsc"]) return false;
    return new URL(response.url()).pathname.endsWith(`/admin/stores/${storeId}`);
  }).then((response) => response.finished());
}

async function waitForServer(server: ChildProcess) {
  const end = Date.now() + 90_000;
  while (Date.now() < end && server.exitCode === null && server.signalCode === null) {
    const response = await fetch(`${origin}/api/healthz`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (response?.ok) return;
    await delay(250);
  }
  throw new Error("Isolated Next server unavailable.");
}

async function open(page: Page, url: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      return;
    } catch (error) {
      if (attempt >= 2 || !(error instanceof Error) || !error.message.includes("ERR_ABORTED")) throw error;
      await delay(300);
    }
  }
}

function authenticatorCode(seed: string) {
  return generateSync({ secret: seed, epoch: Math.floor(Date.now() / 1000) });
}

async function addSession(context: BrowserContext, session: { sessionToken: string; csrfToken: string }) {
  await context.addCookies([
    {
      name: SESSION_COOKIE, value: session.sessionToken, url: origin, secure: process.env.NODE_ENV === "production",
      httpOnly: true, sameSite: "Lax",
    },
    {
      name: CSRF_COOKIE, value: session.csrfToken, url: origin, secure: process.env.NODE_ENV === "production",
      httpOnly: false, sameSite: "Lax",
    },
  ]);
}

async function assertNoOverflow(page: Page) {
  await expect.poll(async () => {
    try {
      return await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    } catch {
      return false;
    }
  }, { timeout: 15_000 }).toBe(true);
}

async function assertTouchTarget(locator: ReturnType<Page["locator"]>) {
  await expect.poll(async () => {
    try {
      const box = await locator.boundingBox();
      return box ? Math.floor(box.height) : 0;
    } catch {
      return 0;
    }
  }, { timeout: 20_000 }).toBeGreaterThanOrEqual(44);
}

async function assertVisibleFocus(locator: ReturnType<Page["locator"]>) {
  await expect.poll(async () => {
    try {
      await locator.focus();
      return await locator.evaluate((element) =>
        element.matches(":focus-visible") && getComputedStyle(element).outlineWidth === "3px");
    } catch {
      return false;
    }
  }, { timeout: 20_000 }).toBe(true);
}

async function main() {
  // Start from the current source. A production or earlier dev cache in .next
  // can leave the dev server's client manifest stale and block hydration.
  if (!productionBuild) rmSync(new URL("../../.next", import.meta.url), { recursive: true, force: true });
  const isolated = await createDisposableDatabase("founder_console_browser");
  const { db, close } = openDatabase(isolated.url);
  let stage = "fixture setup";
  let server: ChildProcess | undefined;
  let browser: Browser | undefined;
  let httpsProxy: HttpsServer | undefined;
  try {
    configureTestMfa();
    const passwordHash = "fixture";
    const [founderUser, merchantUser] = await db.insert(users).values([
      { email: "founder-console@example.test", passwordHash, isPlatformAdmin: true },
      { email: "merchant-console@example.test", passwordHash },
    ]).returning({ id: users.id });
    const founder = await seedVerifiedFounder(db, founderUser);
    const merchant = await issueSession(db, merchantUser.id);

    const old = new Date(Date.now() - 72 * 60 * 60 * 1000);
    const recent = new Date(Date.now() - 60_000);
    const [unready, ready, suspended] = await db.insert(stores).values([
      { name: "Console unready draft", status: "draft", createdBy: founderUser.id },
      {
        name: "Console ready store", status: "draft", createdBy: founderUser.id,
        nameAr: "متجر الاختبار", nameEn: "Console ready store",
        greetingAr: "مرحبًا", greetingEn: "Welcome", supportPhone: "+201000000001",
      },
      { name: "Console suspended store", status: "suspended", createdBy: founderUser.id },
    ]).returning({ id: stores.id });
    const [category] = await db.insert(categories).values({
      storeId: ready.id, slug: "console", nameAr: "اختبار", nameEn: "Console",
    }).returning({ id: categories.id });
    const [product] = await db.insert(products).values({
      storeId: ready.id, categoryId: category.id, slug: "console-product",
      nameAr: "منتج الاختبار", nameEn: "Console product", status: "published", createdBy: founderUser.id,
    }).returning({ id: products.id });
    const [sku] = await db.insert(productSkus).values({
      storeId: ready.id, productId: product.id, code: "console", priceMinor: 1000,
    }).returning({ id: productSkus.id });
    await db.insert(inventory).values({ storeId: ready.id, skuId: sku.id, onHand: 5 });
    const [storeBot] = await db.insert(channelConnections).values({
      storeId: ready.id, linkedByUserId: founderUser.id, providerBotId: "910001",
      botUsername: "console_ready_bot", status: "active",
      botTokenCiphertext: "fixture-secret-token", webhookSecretHash: "fixture-secret-hash",
      webhookSecretCiphertext: "fixture-secret-webhook", webhookUrl: "https://provider.example.test/fixture",
      providerVerifiedAt: recent, activatedAt: recent,
    }).returning({ id: channelConnections.id });

    await db.insert(administrativeAuditEvents).values({
      actorUserId: founderUser.id, action: "founder.mfa.verify", targetId: founderUser.id,
      outcome: "succeeded", reason: "security",
    });
    await db.insert(administrativeAuditEvents).values(Array.from({ length: 30 }, () => ({
      actorUserId: founderUser.id, action: "store.create" as const, targetId: ready.id, storeId: ready.id,
      outcome: "succeeded" as const, reason: "routine" as const, operationId: randomUUID(),
    })));

    stage = "local server startup";
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", productionBuild ? "start" : "dev", "--hostname", "127.0.0.1", "--port", String(serverPort)], {
      detached: true,
      stdio: process.env.F01E_DEBUG === "1" ? "inherit" : "ignore",
      env: {
        ...process.env, NODE_ENV: productionBuild ? "production" : "development", DATABASE_URL: isolated.url, APP_ORIGIN: origin,
        NEXT_TELEMETRY_DISABLED: "1", NOKMEL_E2E: "1",
      },
    });
    if (productionBuild) {
      httpsProxy = await startFounderBrowserTlsProxy(tlsPort, serverPort);
    }
    await waitForServer(server);
    const probe = await fetch(`${origin}/api/healthz`, { signal: AbortSignal.timeout(30_000) });
    expect(probe.ok).toBe(true);

    browser = await chromium.launch();
    mkdirSync(screenshotDir, { recursive: true });

    stage = "founder-only access";
    const anonymous = await browser.newContext({ ignoreHTTPSErrors: productionBuild });
    try {
      stage = "founder-only access: anonymous denied";
      const anonymousPage = await anonymous.request.get(`${origin}/en/admin`, { maxRedirects: 0 });
      expect(anonymousPage.status()).toBe(307);
      expect(anonymousPage.headers().location).toContain("/en/admin/login");
      const anonymousAudit = await anonymous.request.get(`${origin}/en/admin/audit?scope=platform`, { maxRedirects: 0 });
      expect(anonymousAudit.status()).toBe(307);
    } finally {
      await anonymous.close();
    }

    const merchantContext = await browser.newContext({ ignoreHTTPSErrors: productionBuild });
    try {
      await addSession(merchantContext, merchant);
      stage = "founder-only access: merchant denied";
      const merchantAdmin = await merchantContext.request.get(`${origin}/en/admin`, { maxRedirects: 0 });
      expect(merchantAdmin.status()).toBe(307);
      expect(merchantAdmin.headers().location).toContain("/en/app");
      expect((await merchantContext.request.get(`${origin}/api/admin/stores/${ready.id}/control`)).status()).toBe(403);
      expect((await merchantContext.request.post(`${origin}/api/admin/stores/${ready.id}/control`, {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { command: "pause", expectedRevision: 0, operationKey: randomUUID() },
      })).status()).toBe(403);
    } finally {
      await merchantContext.close();
    }

    const context = await browser.newContext({
      ignoreHTTPSErrors: productionBuild,
      viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, colorScheme: "light",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(60_000);
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(error.name));
    if (process.env.F01E_DEBUG === "1") {
      page.on("pageerror", (error) => console.error("PAGEERROR", error));
      page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") {
          console.error("PAGE", message.type(), message.text());
        }
      });
    }
    page.on("dialog", (dialog) => dialog.accept());
    await addSession(context, founder);

    const controlPosts: { command: string; expectedRevision: number; operationKey: string }[] = [];
    page.on("request", (request) => {
      if (request.method() !== "POST") return;
      if (!new URL(request.url()).pathname.endsWith("/control")) return;
      try {
        const body = request.postDataJSON() as { command?: unknown; expectedRevision?: unknown; operationKey?: unknown };
        if (typeof body.command === "string" && typeof body.expectedRevision === "number" &&
            typeof body.operationKey === "string") {
          controlPosts.push({
            command: body.command, expectedRevision: body.expectedRevision, operationKey: body.operationKey,
          });
        }
      } catch {
        // The server rejects malformed bodies; this browser test sends JSON only.
      }
    });

    let holdControl = false;
    let releaseControl: (() => void) | null = null;
    let holdStoreRsc = false;
    let releaseStoreRsc: (() => void) | null = null;
    let forceConflict = false;
    let loseControlResponse = false;
    let failControlGet = false;
    let failedControlGets = 0;
    let overrideControlGetBody: string | null = null;
    let overrideStoreRsc: { status: number; headers: Record<string, string>; body: Buffer } | null = null;
    let captureControlGetBody: ((body: string) => void) | null = null;
    await page.route("**/admin/stores/*", async (route) => {
      if (route.request().method() === "GET" && route.request().headers()["rsc"]) {
        if (overrideStoreRsc) {
          const reply = overrideStoreRsc;
          overrideStoreRsc = null;
          return route.fulfill(reply);
        }
        if (holdStoreRsc) {
          await new Promise<void>((resolve) => { releaseStoreRsc = resolve; });
        }
      }
      return route.continue();
    });
    await page.route("**/api/admin/stores/*/control", async (route) => {
      if (route.request().method() === "GET") {
        if (failControlGet) {
          failedControlGets += 1;
          return route.abort("failed");
        }
        if (overrideControlGetBody !== null) {
          const body = overrideControlGetBody;
          overrideControlGetBody = null;
          return route.fulfill({ status: 200, contentType: "application/json", body });
        }
        if (captureControlGetBody) {
          const response = await route.fetch();
          const body = await response.text();
          const capture = captureControlGetBody;
          captureControlGetBody = null;
          capture(body);
          return route.fulfill({ response, body });
        }
      }
      if (route.request().method() !== "POST") return route.continue();
      if (loseControlResponse) {
        loseControlResponse = false;
        const response = await route.fetch();
        expect(response.ok()).toBe(true);
        return route.abort("failed");
      }
      if (forceConflict) {
        forceConflict = false;
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "conflict" } }),
        });
      }
      if (holdControl) {
        await new Promise<void>((resolve) => { releaseControl = resolve; });
      }
      return route.continue();
    });

    stage = "store list and lifecycle facts";
    await open(page, `${origin}/en/admin`);
    await expect(page.getByRole("heading", { name: "Platform admin" })).toBeVisible();
    await expect(page.locator("header")).toHaveCount(1);
    await expect(page.locator("main")).toHaveCount(1);
    const founderNav = page.getByRole("navigation", { name: "Founder navigation" });
    await expect(founderNav).toHaveCount(1);
    await expect(founderNav.getByRole("link", { name: "Stores", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(founderNav.getByRole("link", { name: "Merchants", exact: true })).not.toHaveAttribute("aria-current", "page");
    await expect(founderNav.getByRole("link", { name: "Today" })).toHaveCount(0);
    await expect(founderNav.getByRole("link", { name: "Analytics" })).toHaveCount(0);
    await expect(page.locator("header a[href*='/app'], nav a[href*='/app']")).toHaveCount(0);
    const moreToggle = founderNav.getByRole("button", { name: "More", exact: true });
    await expect(moreToggle).toBeEnabled({ timeout: 20_000 });
    await assertTouchTarget(moreToggle);
    await moreToggle.click();
    await expect(moreToggle).toHaveAttribute("aria-expanded", "true");
    await expect(founderNav.getByRole("link", { name: "Activity", exact: true })).toHaveAttribute(
      "href",
      "/en/admin/audit?scope=platform",
    );
    await page.keyboard.press("Escape");
    await expect(moreToggle).toHaveAttribute("aria-expanded", "false");
    await expect(moreToggle).toBeFocused();
    await expect(page.getByRole("link", { name: "Console unready draft" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Console ready store" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Console suspended store" })).toBeVisible();
    await expect(page.getByText("Intake on").first()).toBeVisible();
    await expect(page.getByText("Not active").first()).toBeVisible();
    await expect(page.getByText("Suspended").first()).toBeVisible();
    await assertNoOverflow(page);

    stage = "responsive, theme, direction, focus and touch matrix";
    const matrix = [
      { locale: "en" as const, width: 320, scheme: "light" as const },
      { locale: "ar" as const, width: 320, scheme: "dark" as const },
      { locale: "en" as const, width: 360, scheme: "dark" as const },
      { locale: "ar" as const, width: 360, scheme: "light" as const },
      { locale: "en" as const, width: 768, scheme: "light" as const },
      { locale: "ar" as const, width: 768, scheme: "dark" as const },
      { locale: "en" as const, width: 1280, scheme: "light" as const },
      { locale: "ar" as const, width: 1280, scheme: "dark" as const },
    ];
    for (const item of matrix) {
      await page.setViewportSize({ width: item.width, height: 800 });
      await page.emulateMedia({ colorScheme: item.scheme });
      await open(page, `${origin}/${item.locale}/admin/stores/${ready.id}`);
      await expect(page.locator("html")).toHaveAttribute("dir", item.locale === "ar" ? "rtl" : "ltr");
      await expect(page.getByRole("heading", { name: "Console ready store", level: 1 })).toBeVisible();
      await expect.poll(async () => {
        try {
          return await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches);
        } catch {
          return null;
        }
      }).toBe(item.scheme === "dark");
      await assertNoOverflow(page);
      const action = page.getByRole("button", {
        name: item.locale === "ar" ? "تفعيل المتجر" : "Activate store",
        exact: true,
      });
      await expect(action).toBeEnabled({ timeout: 20_000 });
      await assertTouchTarget(action);
      await assertVisibleFocus(action);
    }

    await page.setViewportSize({ width: 360, height: 800 });
    await page.emulateMedia({ colorScheme: "light" });

    stage = "unready draft activation review";
    await open(page, `${origin}/en/admin/stores/${unready.id}`);
    const unreadyReadiness = page.locator("section").filter({ has: page.getByRole("heading", { name: "Activation readiness" }) });
    await expect(unreadyReadiness.getByText("Storefront identity")).toBeVisible();
    await expect(unreadyReadiness.getByText("Published catalog")).toBeVisible();
    await expect(unreadyReadiness.getByText("Verified buyer link")).toBeVisible();
    expect(await unreadyReadiness.getByText("Missing", { exact: true }).count()).toBe(3);
    const unreadyAction = page.getByRole("button", { name: "Activate store", exact: true });
    await expect(unreadyAction).toBeEnabled({ timeout: 20_000 });
    await unreadyAction.click();
    const unreadyDialog = page.getByRole("dialog");
    await expect(unreadyDialog.getByRole("heading", { name: "Activate this store?" })).toBeVisible();
    await expect(unreadyDialog.getByText("Complete these requirements first")).toBeVisible();
    await expect(unreadyDialog.getByRole("button", { name: "Activate store", exact: true })).toBeDisabled();
    await unreadyDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(unreadyDialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Activate store", exact: true })).toBeFocused();
    await assertNoOverflow(page);

    stage = "suspended store has no pause or resume action";
    await open(page, `${origin}/en/admin/stores/${suspended.id}`);
    await expect(page.getByText("Suspended stores are security-contained", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Pause new orders", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Resume new orders", exact: true })).toHaveCount(0);

    stage = "ready draft activation and duplicate-submit prevention";
    await open(page, `${origin}/en/admin/stores/${ready.id}`);
    await expect(page.getByText("All activation requirements are met.").first()).toBeVisible();
    const readyAction = page.getByRole("button", { name: "Activate store", exact: true });
    await expect(readyAction).toBeEnabled({ timeout: 20_000 });
    await readyAction.click();
    const activationDialog = page.getByRole("dialog");
    await expect(activationDialog.getByRole("heading", { name: "Activate this store?" })).toBeVisible();
    await expect(activationDialog.getByText("Existing drafts, carts and quotes are not orders")).toBeVisible();
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-activation-dialog-360-light.png`, fullPage: false });
    holdControl = true;
    const postsBeforeActivation = controlPosts.length;
    await activationDialog.getByRole("button", { name: "Activate store", exact: true }).click();
    await expect(activationDialog.getByRole("button", { name: "Activating…", exact: true })).toBeDisabled();
    await page.evaluate(() => {
      const dialog = document.querySelector("dialog");
      const button = dialog?.querySelector("button");
      button?.click();
    });
    await delay(150);
    expect(controlPosts.length).toBe(postsBeforeActivation + 1);
    expect(releaseControl).not.toBeNull();
    releaseControl!();
    holdControl = false;
    await expect(activationDialog).toHaveCount(0);
    await expect(page.getByText("Store activation was recorded.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Pause new orders", exact: true })).toBeVisible();
    expect(controlPosts.at(-1)).toMatchObject({ command: "activate", expectedRevision: 0 });
    let [stored] = await db.select().from(stores).where(eq(stores.id, ready.id));
    expect(stored).toMatchObject({ status: "active", orderIntakeEnabled: true, orderIntakeRevision: 1 });

    stage = "pause confirmation, step-up cancellation and key preservation";
    await db.execute(sql`update sessions set mfa_verified_at = clock_timestamp() - interval '301 seconds'
      where id = ${founder.principal.sessionId}`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Pause new orders", exact: true }).click();
    const pauseDialog = page.getByRole("dialog");
    await expect(pauseDialog.getByRole("heading", { name: "Pause new orders?" })).toBeVisible();
    await expect(pauseDialog.getByText("Existing orders, payments, fulfillment and conversations continue normally")).toBeVisible();
    await expect(pauseDialog.getByText("Pausing is not suspension.")).toBeVisible();
    const pauseKey = controlPosts.length;
    await pauseDialog.getByRole("button", { name: "Pause new orders", exact: true }).click();
    const stepUp = page.locator(".founder-step-up");
    await expect(stepUp).toBeVisible();
    await expect(stepUp.getByRole("heading", { name: "Refresh verification" })).toBeFocused();
    expect(controlPosts.length).toBe(pauseKey + 1);
    const firstPauseAttempt = controlPosts.at(-1)!;
    await stepUp.getByRole("button", { name: "Cancel verification", exact: true }).click();
    await expect(stepUp).toHaveCount(0);
    await expect(page.getByText("Verification cancelled. Your input is still here; retry the action when ready.", { exact: true })).toBeVisible();
    await expect(pauseDialog.getByRole("button", { name: "Pause new orders", exact: true })).toBeFocused();

    await pauseDialog.getByRole("button", { name: "Pause new orders", exact: true }).click();
    await expect(stepUp).toBeVisible();
    expect(controlPosts.at(-1)!.operationKey).toBe(firstPauseAttempt.operationKey);
    const secondPauseAttempt = controlPosts.at(-1)!;
    await stepUp.getByRole("textbox", { name: "Six-digit authenticator code" }).fill(authenticatorCode(founder.seed));
    await stepUp.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(stepUp).toHaveCount(0);
    await expect(page.getByText("Verified for five minutes. You can retry your action.", { exact: true })).toBeVisible();
    await expect(pauseDialog.getByRole("button", { name: "Pause new orders", exact: true })).toBeFocused();
    await pauseDialog.getByRole("button", { name: "Pause new orders", exact: true }).click();
    await expect(pauseDialog).toHaveCount(0);
    await expect(page.getByText("Order intake pause was recorded. Existing obligations continue.", { exact: true })).toBeVisible();
    expect(controlPosts.at(-1)!.operationKey).toBe(secondPauseAttempt.operationKey);
    [stored] = await db.select().from(stores).where(eq(stores.id, ready.id));
    expect(stored).toMatchObject({ status: "active", orderIntakeEnabled: false, orderIntakeRevision: 2 });

    stage = "resume successful transition";
    await page.getByRole("button", { name: "Resume new orders", exact: true }).click();
    const resumeDialog = page.getByRole("dialog");
    await expect(resumeDialog.getByRole("heading", { name: "Resume new orders?" })).toBeVisible();
    const resumeRefreshDone = waitForStoreRefresh(page, ready.id);
    await resumeDialog.getByRole("button", { name: "Resume new orders", exact: true }).click();
    await expect(resumeDialog).toHaveCount(0);
    await expect(page.getByText("Order intake resume was recorded.", { exact: true })).toBeVisible();
    [stored] = await db.select().from(stores).where(eq(stores.id, ready.id));
    expect(stored).toMatchObject({ orderIntakeEnabled: true, orderIntakeRevision: 3 });
    await resumeRefreshDone;
    const controlPanel = page.locator(".founder-control");
    await expect(controlPanel.locator("dd.numeric")).toHaveText("3");

    stage = "stale revision refreshes state and requires a fresh decision";
    await db.update(stores).set({ orderIntakeRevision: 10 }).where(eq(stores.id, ready.id));
    const auditBeforeStale = await db.select().from(administrativeAuditEvents);
    await expect(controlPanel.locator("dd.numeric")).toHaveText("3");
    await page.getByRole("button", { name: "Pause new orders", exact: true }).click();
    const stalePostResponse = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().endsWith("/control"));
    const staleRefreshDone = waitForStoreRefresh(page, ready.id);
    await page.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
    const staleReply = await stalePostResponse;
    expect(staleReply.status()).toBe(409);
    expect(await staleReply.json()).toEqual({ error: { code: "stale_revision" } });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("The store changed since this page loaded. The latest state is shown. Review it and choose an action again.", { exact: true }))
      .toBeVisible();
    await staleRefreshDone;
    await expect(controlPanel.locator("dd.numeric")).toHaveText("10");
    const staleKey = controlPosts.at(-1)!.operationKey;
    expect(controlPosts.at(-1)).toMatchObject({ command: "pause", expectedRevision: 3, operationKey: staleKey });
    expect(await db.select().from(administrativeAuditEvents)).toHaveLength(auditBeforeStale.length);
    expect((await db.select().from(stores).where(eq(stores.id, ready.id)))[0]).toMatchObject({
      orderIntakeEnabled: true, orderIntakeRevision: 10,
    });
    await page.getByRole("button", { name: "Pause new orders", exact: true }).click();
    const freshPauseRefreshDone = waitForStoreRefresh(page, ready.id);
    await page.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await freshPauseRefreshDone;
    expect(controlPosts.at(-1)!.operationKey).not.toBe(staleKey);
    expect(controlPosts.at(-1)!.expectedRevision).toBe(10);
    [stored] = await db.select().from(stores).where(eq(stores.id, ready.id));
    expect(stored).toMatchObject({ orderIntakeEnabled: false, orderIntakeRevision: 11 });

    stage = "conflict refreshes state and does not replay the command";
    const auditBeforeConflict = await db.select().from(administrativeAuditEvents);
    forceConflict = true;
    await page.getByRole("button", { name: "Resume new orders", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Resume new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("The store state conflicted with this command. The latest state is shown; choose the action again.", { exact: true }))
      .toBeVisible();
    expect(await db.select().from(administrativeAuditEvents)).toHaveLength(auditBeforeConflict.length);
    expect((await db.select().from(stores).where(eq(stores.id, ready.id)))[0]).toMatchObject({ orderIntakeEnabled: false });
    await page.getByRole("button", { name: "Resume new orders", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Resume new orders", exact: true }).click();
    await expect(page.getByText("Order intake resume was recorded.", { exact: true })).toBeVisible();
    [stored] = await db.select().from(stores).where(eq(stores.id, ready.id));
    expect(stored).toMatchObject({ orderIntakeEnabled: true, orderIntakeRevision: 12 });

    stage = "lost response replay must show authoritative newer state";
    await db.execute(sql`update sessions set mfa_verified_at = clock_timestamp()
      where id = ${founder.principal.sessionId}`);
    await page.getByRole("button", { name: "Pause new orders", exact: true }).click();
    loseControlResponse = true;
    await page.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
    await expect(page.getByText("The network request did not complete.", { exact: false })).toBeVisible();
    const lostPause = controlPosts.at(-1)!;
    expect(lostPause.expectedRevision).toBe(12);
    [stored] = await db.select().from(stores).where(eq(stores.id, ready.id));
    expect(stored).toMatchObject({ orderIntakeEnabled: false, orderIntakeRevision: 13 });
    const externalResume = await context.request.post(`${origin}/api/admin/stores/${ready.id}/control`, {
      headers: { Origin: origin, "x-nokmel-csrf": founder.csrfToken },
      data: { command: "resume", expectedRevision: 13, operationKey: randomUUID() },
    });
    expect(externalResume.ok()).toBe(true);
    const lostReplayRefreshDone = waitForStoreRefresh(page, ready.id);
    await page.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(controlPosts.at(-1)!.operationKey).toBe(lostPause.operationKey);
    await expect(controlPanel.getByText("14", { exact: true })).toBeVisible();
    await expect(controlPanel.getByRole("button", { name: "Pause new orders", exact: true })).toBeEnabled();
    await expect(controlPanel.getByRole("button", { name: "Resume new orders", exact: true })).toHaveCount(0);
    [stored] = await db.select().from(stores).where(eq(stores.id, ready.id));
    expect(stored).toMatchObject({ orderIntakeEnabled: true, orderIntakeRevision: 14 });
    await lostReplayRefreshDone;

    stage = "real stale command and failed state refresh";
    await page.getByRole("button", { name: "Pause new orders", exact: true }).click();
    const otherPause = await context.request.post(`${origin}/api/admin/stores/${ready.id}/control`, {
      headers: { Origin: origin, "x-nokmel-csrf": founder.csrfToken },
      data: { command: "pause", expectedRevision: 14, operationKey: randomUUID() },
    });
    expect(otherPause.ok()).toBe(true);
    const beforeRejected = await db.select().from(administrativeAuditEvents);
    failControlGet = true;
    const staleResponse = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().endsWith("/control"));
    await page.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
    expect((await staleResponse).status()).toBe(409);
    const blocked = controlPanel.getByRole("alert");
    await expect(blocked).toContainText("The command was not applied. Current store state could not be verified");
    await expect(blocked).toBeFocused();
    await expect(controlPanel.locator(".console-facts")).toHaveCount(0);
    await expect(controlPanel.getByText("The latest state is shown", { exact: false })).toHaveCount(0);
    await expect(controlPanel.getByRole("button", { name: "Pause new orders", exact: true })).toHaveCount(0);
    await expect(controlPanel.getByRole("button", { name: "Resume new orders", exact: true })).toHaveCount(0);
    expect(failedControlGets).toBe(1);
    expect(await db.select().from(administrativeAuditEvents)).toHaveLength(beforeRejected.length);
    failControlGet = false;
    const postsBeforeRefresh = controlPosts.length;
    await controlPanel.getByRole("button", { name: "Refresh state", exact: true }).click();
    await expect(controlPanel.getByText("15", { exact: true })).toBeVisible();
    await expect(controlPanel.getByRole("button", { name: "Resume new orders", exact: true })).toBeEnabled();
    expect(controlPosts.length).toBe(postsBeforeRefresh);

    stage = "committed command and failed state refresh in Arabic";
    await open(page, `${origin}/ar/admin/stores/${ready.id}`);
    const resumeAr = controlPanel.getByRole("button", { name: "استئناف الطلبات الجديدة", exact: true });
    await expect(resumeAr).toBeEnabled();
    await resumeAr.click();
    failControlGet = true;
    const committedResponse = page.waitForResponse((response) =>
      response.request().method() === "POST" && response.url().endsWith("/control"));
    await page.getByRole("dialog").getByRole("button", { name: "استئناف الطلبات الجديدة", exact: true }).click();
    expect((await committedResponse).ok()).toBe(true);
    await expect(blocked).toContainText("أكد الخادم معالجة الأمر، لكن تعذر التحقق من حالة المتجر الحالية");
    await expect(blocked).toBeFocused();
    await expect(controlPanel.locator(".console-facts")).toHaveCount(0);
    await expect(controlPanel.getByRole("button", { name: "إيقاف الطلبات الجديدة", exact: true })).toHaveCount(0);
    await expect(resumeAr).toHaveCount(0);
    expect(failedControlGets).toBe(2);
    [stored] = await db.select().from(stores).where(eq(stores.id, ready.id));
    expect(stored).toMatchObject({ orderIntakeEnabled: true, orderIntakeRevision: 16 });
    failControlGet = false;
    await open(page, `${origin}/en/admin/stores/${ready.id}`);
    await expect(controlPanel.getByText("16", { exact: true })).toBeVisible();
    await expect(controlPanel.getByRole("button", { name: "Pause new orders", exact: true })).toBeEnabled();

    stage = "mid-confirmation server refresh never rebinds same-action command";
    holdStoreRsc = true;
    await page.getByRole("button", { name: "Pause new orders", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(controlPanel.locator("dd.numeric")).toHaveText("17");
    await expect.poll(() => releaseStoreRsc !== null).toBe(true);
    expect((await context.request.post(`${origin}/api/admin/stores/${ready.id}/control`, {
      headers: { Origin: origin, "x-nokmel-csrf": founder.csrfToken },
      data: { command: "resume", expectedRevision: 17, operationKey: randomUUID() },
    })).ok()).toBe(true);
    expect((await context.request.post(`${origin}/api/admin/stores/${ready.id}/control`, {
      headers: { Origin: origin, "x-nokmel-csrf": founder.csrfToken },
      data: { command: "pause", expectedRevision: 18, operationKey: randomUUID() },
    })).ok()).toBe(true);
    await page.getByRole("button", { name: "Resume new orders", exact: true }).click();
    const midRefreshDialog = page.getByRole("dialog");
    await expect(midRefreshDialog.getByRole("heading", { name: "Resume new orders?" })).toBeVisible();
    const heldRefreshDone = waitForStoreRefresh(page, ready.id);
    holdStoreRsc = false;
    const release = releaseStoreRsc!;
    releaseStoreRsc = null;
    release();
    await heldRefreshDone;
    await expect(controlPanel.locator("dd.numeric")).toHaveText("19");
    const postsBeforeMidConfirm = controlPosts.length;
    const auditBeforeMidConfirm = await db.select().from(administrativeAuditEvents);
    const midRefreshGet = page.waitForResponse((response) =>
      response.request().method() === "GET" && response.url().endsWith("/control"));
    const midReconcileRefreshDone = waitForStoreRefresh(page, ready.id);
    await midRefreshDialog.getByRole("button", { name: "Resume new orders", exact: true }).click();
    expect((await midRefreshGet).ok()).toBe(true);
    await expect(midRefreshDialog).toHaveCount(0);
    await expect(page.getByText("The store changed since this page loaded. The latest state is shown. Review it and choose an action again.", { exact: true }))
      .toBeVisible();
    await midReconcileRefreshDone;
    expect(controlPosts.length).toBe(postsBeforeMidConfirm);
    expect(await db.select().from(administrativeAuditEvents)).toHaveLength(auditBeforeMidConfirm.length);
    const prevKeyBeforeMidRefresh = controlPosts.at(-1)!.operationKey;
    await page.getByRole("button", { name: "Resume new orders", exact: true }).click();
    const freshResumeRefreshDone = waitForStoreRefresh(page, ready.id);
    await page.getByRole("dialog").getByRole("button", { name: "Resume new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await freshResumeRefreshDone;
    expect(controlPosts.at(-1)!.operationKey).not.toBe(prevKeyBeforeMidRefresh);
    expect(controlPosts.at(-1)).toMatchObject({ command: "resume", expectedRevision: 19 });
    await expect(controlPanel.locator("dd.numeric")).toHaveText("20");
    await expect(controlPanel.getByRole("button", { name: "Pause new orders", exact: true })).toBeEnabled();

    stage = "mid-confirmation server refresh with failed GET blocks commands";
    holdStoreRsc = true;
    await page.getByRole("button", { name: "Pause new orders", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(controlPanel.locator("dd.numeric")).toHaveText("21");
    await expect.poll(() => releaseStoreRsc !== null).toBe(true);
    expect((await context.request.post(`${origin}/api/admin/stores/${ready.id}/control`, {
      headers: { Origin: origin, "x-nokmel-csrf": founder.csrfToken },
      data: { command: "resume", expectedRevision: 21, operationKey: randomUUID() },
    })).ok()).toBe(true);
    await page.getByRole("button", { name: "Resume new orders", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Resume new orders?" })).toBeVisible();
    const secondHeldRefreshDone = waitForStoreRefresh(page, ready.id);
    holdStoreRsc = false;
    const releaseSecond = releaseStoreRsc!;
    releaseStoreRsc = null;
    releaseSecond();
    await secondHeldRefreshDone;
    await expect(controlPanel.locator("dd.numeric")).toHaveText("22");
    failControlGet = true;
    await page.getByRole("dialog").getByRole("button", { name: "Resume new orders", exact: true }).click();
    await expect(blocked).toContainText("The command was not applied. Current store state could not be verified");
    await expect(controlPanel.getByText("The latest state is shown", { exact: false })).toHaveCount(0);
    await expect(controlPanel.locator(".console-facts")).toHaveCount(0);
    failControlGet = false;
    await controlPanel.getByRole("button", { name: "Refresh state", exact: true }).click();
    await expect(controlPanel.locator("dd.numeric")).toHaveText("22");
    await expect(controlPanel.getByRole("button", { name: "Pause new orders", exact: true })).toBeEnabled();

    stage = "cross-source monotonic reconciliation prevents regression after newer server prop";
    let capturedGet23 = "";
    captureControlGetBody = (body) => { capturedGet23 = body; };
    await page.getByRole("button", { name: "Pause new orders", exact: true }).click();
    const pause23RefreshDone = waitForStoreRefresh(page, ready.id);
    await page.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await pause23RefreshDone;
    await expect(controlPanel.locator("dd.numeric")).toHaveText("23");
    expect(JSON.parse(capturedGet23).store.orderIntakeRevision).toBe(23);

    expect((await context.request.post(`${origin}/api/admin/stores/${ready.id}/control`, {
      headers: { Origin: origin, "x-nokmel-csrf": founder.csrfToken },
      data: { command: "resume", expectedRevision: 23, operationKey: randomUUID() },
    })).ok()).toBe(true);
    const capturedGet24 = await (await context.request.get(`${origin}/api/admin/stores/${ready.id}/control`)).text();
    expect(JSON.parse(capturedGet24).store.orderIntakeRevision).toBe(24);
    let capturedRsc24: { status: number; headers: Record<string, string>; body: Buffer } | null = null;
    const capturePage = await context.newPage();
    try {
      await capturePage.route("**/admin/stores/*", async (route) => {
        if (route.request().method() === "GET" && route.request().headers()["rsc"]) {
          const response = await route.fetch();
          const body = await response.body();
          const headers = { ...response.headers() };
          delete headers["content-encoding"];
          delete headers["content-length"];
          delete headers["transfer-encoding"];
          capturedRsc24 = { status: response.status(), headers, body };
          return route.fulfill({ status: response.status(), headers, body });
        }
        return route.continue();
      });
      await capturePage.route("**/api/admin/stores/*/control", async (route) => {
        if (route.request().method() === "POST") {
          return route.fulfill({
            status: 409,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "conflict" } }),
          });
        }
        return route.continue();
      });
      await open(capturePage, `${origin}/en/admin/stores/${ready.id}`);
      await expect(capturePage.locator(".founder-control dd.numeric")).toHaveText("24");
      const captureRscDone = waitForStoreRefresh(capturePage, ready.id);
      await capturePage.getByRole("button", { name: "Pause new orders", exact: true }).click();
      await capturePage.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
      await captureRscDone;
    } finally {
      await capturePage.close();
    }
    expect(capturedRsc24).not.toBeNull();

    // Advance main page via initialStore to 26 while holding observed at 23.
    await page.getByRole("button", { name: "Resume new orders", exact: true }).click();
    overrideControlGetBody = capturedGet23;
    holdStoreRsc = true;
    await page.getByRole("dialog").getByRole("button", { name: "Resume new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(() => releaseStoreRsc !== null).toBe(true);
    expect((await context.request.post(`${origin}/api/admin/stores/${ready.id}/control`, {
      headers: { Origin: origin, "x-nokmel-csrf": founder.csrfToken },
      data: { command: "pause", expectedRevision: 24, operationKey: randomUUID() },
    })).ok()).toBe(true);
    expect((await context.request.post(`${origin}/api/admin/stores/${ready.id}/control`, {
      headers: { Origin: origin, "x-nokmel-csrf": founder.csrfToken },
      data: { command: "resume", expectedRevision: 25, operationKey: randomUUID() },
    })).ok()).toBe(true);
    const prop26RefreshDone = waitForStoreRefresh(page, ready.id);
    holdStoreRsc = false;
    const release26 = releaseStoreRsc!;
    releaseStoreRsc = null;
    release26();
    await prop26RefreshDone;
    await expect(controlPanel.locator("dd.numeric")).toHaveText("26");

    // Replay older revision 24 GET followed by older revision 24 RSC prop; UI must remain at 26.
    forceConflict = true;
    overrideControlGetBody = capturedGet24;
    overrideStoreRsc = capturedRsc24;
    await page.getByRole("button", { name: "Pause new orders", exact: true }).click();
    const stale24RefreshDone = waitForStoreRefresh(page, ready.id);
    await page.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await stale24RefreshDone;
    await expect(controlPanel.locator("dd.numeric")).toHaveText("26");
    await expect(controlPanel.getByRole("button", { name: "Pause new orders", exact: true })).toBeEnabled();

    // Fresh decision at 26 succeeds normally (26 -> 27 -> 28, leaving intake enabled).
    await page.getByRole("button", { name: "Pause new orders", exact: true }).click();
    const pause27RefreshDone = waitForStoreRefresh(page, ready.id);
    await page.getByRole("dialog").getByRole("button", { name: "Pause new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await pause27RefreshDone;
    await expect(controlPanel.locator("dd.numeric")).toHaveText("27");
    await page.getByRole("button", { name: "Resume new orders", exact: true }).click();
    const resume28RefreshDone = waitForStoreRefresh(page, ready.id);
    await page.getByRole("dialog").getByRole("button", { name: "Resume new orders", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await resume28RefreshDone;
    await expect(controlPanel.locator("dd.numeric")).toHaveText("28");
    await expect(controlPanel.getByRole("button", { name: "Pause new orders", exact: true })).toBeEnabled();

    stage = "Support Lite distinguishes setup, unknown, stale, degraded and unverified storefront evidence";
    const supportPanel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Support Lite" }) });
    await expect(supportPanel.getByText("A verified setup or connection is not proof", { exact: false })).toBeVisible();
    await expect(supportPanel.getByText("Notification bot")).toBeVisible();
    await expect(supportPanel.getByText("Not configured", { exact: true }).first()).toBeVisible();
    await expect(supportPanel.getByText("Unknown", { exact: true })).toBeVisible();
    await expect(supportPanel.getByText("Provider verification", { exact: true })).toBeVisible();
    await expect(supportPanel.getByText("fixture-secret-token", { exact: false })).toHaveCount(0);
    await expect(supportPanel.getByText("provider.example.test", { exact: false })).toHaveCount(0);

    await db.update(channelConnections).set({ providerVerifiedAt: old, activatedAt: old })
      .where(eq(channelConnections.id, storeBot.id));
    await db.insert(channelUpdates).values({
      connectionId: storeBot.id, providerBotId: "910001", updateId: 1, storeId: ready.id, kind: "browse",
      status: "processed", telegramChatId: "fixture-chat", receivedAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(supportPanel.getByText("Stale evidence", { exact: true })).toBeVisible();
    await expect(supportPanel.getByText("Storefront update", { exact: true })).toBeVisible();

    await db.insert(channelUpdates).values({
      connectionId: storeBot.id, providerBotId: "910001", updateId: 2, storeId: ready.id, kind: "browse",
      status: "failed", telegramChatId: "fixture-chat", receivedAt: new Date(Date.now() - 1000), lastErrorCode: "provider_rejected",
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(supportPanel.getByText("Degraded", { exact: true })).toBeVisible();
    await expect(supportPanel.getByText("Provider rejected", { exact: true })).toBeVisible();

    const receivedAt = new Date(Date.now() - 500);
    await db.insert(channelUpdates).values({
      connectionId: storeBot.id, providerBotId: "910001", updateId: 3, storeId: ready.id, kind: "browse",
      status: "processed", telegramChatId: "fixture-chat", receivedAt,
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    const storefrontEvidence = supportPanel.getByRole("article", { name: "Storefront bot" });
    await expect(storefrontEvidence.getByText("Active", { exact: true })).toBeVisible();
    await expect(storefrontEvidence.getByText("Unknown", { exact: true })).toBeVisible();
    await expect(storefrontEvidence.getByText("Handled — success unverified", { exact: true })).toBeVisible();
    await expect(storefrontEvidence.getByText("This update does not confirm that the storefront rendered or a message was delivered.", { exact: false })).toBeVisible();
    await expect(storefrontEvidence.locator("time")).toHaveAttribute("datetime", receivedAt.toISOString());
    await expect(storefrontEvidence.getByText("Confirmed by recent observation", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Pause new orders", exact: true })).toBeEnabled({ timeout: 20_000 });
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-support-evidence-360-light.png`, fullPage: true });

    stage = "store-scoped audit, filters and pagination";
    await page.getByRole("link", { name: "Store activity", exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/en/admin/audit\\?scope=store&storeId=${ready.id}`));
    await expect(page.getByRole("heading", { name: "Administrative activity" })).toBeVisible();
    await expect(page.locator(".audit-list").getByText("Store activated", { exact: true })).toBeVisible();
    await expect(page.locator(".audit-list").getByText("Founder verified authenticator", { exact: true })).toHaveCount(0);
    await page.locator("#audit-action").selectOption("store.activate");
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page).toHaveURL(/action=store\.activate/);
    await expect(page.locator(".audit-list").getByText("Store activated", { exact: true })).toBeVisible();
    await expect(page.locator(".audit-list").getByText("New orders paused", { exact: true })).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.locator(".founder-nav").getByRole("link", { name: "Activity", exact: true }))
      .toHaveAttribute("aria-current", "page");
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-audit-store-1280-light.png`, fullPage: true });
    await page.locator(".founder-nav a[lang=ar]").click();
    await expect(page).toHaveURL(new RegExp(`/ar/admin/audit\\?scope=store&storeId=${ready.id}&action=store\\.activate`));
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    await open(page, `${origin}/en/admin/audit?scope=store&storeId=${ready.id}&action=store.create`);
    await expect(page.locator(".audit-list li")).toHaveCount(25);
    const nextLink = page.getByRole("link", { name: "Next page", exact: true });
    await expect(nextLink).toBeVisible();
    const nextHref = await nextLink.getAttribute("href");
    expect(nextHref).toContain("scope=store");
    expect(nextHref).toContain(`storeId=${ready.id}`);
    expect(nextHref).toContain("action=store.create");
    expect(nextHref).toContain("cursor=");
    await nextLink.click();
    await expect(page).toHaveURL(/cursor=/);
    await expect(page).toHaveURL(/action=store\.create/);
    await expect(page.locator("#audit-action")).toHaveValue("store.create");
    expect(await page.locator(".audit-list li").count()).toBe(5);

    stage = "platform-only audit scope";
    await open(page, `${origin}/en/admin/audit?scope=platform`);
    await expect(page.locator(".audit-list").getByText("Founder verified authenticator", { exact: true }).first()).toBeVisible();
    await expect(page.locator(".audit-list").getByText("Store activated", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Founder security and platform-only events.")).toBeVisible();
    await page.locator("#audit-reason").selectOption("security");
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page).toHaveURL(/reason=security/);
    await expect(page.locator(".audit-list").getByText("Founder verified authenticator", { exact: true }).first()).toBeVisible();
    await open(page, `${origin}/en/admin/audit?scope=platform&storeId=${ready.id}`);
    await expect(page.locator(".audit-list").getByText("Store activated", { exact: true })).toHaveCount(0);
    await assertNoOverflow(page);

    stage = "store picker for explicit store scope";
    await open(page, `${origin}/en/admin/audit?scope=store`);
    await expect(page.getByRole("heading", { name: "Store activity" })).toBeVisible();
    await page.locator("#audit-store").selectOption(ready.id);
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`storeId=${ready.id}`));

    stage = "Arabic RTL console and audit at 320px with dark theme";
    await page.setViewportSize({ width: 320, height: 800 });
    await page.emulateMedia({ colorScheme: "dark" });
    await open(page, `${origin}/ar/admin/stores/${ready.id}`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { name: "التحكم بالمتجر" })).toBeVisible();
    const storefrontEvidenceAr = page.getByRole("article", { name: "بوت واجهة المتجر" });
    await expect(storefrontEvidenceAr.getByText("نشط", { exact: true })).toBeVisible();
    await expect(storefrontEvidenceAr.getByText("غير معروف", { exact: true })).toBeVisible();
    await expect(storefrontEvidenceAr.getByText("تمت المعالجة — النجاح غير متحقق منه", { exact: true })).toBeVisible();
    await expect(storefrontEvidenceAr.getByText("هذا التحديث لا يؤكد عرض واجهة المتجر أو تسليم رسالة.", { exact: false })).toBeVisible();
    await expect(storefrontEvidenceAr.locator("time")).toHaveAttribute("datetime", receivedAt.toISOString());
    await expect(storefrontEvidenceAr.getByText("مؤكد برصد حديث", { exact: true })).toHaveCount(0);
    await expect(page.getByText("يستقبل طلبات جديدة", { exact: true }).first()).toBeVisible();
    await assertNoOverflow(page);
    await expect(page.getByRole("button", { name: "إيقاف الطلبات الجديدة", exact: true })).toBeEnabled({ timeout: 20_000 });
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/ar-store-ready-320-dark.png`, fullPage: true });
    await open(page, `${origin}/ar/admin/audit?scope=store&storeId=${ready.id}`);
    await expect(page.getByRole("heading", { name: "النشاط الإداري" })).toBeVisible();
    await expect(page.locator(".audit-list").getByText("تفعيل متجر", { exact: true }).first()).toBeVisible();
    await assertNoOverflow(page);

    stage = "keyboard, visible focus, dialog cancel and touch targets";
    await page.setViewportSize({ width: 360, height: 800 });
    await page.emulateMedia({ colorScheme: "light" });
    await open(page, `${origin}/en/admin/stores/${ready.id}`);
    const pauseAction = page.getByRole("button", { name: "Pause new orders", exact: true });
    await expect(pauseAction).toBeEnabled({ timeout: 20_000 });
    await assertTouchTarget(pauseAction);
    await assertVisibleFocus(pauseAction);
    await page.keyboard.press("Enter");
    const keyboardDialog = page.getByRole("dialog");
    await expect(keyboardDialog.getByRole("heading", { name: "Pause new orders?" })).toBeVisible();
    await expect(keyboardDialog.getByRole("button", { name: "Pause new orders", exact: true })).toBeFocused();
    await assertTouchTarget(keyboardDialog.getByRole("button", { name: "Pause new orders", exact: true }));
    await assertTouchTarget(keyboardDialog.getByRole("button", { name: "Cancel", exact: true }));
    await assertNoOverflow(page);
    await page.keyboard.press("Escape");
    await expect(keyboardDialog).toHaveCount(0);
    await expect(pauseAction).toBeFocused();

    stage = "existing invitation flow remains present";
    await expect(page.locator("#invite-email")).toBeVisible();
    await page.locator("#invite-email").fill("console-invite@example.test");
    await page.getByRole("button", { name: "Create invitation", exact: true }).click();
    await expect(page.locator("#invite-link")).toBeVisible();
    await expect(page.locator("#invite-code")).toBeVisible();

    stage = "desktop screenshots";
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await open(page, `${origin}/en/admin/stores/${ready.id}`);
    await assertNoOverflow(page);
    await expect(page.getByRole("button", { name: "Pause new orders", exact: true })).toBeEnabled({ timeout: 20_000 });
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-store-ready-1280-light.png`, fullPage: true });
    await open(page, `${origin}/en/admin`);
    await expect(page.getByRole("button", { name: "Create draft", exact: true })).toBeEnabled({ timeout: 20_000 });
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-store-list-1280-light.png`, fullPage: true });

    stage = "warm Founder navigation then logout and merchant reuse";
    // Use the same tab and browser context, including client navigation history.
    const detailPath = `/en/admin/stores/${ready.id}`;
    const auditPath = `/en/admin/audit?scope=store&storeId=${ready.id}`;
    const founderDocument = await context.request.get(origin + detailPath);
    expect(founderDocument.ok()).toBe(true);
    expect(founderDocument.headers()["cache-control"]).toContain("no-store");
    await page.getByRole("link", { name: "Console ready store", exact: true }).click();
    await expect(page).toHaveURL(origin + detailPath);
    await expect(controlPanel).toBeVisible();
    await page.getByRole("link", { name: "Store activity", exact: true }).first().click();
    await expect(page).toHaveURL(origin + auditPath);
    await expect(page.locator(".audit-list").getByText("Store activated", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL(/\/en\/admin\/login/);
    await page.goBack({ waitUntil: "domcontentloaded" });
    await expect(page).toHaveURL(/\/en\/admin\/login/);
    await expect(controlPanel).toHaveCount(0);
    await expect(page.locator(".audit-list")).toHaveCount(0);

    for (const path of [detailPath, auditPath]) {
      for (const headers of [{}, { RSC: "1" }] as Record<string, string>[]) {
        const denied = await context.request.get(origin + path, { headers, maxRedirects: 0 });
        expect(await denied.text()).not.toContain("Console ready store");
        expect(await denied.text()).not.toContain("Store activated");
      }
    }
    await addSession(context, merchant);
    await open(page, origin + detailPath);
    await expect(page).toHaveURL(/\/en\/app/);
    await expect(controlPanel).toHaveCount(0);
    await open(page, origin + auditPath);
    await expect(page).toHaveURL(/\/en\/app/);
    await expect(page.locator(".audit-list")).toHaveCount(0);
    for (const path of [detailPath, auditPath]) {
      for (const headers of [{}, { RSC: "1" }] as Record<string, string>[]) {
        const denied = await context.request.get(origin + path, { headers, maxRedirects: 0 });
        expect(await denied.text()).not.toContain("Console ready store");
        expect(await denied.text()).not.toContain("Store activated");
      }
    }
    console.log(`Founder Console refresh-failure and warm-role cache/history checks passed (${productionBuild ? "production build" : "development server"}).`);

    expect(runtimeErrors).toEqual([]);
    console.log("Founder Console browser flow passed: access, responsive themes, readiness, activation, pause/resume, step-up, stale/conflict, Support Lite, scoped audit, filters, pagination and keyboard.");
  } catch (error) {
    console.error(`Founder Console browser flow failed at: ${stage} (${error instanceof Error ? error.name : "error"}).`);
    if (process.env.F01E_DEBUG === "1" || productionBuild) console.error(error instanceof Error ? error.message : "Unknown test failure");
    process.exitCode = 1;
  } finally {
    await browser?.close();
    httpsProxy?.closeAllConnections();
    httpsProxy?.close();
    if (server?.pid && server.exitCode === null && server.signalCode === null) process.kill(-server.pid, "SIGTERM");
    await close();
    await isolated.drop();
  }
}

main().catch(() => {
  console.error("Founder Console browser flow setup or cleanup failed.");
  process.exitCode = 1;
});
