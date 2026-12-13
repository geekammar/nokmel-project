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
  invitations,
  memberships,
  products,
  productSkus,
  stores,
  users,
} from "../../src/db/schema";
import { issueSession } from "../../src/modules/identity";
import { createDiscoveryProfile } from "../../src/modules/merchant-discovery";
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

async function authenticatorCode(seed: string, nextStep = false) {
  // Avoid TOTP replay rejection and the 5s dual-window acceptance ambiguity:
  // wait for a fresh 30-second step before generating the code.
  const elapsed = Date.now() % 30_000;
  if (nextStep || elapsed > 25_000) {
    await delay(35_100 - elapsed);
  } else if (elapsed < 5000) {
    await delay(5100 - elapsed);
  }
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
    let holdRevoke = false;
    let releaseRevoke: (() => void) | null = null;
    let revokePosts = 0;
    await page.route("**/api/admin/invitations/*/revoke", async (route) => {
      if (route.request().method() === "POST") {
        revokePosts += 1;
        if (holdRevoke) {
          await new Promise<void>((resolve) => { releaseRevoke = resolve; });
        }
      }
      return route.continue();
    });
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

    stage = "Today landing, navigation contract, and Stores directory";
    await open(page, `${origin}/en/admin`);
    await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
    await expect(page.locator("header")).toHaveCount(1);
    await expect(page.locator("main")).toHaveCount(1);
    const founderNav = page.getByRole("navigation", { name: "Founder navigation" });
    await expect(founderNav).toHaveCount(1);
    await expect(founderNav.getByRole("link", { name: "Today", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(founderNav.getByRole("link", { name: "Merchants", exact: true })).not.toHaveAttribute("aria-current", "page");
    await expect(founderNav.getByRole("link", { name: "Stores", exact: true })).not.toHaveAttribute("aria-current", "page");
    await expect(founderNav.getByRole("link", { name: "Analytics" })).toHaveCount(0);
    await expect(page.locator("header a[href*='/app'], nav a[href*='/app']")).toHaveCount(0);
    await expect(page.getByText("Nothing needs attention right now", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Due follow-ups", exact: true })).toHaveAttribute("href", "/en/admin/merchants?followUp=due");
    await expect(page.getByRole("link", { name: "Active pilots", exact: true })).toHaveAttribute("href", "/en/admin/merchants?pilotState=participating");
    await expect(page.getByRole("link", { name: "Console ready store", exact: true })).toBeVisible();
    await assertNoOverflow(page);

    const moreToggle = founderNav.getByRole("button", { name: "More", exact: true });
    await expect(moreToggle).toBeEnabled({ timeout: 20_000 });
    await assertTouchTarget(moreToggle);
    await moreToggle.click();
    await expect(moreToggle).toHaveAttribute("aria-expanded", "true");
    await expect(founderNav.getByRole("link", { name: "Activity", exact: true })).toHaveAttribute(
      "href",
      "/en/admin/audit?scope=platform",
    );
    await expect(founderNav.getByRole("button", { name: "Verify authenticator", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(moreToggle).toHaveAttribute("aria-expanded", "false");
    await expect(moreToggle).toBeFocused();

    stage = "proactive authenticator dialog from More keeps safe focus and closes on navigation";
    async function clickVerifyAuthenticator() {
      const verify = founderNav.getByRole("button", { name: "Verify authenticator", exact: true });
      for (let attempt = 0; attempt < 6; attempt += 1) {
        if ((await moreToggle.getAttribute("aria-expanded")) !== "true") {
          await moreToggle.click();
        }
        await expect(moreToggle).toHaveAttribute("aria-expanded", "true", { timeout: 10_000 });
        try {
          await verify.click({ timeout: 10_000 });
          return;
        } catch {
          // The sheet stays open; retry the action on the next attempt.
        }
      }
      throw new Error("Verify authenticator could not be opened from More.");
    }
    await clickVerifyAuthenticator();
    await expect(moreToggle).toHaveAttribute("aria-expanded", "false");
    const verifyDialog = page.getByRole("dialog");
    await expect(verifyDialog.getByRole("heading", { name: "Verify authenticator", exact: true })).toBeVisible();
    // Initial focus lands on the non-destructive code input, never on a mutation action.
    await expect(verifyDialog.getByRole("textbox", { name: "Six-digit authenticator code" })).toBeFocused();
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-verify-dialog-320-light.png`, fullPage: false });
    await page.keyboard.press("Escape");
    await expect(verifyDialog).toHaveCount(0);
    // Mobile: focus restores to the visible More toggle, not the hidden sheet trigger.
    await expect(moreToggle).toBeFocused();

    // Establish a deterministic history (Today -> Stores -> Today) so the
    // back navigation lands on Stores.
    await founderNav.getByRole("link", { name: "Stores", exact: true }).click();
    await expect(page).toHaveURL(/\/en\/admin\/stores$/);
    await founderNav.getByRole("link", { name: "Today", exact: true }).click();
    await expect(page).toHaveURL(/\/en\/admin$/);
    await clickVerifyAuthenticator();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    // History navigation while the dialog is open must close the stale dialog.
    await page.goBack();
    await expect(page).toHaveURL(/\/en\/admin\/stores$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await founderNav.getByRole("link", { name: "Today", exact: true }).click();
    await expect(page).toHaveURL(/\/en\/admin$/);
    await clickVerifyAuthenticator();
    const verifyFormDialog = page.getByRole("dialog");
    await verifyFormDialog.getByRole("textbox", { name: "Six-digit authenticator code" }).fill(await authenticatorCode(founder.seed));
    await verifyFormDialog.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(verifyFormDialog.getByText("Verified for five minutes. You can retry your action.", { exact: true })).toBeVisible();
    await verifyFormDialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(verifyFormDialog).toHaveCount(0);
    await expect(moreToggle).toBeFocused();

    stage = "partially unavailable Today isolates the attention failure without hiding quick access";
    await db.execute(sql`alter table discovery_profiles rename to discovery_profiles_hidden`);
    await open(page, `${origin}/en/admin`);
    await expect(page.getByText("Attention items could not be read right now. No cached items are shown.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Due follow-ups", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Console ready store", exact: true })).toBeVisible();
    await assertNoOverflow(page);
    await db.execute(sql`alter table discovery_profiles_hidden rename to discovery_profiles`);
    await open(page, `${origin}/en/admin`);
    await expect(page.getByText("Nothing needs attention right now", { exact: true })).toBeVisible();

    stage = "Today populated and capped attention states plus invalid legacy cursor";
    await createDiscoveryProfile(db, founder.principal, {
      operationKey: randomUUID(),
      fields: {
        displayName: "Today urgent merchant",
        followUpDate: "2026-12-01",
        nextAction: "Follow up on catalog",
        pilotState: "participating",
      },
    });
    await open(page, `${origin}/en/admin`);
    const attentionSection = page.locator("section[aria-labelledby=today-attention-title]");
    await expect(attentionSection.getByText("Items: 2", { exact: true })).toBeVisible();
    await expect(attentionSection.getByRole("link", { name: "Today urgent merchant" }).first()).toBeVisible();
    await expect(attentionSection.getByText("Overdue:", { exact: false })).toBeVisible();

    for (let idx = 0; idx < 18; idx += 1) {
      await createDiscoveryProfile(db, founder.principal, {
        operationKey: randomUUID(),
        fields: {
          displayName: `Today queued merchant ${idx + 1}`,
          followUpDate: "2026-12-02",
        },
      });
    }
    await open(page, `${origin}/en/admin`);
    await expect(attentionSection.getByText("Items: 20", { exact: true })).toBeVisible();
    await expect(attentionSection.getByText("Showing 20 items; more may exist.", { exact: true })).toBeVisible();
    // Exception-first compact preview: 5 rows with an explicit disclosure,
    // and the complete bounded projection stays discoverable.
    expect(await attentionSection.locator(".founder-list-row").count()).toBe(5);
    await expect(attentionSection.getByText("Showing 5 of 20 items.", { exact: true })).toBeVisible();
    const showAllAttention = attentionSection.getByRole("button", { name: "Show all 20 items", exact: true });
    await assertTouchTarget(showAllAttention);
    await showAllAttention.click();
    expect(await attentionSection.locator(".founder-list-row").count()).toBe(20);
    await attentionSection.getByRole("button", { name: "Show fewer", exact: true }).click();
    expect(await attentionSection.locator(".founder-list-row").count()).toBe(5);
    await assertNoOverflow(page);

    await page.setViewportSize({ width: 390, height: 800 });
    await open(page, `${origin}/en/admin`);
    await expect(attentionSection.getByText("Items: 20", { exact: true })).toBeVisible();
    expect(await attentionSection.locator(".founder-list-row").count()).toBe(5);
    await assertNoOverflow(page);
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-today-populated-390-light.png`, fullPage: true });
    await page.setViewportSize({ width: 320, height: 640 });

    await open(page, `${origin}/en/admin?cursor=invalid-legacy-cursor`);
    await expect(page).toHaveURL(/\/en\/admin\?cursor=invalid-legacy-cursor$/);
    await expect(page.getByText("That store page link is no longer valid.", { exact: false })).toBeVisible();

    stage = "Stores directory, pagination, legacy cursor redirect, and return path";
    await founderNav.getByRole("link", { name: "Stores", exact: true }).click();
    await expect(page).toHaveURL(/\/en\/admin\/stores$/);
    await expect(page.getByRole("heading", { name: "Stores", level: 1 })).toBeVisible();
    await expect(founderNav.getByRole("link", { name: "Stores", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(founderNav.getByRole("link", { name: "Today", exact: true })).not.toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: "Console unready draft" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Console ready store" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Console suspended store" })).toBeVisible();
    await expect(page.getByText("Intake on").first()).toBeVisible();
    await expect(page.getByText("Not active").first()).toBeVisible();
    await expect(page.getByText("Suspended").first()).toBeVisible();
    await assertNoOverflow(page);

    await db.insert(stores).values(
      Array.from({ length: 19 }, (_, idx) => ({
        name: `Console paged store ${String(idx + 1).padStart(2, "0")}`,
        status: "draft" as const,
        createdBy: founderUser.id,
        createdAt: new Date(Date.now() - (idx + 10) * 60_000),
      })),
    );
    await open(page, `${origin}/en/admin/stores`);
    const storesNextLink = page.getByRole("link", { name: "Next page", exact: true });
    await expect(storesNextLink).toBeVisible();
    const storesNextHref = await storesNextLink.getAttribute("href");
    expect(storesNextHref).toContain("/en/admin/stores?cursor=");
    const validStoreCursor = new URL(storesNextHref!, origin).searchParams.get("cursor")!;
    await storesNextLink.click();
    await expect(page).toHaveURL(new RegExp(`/en/admin/stores\\?cursor=${validStoreCursor}$`));
    await expect(page.getByRole("link", { name: "First page", exact: true })).toBeVisible();

    const anonStoresCtx = await browser.newContext({ ignoreHTTPSErrors: productionBuild });
    try {
      const anonStores = await anonStoresCtx.request.get(`${origin}/en/admin/stores?cursor=${validStoreCursor}`, { maxRedirects: 0 });
      expect(anonStores.status()).toBe(307);
      expect(anonStores.headers().location).toContain(`/en/admin/login?next=${encodeURIComponent(`/en/admin/stores?cursor=${validStoreCursor}`)}`);
    } finally {
      await anonStoresCtx.close();
    }

    await open(page, `${origin}/en/admin?cursor=${validStoreCursor}`);
    await expect(page).toHaveURL(new RegExp(`/en/admin/stores\\?cursor=${validStoreCursor}$`));

    await moreToggle.click();
    await founderNav.locator("a[lang=ar]").click();
    await expect(page).toHaveURL(new RegExp(`/ar/admin/stores\\?cursor=${validStoreCursor}$`));
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");

    await open(page, `${origin}/en/admin/stores?cursor=bad-cursor`);
    await expect(page.getByText("That page link is no longer valid. Showing the newest stores.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Console ready store" })).toBeVisible();

    stage = "stores directory tolerates duplicate and unknown query parameters";
    await open(page, `${origin}/en/admin/stores?cursor=a&cursor=b`);
    await expect(page.getByText("That page link is no longer valid. Showing the newest stores.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Console ready store" })).toBeVisible();
    await open(page, `${origin}/en/admin/stores?unknown=1`);
    await expect(page.getByRole("heading", { name: "Stores", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Console ready store" })).toBeVisible();

    stage = "responsive, theme, direction, focus and touch matrix";
    const matrix = [
      { locale: "en" as const, width: 320, scheme: "light" as const },
      { locale: "ar" as const, width: 320, scheme: "dark" as const },
      { locale: "en" as const, width: 360, scheme: "dark" as const },
      { locale: "ar" as const, width: 360, scheme: "light" as const },
      { locale: "en" as const, width: 390, scheme: "light" as const },
      { locale: "ar" as const, width: 430, scheme: "dark" as const },
      { locale: "en" as const, width: 768, scheme: "light" as const },
      { locale: "ar" as const, width: 768, scheme: "dark" as const },
      { locale: "en" as const, width: 1280, scheme: "light" as const },
      { locale: "ar" as const, width: 1280, scheme: "dark" as const },
    ];
    for (const item of matrix) {
      await page.setViewportSize({ width: item.width, height: 800 });
      await page.emulateMedia({ colorScheme: item.scheme });
      await open(page, `${origin}/${item.locale}/admin`);
      await assertNoOverflow(page);
      if (item.locale === "ar" && item.width === 320 && item.scheme === "dark") {
        await page.screenshot({ caret: "initial", path: `${screenshotDir}/ar-today-populated-320-dark.png`, fullPage: true });
      }
      await open(page, `${origin}/${item.locale}/admin/stores`);
      await assertNoOverflow(page);
      if (item.locale === "ar" && item.width === 430 && item.scheme === "dark") {
        await page.screenshot({ caret: "initial", path: `${screenshotDir}/ar-stores-430-dark.png`, fullPage: true });
      }
      await open(page, `${origin}/${item.locale}/admin/stores/${ready.id}`);
      await expect(page.locator("html")).toHaveAttribute("dir", item.locale === "ar" ? "rtl" : "ltr");
      await expect(page.getByRole("heading", { name: "Console ready store", level: 1 })).toBeVisible();
      await expect(page.getByRole("navigation", { name: item.locale === "ar" ? "تنقل المؤسس" : "Founder navigation" })
        .getByRole("link", { name: item.locale === "ar" ? "المتاجر" : "Stores", exact: true }))
        .toHaveAttribute("aria-current", "page");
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
    await stepUp.getByRole("textbox", { name: "Six-digit authenticator code" }).fill(await authenticatorCode(founder.seed, true));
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

    stage = "Support Lite distinguishes setup, unknown, stale, degraded and unverified storefront evidence without duplication";
    const supportPanel = page.locator("section").filter({ has: page.getByRole("heading", { name: "Support Lite" }) });
    await expect(supportPanel.getByText("Readiness facts", { exact: true })).toHaveCount(0);
    await expect(supportPanel.getByText("Configured order intake", { exact: true })).toHaveCount(0);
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
    await expect(supportPanel.getByText("Actionable bot issue detected", { exact: true })).toBeVisible();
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

    stage = "store-scoped audit, collapsed filter disclosure, active chips, and pagination";
    await page.getByRole("link", { name: "Store activity", exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/en/admin/audit\\?scope=store&storeId=${ready.id}`));
    await expect(page.getByRole("heading", { name: "Administrative activity" })).toBeVisible();
    await expect(founderNav.getByRole("button", { name: "More", exact: true })).toHaveAttribute("data-active", "true");
    await expect(page.locator(".audit-list").getByText("Store activated", { exact: true })).toBeVisible();
    await expect(page.locator(".audit-list").getByText("Founder verified authenticator", { exact: true })).toHaveCount(0);
    await expect(page.locator("#audit-action")).not.toBeVisible();
    await page.locator(".founder-filter-summary").click();
    await expect(page.locator("#audit-action")).toBeVisible();
    await page.locator("#audit-action").selectOption("store.activate");
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page).toHaveURL(/action=store\.activate/);
    await expect(page.locator(".audit-list").getByText("Store activated", { exact: true })).toBeVisible();
    await expect(page.locator(".audit-list").getByText("New orders paused", { exact: true })).toHaveCount(0);
    await expect(page.locator(".founder-filter-chip")).toHaveCount(1);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.locator(".founder-nav").getByRole("link", { name: "Activity", exact: true }))
      .toHaveAttribute("aria-current", "page");
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-audit-store-1280-light.png`, fullPage: true });
    await page.locator(".founder-nav a[lang=ar]").click();
    await expect(page).toHaveURL(new RegExp(`/ar/admin/audit\\?scope=store&storeId=${ready.id}&action=store\\.activate`));
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    expect(await page.locator(".audit-list li").count()).toBeGreaterThan(0);
    expect(await page.locator(".audit-list li time.audit-item-time").count())
      .toBe(await page.locator(".audit-list li").count());
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/ar-audit-store-1280-light.png`, fullPage: true });

    await open(page, `${origin}/en/admin/audit?scope=store&storeId=${ready.id}&action=store.create`);
    await expect(page.locator(".audit-list li")).toHaveCount(25);
    // R04: exactly one semantic time element per timestamp, no nested <time>.
    expect(await page.locator(".audit-list li time.audit-item-time").count())
      .toBe(await page.locator(".audit-list li").count());
    expect(await page.locator(".audit-list li time time").count()).toBe(0);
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
    await page.locator(".founder-filter-summary").click();
    await expect(page.locator("#audit-action")).toHaveValue("store.create");
    expect(await page.locator(".audit-list li").count()).toBe(5);

    stage = "platform-only audit scope and filtered-empty state";
    await open(page, `${origin}/en/admin/audit?scope=platform`);
    await expect(page.locator(".audit-list").getByText("Founder verified authenticator", { exact: true }).first()).toBeVisible();
    await expect(page.locator(".audit-list").getByText("Store activated", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Founder security and platform-only events.")).toBeVisible();
    await page.locator(".founder-filter-summary").click();
    await page.locator("#audit-reason").selectOption("security");
    await page.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(page).toHaveURL(/reason=security/);
    await expect(page.locator(".audit-list").getByText("Founder verified authenticator", { exact: true }).first()).toBeVisible();
    await page.locator(".founder-filter-chip").click();
    await expect(page).toHaveURL(/\/en\/admin\/audit\?scope=platform$/);
    await open(page, `${origin}/en/admin/audit?scope=platform&action=store.activate`);
    await expect(page.getByText("No matching activity", { exact: true })).toBeVisible();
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
    // Align with FounderConfirmAction: Cancel appears first and receives safe initial focus.
    await expect(keyboardDialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await expect(keyboardDialog.getByRole("button", { name: "Pause new orders", exact: true })).not.toBeFocused();
    await assertTouchTarget(keyboardDialog.getByRole("button", { name: "Pause new orders", exact: true }));
    await assertTouchTarget(keyboardDialog.getByRole("button", { name: "Cancel", exact: true }));
    await assertNoOverflow(page);
    await page.keyboard.press("Escape");
    await expect(keyboardDialog).toHaveCount(0);
    await expect(pauseAction).toBeFocused();

    stage = "existing invitation flow and accessible revocation dialog";
    await expect(page.locator("#invite-email")).toBeVisible();
    await page.locator("#invite-email").fill("console-invite@example.test");
    await page.getByRole("button", { name: "Create invitation", exact: true }).click();
    await expect(page.locator("#invite-link")).toBeVisible();
    await expect(page.locator("#invite-code")).toBeVisible();
    const revokeBtn = page.getByRole("button", { name: "Revoke", exact: true }).first();
    await revokeBtn.click();
    const revokeConfirmDialog = page.getByRole("dialog");
    await expect(revokeConfirmDialog.getByRole("heading", { name: "Revoke this invitation?" })).toBeVisible();
    await expect(revokeConfirmDialog.getByText("console-invite@example.test", { exact: true })).toBeVisible();
    // Safe initial focus lands on Cancel, and Enter must never execute the action.
    await expect(revokeConfirmDialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    await expect(revokeConfirmDialog.getByRole("button", { name: "Revoke invitation", exact: true })).not.toBeFocused();
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-revoke-dialog-360-light.png`, fullPage: false });
    const auditBeforeRevokeCancel = await db.select().from(administrativeAuditEvents);
    await page.keyboard.press("Enter");
    await expect(revokeConfirmDialog).toHaveCount(0);
    await expect(revokeBtn).toBeFocused();
    expect(await db.select().from(administrativeAuditEvents)).toHaveLength(auditBeforeRevokeCancel.length);
    const [pendingAfterEnter] = await db.select({ revokedAt: invitations.revokedAt, acceptedAt: invitations.acceptedAt })
      .from(invitations).where(eq(invitations.email, "console-invite@example.test"));
    expect(pendingAfterEnter?.revokedAt).toBeNull();
    expect(pendingAfterEnter?.acceptedAt).toBeNull();

    stage = "revocation locks duplicate submits and restores focus to a visible fallback";
    await revokeBtn.click();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    holdRevoke = true;
    const postsBeforeRevoke = revokePosts;
    await page.getByRole("dialog").getByRole("button", { name: "Revoke invitation", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("button", { name: "Revoking…", exact: true })).toBeDisabled();
    await page.evaluate(() => {
      const dialog = document.querySelector("dialog");
      const buttons = dialog?.querySelectorAll("button") ?? [];
      const confirm = [...buttons].find((button) => button.textContent?.includes("Revoking"));
      confirm?.click();
    });
    await delay(150);
    expect(revokePosts).toBe(postsBeforeRevoke + 1);
    holdRevoke = false;
    releaseRevoke!();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(async () => {
      const [stored] = await db.select({ revokedAt: invitations.revokedAt })
        .from(invitations).where(eq(invitations.email, "console-invite@example.test"));
      return stored?.revokedAt !== null;
    }).toBe(true);
    // The revoked row disappeared; focus falls back to the invitations heading.
    await expect.poll(async () => {
      return page.evaluate(() => ({
        id: document.activeElement?.id ?? "",
        tag: document.activeElement?.tagName ?? "",
      }));
    }, { timeout: 15_000 }).toEqual({ id: "invitations-title", tag: "H2" });

    stage = "revocation step-up requires an explicit re-confirm and never auto-retries";
    // Create the second invitation while MFA evidence is still fresh.
    await page.locator("#invite-email").fill("console-invite2@example.test");
    await page.getByRole("button", { name: "Create invitation", exact: true }).click();
    await expect(page.locator("#invite-link")).toBeVisible();
    await db.execute(sql`update sessions set mfa_verified_at = clock_timestamp() - interval '301 seconds'
      where id = ${founder.principal.sessionId}`);
    await page.reload({ waitUntil: "domcontentloaded" });
    const secondRevoke = page.getByRole("button", { name: "Revoke", exact: true }).first();
    await secondRevoke.click();
    const stepUpRevokeDialog = page.getByRole("dialog");
    await expect(stepUpRevokeDialog.getByRole("heading", { name: "Revoke this invitation?" })).toBeVisible();
    await expect(stepUpRevokeDialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
    const revokeStepUp = page.locator(".founder-step-up");
    await stepUpRevokeDialog.getByRole("button", { name: "Revoke invitation", exact: true }).click();
    await expect(revokeStepUp).toBeVisible();
    await expect(revokeStepUp.getByRole("heading", { name: "Refresh verification" })).toBeFocused();
    await revokeStepUp.getByRole("textbox", { name: "Six-digit authenticator code" }).fill(await authenticatorCode(founder.seed, true));
    await revokeStepUp.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(revokeStepUp).toHaveCount(0);
    await expect(stepUpRevokeDialog.getByRole("button", { name: "Revoke invitation", exact: true })).toBeFocused();
    // Verification alone must never execute the mutation.
    const [stillPendingAfterVerify] = await db.select({ revokedAt: invitations.revokedAt })
      .from(invitations).where(eq(invitations.email, "console-invite2@example.test"));
    expect(stillPendingAfterVerify?.revokedAt).toBeNull();
    await stepUpRevokeDialog.getByRole("button", { name: "Revoke invitation", exact: true }).click();
    await expect(stepUpRevokeDialog).toHaveCount(0);
    await expect.poll(async () => {
      const [stored] = await db.select({ revokedAt: invitations.revokedAt })
        .from(invitations).where(eq(invitations.email, "console-invite2@example.test"));
      return stored?.revokedAt !== null;
    }).toBe(true);

    const [memberTarget] = await db.insert(users).values({
      email: "console-disable@example.test", passwordHash,
    }).returning({ id: users.id });
    await db.insert(memberships).values({
      storeId: ready.id, userId: memberTarget.id, role: "member", status: "active",
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    const disableMemberBtn = page.getByRole("button", { name: "Disable account", exact: true }).first();
    await disableMemberBtn.click();
    const disableConfirmDialog = page.getByRole("dialog");
    await expect(disableConfirmDialog.getByRole("heading", { name: "Disable this account?" })).toBeVisible();
    await expect(disableConfirmDialog.getByText("console-disable@example.test", { exact: true })).toBeVisible();
    await disableConfirmDialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(disableConfirmDialog).toHaveCount(0);
    await expect(disableMemberBtn).toBeFocused();
    await disableMemberBtn.click();
    await page.getByRole("dialog").getByRole("button", { name: "Disable account", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Disabled", { exact: true })).toBeVisible();
    // The disable trigger is replaced by the status badge; focus falls back to
    // the members heading instead of being lost to the document body.
    await expect.poll(async () => {
      return page.evaluate(() => ({
        id: document.activeElement?.id ?? "",
        tag: document.activeElement?.tagName ?? "",
      }));
    }, { timeout: 15_000 }).toEqual({ id: "members-title", tag: "H2" });

    stage = "desktop screenshots";
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await open(page, `${origin}/en/admin/stores/${ready.id}`);
    await assertNoOverflow(page);
    await expect(page.getByRole("button", { name: "Pause new orders", exact: true })).toBeEnabled({ timeout: 20_000 });
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-store-ready-1280-light.png`, fullPage: true });
    await open(page, `${origin}/en/admin/stores`);
    await expect(page.getByRole("button", { name: "Create draft", exact: true })).toBeEnabled({ timeout: 20_000 });
    await page.screenshot({ caret: "initial", path: `${screenshotDir}/en-store-list-1280-light.png`, fullPage: true });

    stage = "desktop proactive verification keeps focus on the visible sidebar trigger";
    await open(page, `${origin}/en/admin`);
    const desktopVerify = founderNav.getByRole("button", { name: "Verify authenticator", exact: true });
    await expect(desktopVerify).toBeVisible();
    // Wait until the client nav island is hydrated (its resize effect sets the
    // bottom clearance) so the click can never land on the pre-hydration DOM.
    await expect.poll(() => page.evaluate(() => {
      const workspace = document.querySelector(".founder-nav")?.closest(".founder-workspace");
      return workspace ? (workspace as HTMLElement).style.getPropertyValue("--founder-nav-height") : "";
    }), { timeout: 15_000 }).not.toBe("");
    await desktopVerify.click();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(page.getByRole("dialog").getByRole("textbox", { name: "Six-digit authenticator code" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(desktopVerify).toBeFocused();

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
