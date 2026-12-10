import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect, type Browser } from "@playwright/test";
import { sql } from "drizzle-orm";
import { generateSync } from "otplib";
import { users } from "../../src/db/schema";
import { bootstrapFirstAdmin, hashPassword, resetThrottle, throttleKey } from "../../src/modules/identity";
import { issueFounderActivationCode, revokeFounderFromOperator } from "../../src/modules/identity/mfa";
import { createDisposableDatabase, openDatabase } from "../db/support";
import { configureTestMfa } from "../fixtures/founder-mfa";

const origin = "http://127.0.0.1:3149";

async function waitForServer(server: ChildProcess) {
  const end = Date.now() + 60_000;
  while (Date.now() < end && server.exitCode === null && server.signalCode === null) {
    const response = await fetch(`${origin}/api/healthz`, { signal: AbortSignal.timeout(5000) }).catch(() => null);
    if (response?.ok) return;
    await delay(250);
  }
  throw new Error("Isolated Next server unavailable.");
}

async function authenticatorCode(seed: string, nextStep = false) {
  const elapsed = Date.now() % 30_000;
  if (nextStep || elapsed > 25_000) {
    await delay(35_100 - elapsed);
  } else if (elapsed < 5000) {
    await delay(5100 - elapsed);
  }
  return generateSync({ secret: seed, epoch: Math.floor(Date.now() / 1000) });
}

