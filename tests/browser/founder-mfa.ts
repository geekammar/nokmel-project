import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect, type Browser } from "@playwright/test";
import { sql } from "drizzle-orm";
import { generateSync } from "otplib";
import { founderRecoveryCodes, users } from "../../src/db/schema";
import { bootstrapFirstAdmin, generateOpaqueToken, hashPassword } from "../../src/modules/identity";
import { recoveryDigest } from "../../src/modules/identity/mfa-secrets";
import { createDisposableDatabase, openDatabase } from "../db/support";
import { seedVerifiedFounder } from "../fixtures/founder-mfa";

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
    const user = await bootstrapFirstAdmin(db, { email: founder, password });
    const { seed, generation } = await seedVerifiedFounder(db, user);
    const recoveryCode = generateOpaqueToken();
    await db.insert(founderRecoveryCodes).values({
      userId: user.id, generation, digest: recoveryDigest(recoveryCode, user.id, generation),
    });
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
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(45_000);
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(error.name));

    async function signIn(email: string, path = "/en/login") {
      await page.goto(`${origin}${path}`, { timeout: 60_000 });
      await page.locator("#login-email").fill(email);
      await page.locator("#login-password").fill(password);
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
    }

    async function assertNoAdminAccess() {
      expect((await context.cookies()).some(({ name }) => name.endsWith("_session"))).toBe(false);
      const response = await page.request.post(`${origin}/api/admin/stores`, {
        headers: { Origin: origin }, data: { name: "Denied attempt", operationKey: randomUUID() },
      });
      expect(response.status()).toBe(403);
    }

    stage = "password challenge and TOTP login";
    await signIn(founder, "/en/login?next=%2Fen%2Fadmin");
    await page.waitForURL("**/en/login/mfa");
    expect((await context.cookies()).some((cookie) =>
      cookie.name.endsWith("mfa_pending") && cookie.httpOnly && cookie.sameSite === "Strict",
    )).toBe(true);
    await assertNoAdminAccess();
    await page.locator("#founder-mfa-code").fill(await authenticatorCode(seed));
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
    expect(runtimeErrors).toHaveLength(0);
    console.log("Founder browser flow passed: pending-only, TOTP login, step-up, recovery with replacement, and merchant sign-in.");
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
