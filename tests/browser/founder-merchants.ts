import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { generateSync } from "otplib";
import { sessions, stores, users } from "../../src/db/schema";
import { issueSession } from "../../src/modules/identity";
import { changeDiscoveryProfile, createDiscoveryProfile, getDiscoveryProfile } from "../../src/modules/merchant-discovery";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../src/shared/cookies";
import { createDisposableDatabase, openDatabase } from "../db/support";
import { configureTestMfa, seedVerifiedFounder } from "../fixtures/founder-mfa";

const origin = "http://127.0.0.1:3152";
const screenshotDir = "test-results/founder-merchants";

async function waitForUpstream(server: ChildProcess) {
  const end = Date.now() + 180_000;
  while (Date.now() < end && server.exitCode === null && server.signalCode === null) {
    const response = await fetch(`${origin}/api/healthz`, { signal: AbortSignal.timeout(5_000) }).catch(() => null);
    if (response?.ok) return;
    await delay(250);
  }
  throw new Error("Isolated Next server unavailable.");
}

function authenticatorCode(seed: string) {
  return generateSync({ secret: seed, epoch: Math.floor(Date.now() / 1000) });
}

async function addSession(context: BrowserContext, session: { sessionToken: string; csrfToken: string }) {
  await context.addCookies([
    {
      name: SESSION_COOKIE, value: session.sessionToken, url: origin, secure: false,
      httpOnly: true, sameSite: "Lax",
    },
    {
      name: CSRF_COOKIE, value: session.csrfToken, url: origin, secure: false,
      httpOnly: false, sameSite: "Lax",
    },
  ]);
}

async function assertNoOverflow(page: Page, label: string) {
  await expect.poll(async () => {
    try {
      return await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    } catch {
      return false;
    }
  }, { timeout: 20_000, message: `${label} overflows horizontally` }).toBe(true);
}

async function shot(page: Page, name: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await page.addStyleTag({ content: "nextjs-portal{display:none !important}" }).catch(() => undefined);
      await page.screenshot({ path: `${screenshotDir}/${name}.png`, fullPage: true });
      return;
    } catch (error) {
      if (attempt >= 2) throw error;
      await delay(500);
    }
  }
}

function form(page: Page, button: string) {
  return page.locator("form").filter({ has: page.getByRole("button", { name: button, exact: true }) });
}

async function submitAndWait(page: Page, button: ReturnType<Page["getByRole"]>, path: string, expected = 200) {
  const response = page.waitForResponse((candidate) =>
    candidate.url().includes(path) && candidate.request().method() === "POST", { timeout: 60_000 });
  await button.click();
  expect((await response).status()).toBe(expected);
}