async function main() {
  const isolated = await createDisposableDatabase("founder_browser");
  const { db, close } = openDatabase(isolated.url);
  const password = `browser-fixture-${randomUUID()}`;
  const founder = "founder-browser@example.test";
  const merchant = "merchant-browser@example.test";
  let stage = "fixture setup";
  let server: ChildProcess | undefined;
  let browser: Browser | undefined;
  try {
    configureTestMfa();
    const user = await bootstrapFirstAdmin(db, { email: founder, password });
    await db.insert(users).values({ email: merchant, passwordHash: await hashPassword(password) });

    stage = "local server startup";
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "3149"], {
      detached: true,
      stdio: "ignore",
      env: {
        ...process.env, NODE_ENV: "development", DATABASE_URL: isolated.url, APP_ORIGIN: origin,
        NEXT_TELEMETRY_DISABLED: "1", NOKMEL_E2E: "1",
      },
    });
    await waitForServer(server);
    // Compile the verification handler before entering a time-bound code.
    const probe = await fetch(`${origin}/api/auth/mfa`, { method: "POST", signal: AbortSignal.timeout(60_000) });
    expect(probe.status).toBe(403);

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
    const page = await context.newPage();
    page.setDefaultTimeout(45_000);
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(error.name));

    async function signIn(email: string, path = "/en/login") {
      const signInStage = stage;
      stage = `${signInStage}: load login`;
      const response = await page.goto(`${origin}${path}`, { timeout: 60_000, waitUntil: "domcontentloaded" });
      if (!response?.ok()) throw new Error(`Login page returned ${response?.status()}.`);
      const submit = page.locator("form").getByRole("button", { name: /^(Sign in|تسجيل الدخول)$/ });
      stage = `${signInStage}: wait for login hydration`;
      await expect(submit).toBeEnabled();
      stage = `${signInStage}: fill login fields`;
      await page.locator("#login-email").fill(email);
      await page.locator("#login-password").fill(password);
      stage = `${signInStage}: click login`;
      await submit.click();
      stage = signInStage;
    }

    async function assertNoAdminAccess() {
      expect((await context.cookies()).some(({ name }) => name.endsWith("_session"))).toBe(false);
      const adminPage = await page.request.get(`${origin}/en/admin`, { maxRedirects: 0 });
      expect(adminPage.status()).toBe(307);
      expect(adminPage.headers().location).toContain("/en/login");
      const response = await page.request.post(`${origin}/api/admin/stores`, {
        headers: { Origin: origin }, data: { name: "Denied attempt", operationKey: randomUUID() },
      });
      expect(response.status()).toBe(403);
    }

    async function postMfa(action: string, code: string, override: Record<string, string> = {}) {
      const preauth = (await context.cookies()).find(({ name }) => name.endsWith("_preauth"));
      if (!preauth) throw new Error("Expected a preauth cookie.");
      return page.request.post(`${origin}/api/auth/mfa`, {
        headers: { Origin: origin, "x-nokmel-csrf": preauth.value, ...override },
        data: { action, code },
      });
    }

    async function assertNoOverflow() {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }

    let seed = "";
    let recoveryCode = "";
    for (const locale of ["en", "ar"] as const) {
      stage = `${locale} mobile password submission`;
      const arabic = locale === "ar";
      let activation = await issueFounderActivationCode(db, user.id);
      await signIn(founder, `/${locale}/login`);
      stage = `${locale} mobile pending login page`;
      await page.waitForURL(`**/${locale}/login/mfa`);
      expect(await page.locator("html").getAttribute("dir")).toBe(arabic ? "rtl" : "ltr");
      const activationButton = page.getByRole("button", { name: arabic ? "متابعة إعداد تطبيق المصادقة" : "Continue to authenticator setup" });
      const field = page.locator("#founder-mfa-code");
      const fieldError = page.locator("main .mfa-code-form").getByRole("alert");
      await expect(page.getByRole("heading", { name: arabic ? "١. رمز التفعيل" : "1. Activation code" })).toBeVisible();
      const setupKey = page.getByLabel(arabic ? "مفتاح الإعداد" : "Setup key", { exact: true });
      await expect(setupKey).toHaveCount(0);
      await assertNoOverflow();
      stage = `${locale} mobile pending login authority`;
      await assertNoAdminAccess();
      if (!arabic) {
        stage = "English activation keyboard focus";
        await field.focus();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        await expect(field).toBeFocused();
        expect(await field.evaluate((element) => getComputedStyle(element).outlineWidth)).toBe("3px");
        stage = "English activation inline format validation";
        await field.fill("short");
        await activationButton.click();
        await expect(fieldError).toContainText("43-character");
        stage = "activation Origin and CSRF rejection";
        expect((await postMfa("activate", activation, { Origin: "https://wrong.example.test" })).status()).toBe(403);
        expect((await postMfa("activate", activation, { "x-nokmel-csrf": "wrong" })).status()).toBe(403);
        stage = "English expired activation feedback";
        await db.execute(sql`update founder_mfa_challenges set expires_at = clock_timestamp() where purpose = 'activation'`);
        await field.fill(activation);
        await activationButton.click();
        await expect(fieldError).toContainText("activation code expired");
        activation = await issueFounderActivationCode(db, user.id);
      }
      stage = `${locale} mobile activation submission`;
      await field.fill(activation);
      await activationButton.click();
      stage = `${locale} mobile manual setup and verification`;
      await expect(page.getByRole("heading", { name: arabic ? "٢. إعداد تطبيق المصادقة والتحقق" : "2. Authenticator setup and verification" }))
        .toBeFocused();
      seed = await setupKey.inputValue();
      await assertNoOverflow();
      await assertNoAdminAccess();
      expect((await postMfa("activate", activation)).status()).toBe(403);
      const totp = await authenticatorCode(seed);
      await field.fill(arabic ? totp.replace(/[0-9]/g, (digit) => "٠١٢٣٤٥٦٧٨٩"[Number(digit)]) : totp);
      await page.getByRole("button", { name: arabic ? "تأكيد تطبيق المصادقة" : "Confirm authenticator", exact: true }).click();
      stage = `${locale} mobile recovery codes`;
      await expect(page.getByRole("heading", { name: arabic ? "٣. رموز الاسترداد" : "3. Recovery codes" })).toBeFocused();
      const codes = page.locator("main code");
      await expect(codes).toHaveCount(8);
      recoveryCode = (await codes.first().textContent()) ?? "";
      await expect(setupKey).toHaveCount(0);
      await assertNoOverflow();
      await assertNoAdminAccess();
      expect((await postMfa("confirm-initial", "000000")).status()).toBe(403);
      await page.reload();
      await expect(codes).toHaveCount(0);
      if (!arabic) await revokeFounderFromOperator(db, user.id, true);
      // Start each independent scenario with a fresh throttle budget.
      await resetThrottle(db, throttleKey("founder-mfa", user.id));
      await context.clearCookies();
    }

    stage = "password challenge and TOTP login";
    await signIn(founder, "/en/login?next=%2Fen%2Fadmin");
    await page.waitForURL("**/en/login/mfa");
    expect((await context.cookies()).some((cookie) =>
      cookie.name.endsWith("mfa_pending") && cookie.httpOnly && cookie.sameSite === "Strict",
    )).toBe(true);
    await assertNoAdminAccess();
    await expect(page.getByRole("heading", { name: "1. Activation code" })).toHaveCount(0);
    await page.locator("#founder-mfa-code").fill(await authenticatorCode(seed, true));
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await page.waitForURL("**/en/admin");
    await expect(page.getByRole("heading", { name: "Platform admin" })).toBeVisible();

    stage = "age the browser session";
    await db.execute(sql`update sessions set mfa_verified_at = clock_timestamp() - interval '300 seconds' where mfa_verified_at is not null`);
    stage = "stale store creation is rejected";
    await page.locator("#store-name").fill("Isolated browser store");
    await page.getByRole("button", { name: "Create draft", exact: true }).click();
    await expect(page.locator("form.form-card").getByRole("alert")).toContainText("Confirm an authenticator code");
    stage = "step-up accepts a new authenticator step";
    await page.locator("#founder-mfa-code").fill(await authenticatorCode(seed, true));
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(page.getByText("Verified for five minutes.", { exact: false })).toBeVisible();
    stage = "store creation succeeds on explicit retry";
    await page.getByRole("button", { name: "Create draft", exact: true }).click();
    await expect(page.getByRole("link", { name: "Isolated browser store" })).toBeVisible();

    stage = "offline code grants recovery-only access";
    await context.clearCookies();
    await signIn(founder);
    await page.waitForURL("**/en/login/mfa");
    await page.getByRole("button", { name: "Use an offline recovery code" }).click();
    await page.locator("#founder-mfa-code").fill(recoveryCode);
    await page.getByRole("button", { name: "Recover and revoke old access" }).click();
    const replacement = await page.locator("main code").textContent();
    if (!replacement) throw new Error("Replacement key was not displayed.");
    await assertNoAdminAccess();
    stage = "replacement enrollment creates codes without a session";
    await page.locator("#founder-mfa-code").fill(await authenticatorCode(replacement));
    await page.getByRole("button", { name: "Confirm replacement authenticator" }).click();
    await expect(page.locator("main code")).toHaveCount(8);
    await assertNoAdminAccess();
    stage = "full sign-in after recovery";
    await page.getByRole("button", { name: "Start sign-in again" }).click();
    await page.waitForURL("**/en/login");
    await signIn(founder);
    await page.waitForURL("**/en/login/mfa");
    await page.locator("#founder-mfa-code").fill(await authenticatorCode(replacement, true));
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await page.waitForURL("**/en/admin");

    stage = "merchant password sign-in";
    await context.clearCookies();
    await signIn(merchant);
    await page.waitForURL("**/en/app");
    await expect(page.getByRole("heading", { name: "Your stores" })).toBeVisible();
    stage = "merchant and anonymous cannot call enrollment endpoints";
    for (const action of ["activate", "confirm-initial", "enroll"]) {
      const response = await postMfa(action, action === "activate" ? "A".repeat(43) : "000000");
      expect(response.status()).toBe(403);
      expect((await response.json()).error.code).toBe("mfa_expired");
    }
    await context.clearCookies();
    await page.goto(`${origin}/en/login`);
    for (const action of ["activate", "confirm-initial"]) {
      expect((await postMfa(action, "000000")).status()).toBe(403);
    }
    expect(runtimeErrors).toHaveLength(0);
    console.log("Founder browser flow passed: narrow EN/AR enrollment, pending-only authority, TOTP login, step-up, recovery and merchant regression.");
  } catch (error) {
    // Playwright errors may include text from recovery inputs; emit only the stage.
    console.error(`Founder browser flow failed at: ${stage} (${error instanceof Error ? error.name : "error"}).`);
    process.exitCode = 1;
  } finally {
    await browser?.close();
    if (server?.pid && server.exitCode === null && server.signalCode === null) process.kill(-server.pid, "SIGTERM");
    await close();
    await isolated.drop();
  }
}

main().catch(() => {
  console.error("Founder browser flow setup or cleanup failed.");
  process.exitCode = 1;
});