async function openProfile(page: Page, name: string) {
  await page.getByRole("link", { name, exact: true }).first().click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

async function main() {
  const isolated = await createDisposableDatabase("founder_merchants_browser");
  const { db, close } = openDatabase(isolated.url);
  let stage = "fixture setup";
  let server: ChildProcess | undefined;
  let browser: Browser | undefined;
  try {
    configureTestMfa();
    const [founderUser, merchantUser, buyerUser] = await db.insert(users).values([
      { email: "merchant-console-founder@example.test", passwordHash: "fixture", isPlatformAdmin: true },
      { email: "merchant-console-user@example.test", passwordHash: "fixture" },
      { email: "merchant-console-buyer@example.test", passwordHash: "fixture" },
    ]).returning({ id: users.id });
    const founder = await seedVerifiedFounder(db, founderUser);
    const merchant = await issueSession(db, merchantUser.id);
    const buyer = await issueSession(db, buyerUser.id);
    const [store] = await db.insert(stores).values({
      name: "Console linkable store", status: "active", createdBy: founderUser.id,
      nameAr: "متجر قابل للربط", nameEn: "Console linkable store",
      greetingAr: "مرحباً", greetingEn: "Welcome", supportPhone: "+201000000009",
    }).returning({ id: stores.id });

    stage = "discovery fixtures";
    const attentionProfile = await createDiscoveryProfile(db, founder.principal, {
      operationKey: randomUUID(),
      fields: {
        displayName: "Attention prospect", followUpDate: "2026-12-01", nextAction: "Call the merchant",
        pilotState: "participating",
      },
    });
    await createDiscoveryProfile(db, founder.principal, {
      operationKey: randomUUID(),
      fields: { displayName: "Archived prospect" },
    }).then(async (result) => {
      await changeDiscoveryProfile(db, founder.principal, result.profileId, {
        command: "archive", expectedRevision: 0, operationKey: randomUUID(),
      });
    });
    for (const name of ["Pagination one", "Pagination two", "Pagination three"]) {
      await createDiscoveryProfile(db, founder.principal, {
        operationKey: randomUUID(), fields: { displayName: name },
      });
    }

    stage = "local server startup";
    // A production or earlier dev cache can leave the dev client manifest stale.
    rmSync(new URL("../../.next", import.meta.url), { recursive: true, force: true });
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "3152"], {
      detached: true,
      stdio: process.env.F02E_DEBUG === "1" ? "inherit" : "ignore",
      env: {
        ...process.env, NODE_ENV: "development", DATABASE_URL: isolated.url, APP_ORIGIN: origin,
        NEXT_TELEMETRY_DISABLED: "1", NOKMEL_E2E: "1",
      },
    });
    await waitForUpstream(server);
    browser = await chromium.launch();
    mkdirSync(screenshotDir, { recursive: true });

    stage = "founder-only access";
    const anonymous = await browser.newContext();
    try {
      const page = await anonymous.request.get(`${origin}/en/admin/merchants`, { maxRedirects: 0 });
      expect(page.status()).toBe(307);
      expect(page.headers().location).toContain("/en/login");
      expect((await anonymous.request.get(`${origin}/ar/admin/merchants`, { maxRedirects: 0 })).status()).toBe(307);
    } finally {
      await anonymous.close();
    }

    const merchantContext = await browser.newContext();
    try {
      await addSession(merchantContext, merchant);
      const page = await merchantContext.request.get(`${origin}/en/admin/merchants`, { maxRedirects: 0 });
      expect(page.status()).toBe(307);
      expect(page.headers().location).toContain("/en/app");
      expect((await merchantContext.request.post(`${origin}/api/admin/merchants/${attentionProfile.profileId}/notes`, {
        headers: { Origin: origin, "Content-Type": "application/json" },
        data: { command: "create", operationKey: randomUUID(), fields: {} },
      })).status()).toBe(403);
    } finally {
      await merchantContext.close();
    }

    const buyerContext = await browser.newContext();
    try {
      await addSession(buyerContext, buyer);
      const page = await buyerContext.request.get(`${origin}/en/admin/merchants`, { maxRedirects: 0 });
      expect(page.status()).toBe(307);
      expect(page.headers().location).toContain("/en/app");
    } finally {
      await buyerContext.close();
    }

    const context = await browser.newContext({
      viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(error.name));
    page.on("console", (message) => {
      if (message.type() === "error" && process.env.F02E_DEBUG === "1") console.error("PAGE", message.text());
    });
    await addSession(context, founder);

    stage = "directory at 320px";
    await page.goto(`${origin}/en/admin/merchants`);
    await expect(page.getByRole("heading", { level: 1, name: "Merchant discovery" })).toBeVisible();
    await expect(page.getByText("Attention prospect", { exact: true })).toBeVisible();
    await assertNoOverflow(page, "directory 320");
    await shot(page, "directory-320-en");

    stage = "prospect creation";
    await page.getByRole("button", { name: "Add prospect" }).click();
    const addForm = form(page, "Create prospect");
    await addForm.locator("input[name=displayName]").fill("Console prospect E2E");
    await addForm.getByText("Identity", { exact: true }).click();
    await addForm.locator("input[name=businessName]").fill("Synthetic Trading");
    await addForm.getByText("Pilot and follow-up", { exact: true }).click();
    await addForm.locator("input[name=nextAction]").fill("Initial founder follow-up");
    await addForm.getByRole("button", { name: "Create prospect" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Prospect created." })).toBeVisible();
    await page.getByRole("link", { name: "Open the new profile" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Console prospect E2E" })).toBeVisible();
    const profileId = new URL(page.url()).pathname.split("/").pop()!;

    stage = "progressive profile edit";
    const editForm = form(page, "Save profile");
    await editForm.getByText("Pilot and follow-up", { exact: true }).click();
    await editForm.locator("input[name=nextAction]").fill("Follow up next week");
    await editForm.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Profile saved.", { exact: true })).toBeVisible();

    stage = "store linking";
    const linkForm = form(page, "Link store");
    const storeSelect = linkForm.locator("select[name=storeId]");
    const storeOptions = await storeSelect.locator("option").evaluateAll((entries) =>
      entries.map((entry) => ({ value: (entry as HTMLOptionElement).value, text: entry.textContent ?? "" })));
    const storeValue = storeOptions.find((option) => option.text.includes("Console linkable store"))!.value;
    await storeSelect.selectOption(storeValue);
    await linkForm.locator("input[name=confirm]").check();
    await linkForm.getByRole("button", { name: "Link store" }).click();
    await expect(page.getByText("Store linked.", { exact: false })).toBeVisible();
    await expect(page.getByRole("link", { name: "Console linkable store", exact: true })).toBeVisible();
    await shot(page, "profile-overview-320-en");

    stage = "notes and support summary";
    await page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name: "Notes", exact: true }).click();
    await expect(page).toHaveURL(/tab=notes/);
    const noteForm = form(page, "Add note");
    await noteForm.locator("select[name=kind]").selectOption("interview");
    await noteForm.locator("textarea[name=body]").fill("Synthetic interview note");
    await noteForm.locator("select[name=source]").selectOption("founder_observed");
    await noteForm.locator("input[name=occurredAt]").fill("2026-12-11T10:00");
    await noteForm.locator("input[name=durationMinutes]").fill("30");
    await noteForm.getByRole("button", { name: "Add note" }).click();
    await expect(page.getByText("Note added.", { exact: true })).toBeVisible();
    await expect(page.getByText("Synthetic interview note", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Interview duration is never counted as support time.")).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(/tab=notes/);
    await expect(page.getByText("Synthetic interview note", { exact: true }).first()).toBeVisible();
    await assertNoOverflow(page, "notes 320");
    await shot(page, "notes-320-en");

    stage = "value observation and comparison";
    await page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name: "Value", exact: true }).click();
    async function addObservation(value: string, phase: string, when: string) {
      const valueForm = form(page, "Save observation");
      await valueForm.locator("select[name=metric]").selectOption("manual_steps");
      await valueForm.locator("select[name=phase]").selectOption(phase);
      await valueForm.locator("select[name=source]").selectOption("founder_observed");
      await valueForm.locator("input[name=observedAt]").fill(when);
      await valueForm.locator("input[name=numericValue]").fill(value);
      await valueForm.locator("textarea[name=comparisonContext]").fill("Same checkout process");
      await submitAndWait(page, valueForm.getByRole("button", { name: "Save observation" }), "/observations");
      await expect(page.getByText("Observation saved.", { exact: true })).toBeVisible();
    }
    await addObservation("10", "before", "2026-12-10T09:00");
    await expect(page.locator(".merchant-evidence-list .merchant-evidence-item")).toHaveCount(1);
    await addObservation("7", "during", "2026-12-11T09:00");
    await expect(page.locator(".merchant-evidence-list .merchant-evidence-item")).toHaveCount(2);
    const baselineSelect = page.getByLabel("Before observation");
    const againstSelect = page.getByLabel("During or after observation");
    const options = await baselineSelect.locator("option").evaluateAll((entries) =>
      entries.map((entry) => ({ value: (entry as HTMLOptionElement).value, text: entry.textContent ?? "" })));
    const baseline = options.find((option) => option.text.includes("10 count"))!;
    const against = options.find((option) => option.text.includes("7 count"))!;
    await baselineSelect.selectOption(baseline.value);
    await againstSelect.selectOption(against.value);
    await page.getByRole("button", { name: "Compare", exact: true }).click();
    await expect(page.getByText("-30%", { exact: true })).toBeVisible();
    await expect(page.getByText("Decrease", { exact: true })).toBeVisible();
    await assertNoOverflow(page, "value 320");
    await shot(page, "value-comparison-320-en");

    stage = "journey evidence";
    await page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name: "Journey", exact: true }).click();
    await page.getByText("Attest journey evidence", { exact: true }).click();
    const journeyForm = form(page, "Attest evidence");
    await journeyForm.locator("select[name=journeyKey]").selectOption("first_real_order");
    await journeyForm.locator("select[name=source]").selectOption("founder_observed");
    await journeyForm.locator("input[name=occurredAt]").fill("2026-12-11T11:00");
    await journeyForm.locator("textarea[name=body]").fill("First real order observed");
    await journeyForm.getByRole("button", { name: "Attest evidence" }).click();
    await expect(page.getByText("Journey evidence recorded.", { exact: true })).toBeVisible();
    await expect(page.getByText("First real order", { exact: false }).first()).toBeVisible();
    await assertNoOverflow(page, "journey 320");
    await shot(page, "journey-320-en");

    stage = "commercial offer and response";
    await page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name: "Overview", exact: true }).click();
    await page.locator("summary", { hasText: "Record offer" }).click();
    const offerForm = page.locator("form").filter({ has: page.getByLabel("Offer terms") });
    await offerForm.locator("input[name=amount]").fill("12.34");
    await offerForm.locator("select[name=currency]").selectOption("EGP");
    await offerForm.locator("select[name=billingInterval]").selectOption("one_time");
    await offerForm.locator("select[name=source]").selectOption("founder_observed");
    await offerForm.locator("input[name=observedAt]").fill("2026-12-11T12:00");
    await offerForm.locator("textarea[name=offerTerms]").fill("Synthetic terms");
    await submitAndWait(page, offerForm.getByRole("button", { name: "Record evidence" }), "/commercial");
    await expect(page.getByText("Commercial evidence recorded.", { exact: true })).toBeVisible();
    await page.locator("summary", { hasText: "Record response" }).click();
    const responseForm = page.locator("form").filter({ has: page.getByLabel("Response to offer") });
    await responseForm.locator("select[name=offerId]").selectOption({ index: 1 });
    await responseForm.locator("select[name=responseState]").selectOption("accepted");
    await responseForm.locator("select[name=source]").selectOption("merchant_reported");
    await responseForm.locator("input[name=observedAt]").fill("2026-12-11T12:30");
    await submitAndWait(page, responseForm.getByRole("button", { name: "Record evidence" }), "/commercial");
    await expect(page.getByText("Accepted", { exact: true }).first()).toBeVisible();

    stage = "fresh MFA payment";
    await db.update(sessions).set({ mfaVerifiedAt: new Date(Date.now() - 300_000) })
      .where(eq(sessions.id, founder.principal.sessionId));
    await page.locator("summary", { hasText: "Record observed payment" }).click();
    const paymentForm = page.locator("form").filter({ has: page.getByLabel("Payment for offer") });
    await paymentForm.locator("select[name=offerId]").selectOption({ index: 1 });
    await paymentForm.locator("input[name=amount]").fill("12.34");
    await paymentForm.locator("select[name=currency]").selectOption("EGP");
    await paymentForm.locator("select[name=source]").selectOption("founder_observed");
    await paymentForm.locator("input[name=observedAt]").fill("2026-12-11T13:00");
    await paymentForm.locator("input[name=confirm]").check();
    await submitAndWait(page, paymentForm.getByRole("button", { name: "Record evidence" }), "/commercial", 403);
    const stepUp = page.locator(".founder-step-up");
    await expect(stepUp).toBeVisible();
    await stepUp.getByRole("textbox", { name: "Six-digit authenticator code" }).fill(authenticatorCode(founder.seed));
    await stepUp.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(stepUp).toHaveCount(0);
    await expect(paymentForm.locator("input[name=amount]")).toHaveValue("12.34");
    await submitAndWait(page, paymentForm.getByRole("button", { name: "Record evidence" }), "/commercial");
    await expect(page.getByText("Commercial evidence recorded.", { exact: true })).toBeVisible();
    await expect(page.locator(".console-facts div").filter({ hasText: "Recorded payment evidence" }).getByText("Yes")).toBeVisible();
    await shot(page, "commercial-320-en");

    stage = "stale revision preserves the draft";
    await page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name: "Overview", exact: true }).click();
    const staleForm = form(page, "Save profile");
    await staleForm.getByText("Pilot and follow-up", { exact: true }).click();
    await staleForm.locator("input[name=nextAction]").fill("Draft preserved through conflict");
    const current = await getDiscoveryProfile(db, founder.sessionToken, profileId);
    expect(current).toBeTruthy();
    await changeDiscoveryProfile(db, founder.principal, current!.id, {
      command: "edit", expectedRevision: current!.revision, operationKey: randomUUID(),
      fields: { teamSize: 4 },
    });
    await staleForm.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText(/changed elsewhere/)).toBeVisible();
    await expect(staleForm.locator("input[name=nextAction]")).toHaveValue("Draft preserved through conflict");
    await staleForm.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Profile saved.", { exact: true })).toBeVisible();

    stage = "archive and restore";
    await page.goto(`${origin}/en/admin/merchants`);
    await openProfile(page, "Console prospect E2E");
    const archiveForm = form(page, "Archive profile");
    await archiveForm.locator("input[name=confirm]").check();
    await archiveForm.getByRole("button", { name: "Archive profile" }).click();
    await expect(page.getByText("Profile archived.", { exact: true })).toBeVisible();
    await expect(page.getByText("This profile is archived.", { exact: false })).toBeVisible();
    const restoreForm = form(page, "Restore profile");
    await restoreForm.locator("input[name=confirm]").check();
    await restoreForm.getByRole("button", { name: "Restore profile" }).click();
    await expect(page.getByText("Profile restored.", { exact: true })).toBeVisible();

    stage = "unlink preserves history";
    const unlinkForm = form(page, "Unlink store");
    await unlinkForm.locator("input[name=confirm]").check();
    await unlinkForm.getByRole("button", { name: "Unlink store" }).click();
    await expect(page.getByText("Store unlinked.", { exact: true })).toBeVisible();

    stage = "XSS-safe research text";
    await page.goto(`${origin}/en/admin/merchants`);
    await page.getByRole("button", { name: "Add prospect" }).click();
    const xssForm = form(page, "Create prospect");
    await xssForm.locator("input[name=displayName]").fill("<b>Literal XSS</b>");
    await xssForm.getByRole("button", { name: "Create prospect" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Prospect created." })).toBeVisible();
    await page.getByRole("link", { name: "Open the new profile" }).click();
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText("<b>Literal XSS</b>");
    await expect(heading.locator("b")).toHaveCount(0);
    await expect(heading.locator("img")).toHaveCount(0);

    stage = "directory filters, return context and keyset pagination";
    await page.goto(`${origin}/en/admin/merchants?q=Pagination&archive=active`);
    await page.getByRole("link", { name: "Pagination one", exact: true }).click();
    await page.getByRole("link", { name: "All merchants" }).click();
    await expect(page).toHaveURL(/q=Pagination/);
    await page.goto(`${origin}/en/admin/merchants?limit=2`);
    await expect(page.getByRole("link", { name: "Next page" })).toBeVisible();
    await page.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/cursor=/);

    stage = "Arabic RTL and responsive widths";
    await page.goto(`${origin}/ar/admin/merchants`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await assertNoOverflow(page, "directory ar 320");
    await shot(page, "directory-320-ar");
    await page.setViewportSize({ width: 360, height: 800 });
    await assertNoOverflow(page, "directory ar 360");
    await shot(page, "directory-360-ar");
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoOverflow(page, "directory ar 390");
    await shot(page, "directory-390-ar");
    await page.goto(`${origin}/ar/admin/merchants/${attentionProfile.profileId}?tab=notes`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await assertNoOverflow(page, "notes ar 390");
    await shot(page, "notes-390-ar");

    stage = "desktop layout";
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${origin}/en/admin/merchants`);
    await assertNoOverflow(page, "directory desktop");
    await shot(page, "directory-1280-en");
    await page.goto(`${origin}/en/admin/merchants/${attentionProfile.profileId}?tab=journey`);
    await assertNoOverflow(page, "journey desktop");
    await shot(page, "journey-1280-en");
    await page.goto(`${origin}/en/admin/merchants/${attentionProfile.profileId}?tab=overview`);
    await assertNoOverflow(page, "commercial desktop");
    await shot(page, "commercial-1280-en");

    expect(runtimeErrors).toEqual([]);
    console.log("Founder merchant discovery browser flow passed: directory, add, edit, link, notes, value comparison, journey, commercial, fresh MFA, stale revision, archive/restore, unlink, XSS, filters, keyset pagination, Arabic RTL, mobile and desktop layouts.");
  } catch (error) {
    console.error(`Merchant console browser stage failed: ${stage}`);
    const debugPage = browser?.contexts().flatMap((entry) => entry.pages())[0];
    if (debugPage) {
      await debugPage.screenshot({ path: `${screenshotDir}/failure.png`, fullPage: true }).catch(() => undefined);
      console.error((await debugPage.textContent("body").catch(() => ""))?.slice(0, 1_500));
    }
    throw error;
  } finally {
    await browser?.close();
    if (server?.pid) {
      try { process.kill(-server.pid, "SIGTERM"); } catch { /* already stopped */ }
    }
    await close();
    await isolated.drop();
  }
}

main().catch((error) => {
  console.error("Founder merchant discovery browser flow failed.", error);
  process.exitCode = 1;
});
