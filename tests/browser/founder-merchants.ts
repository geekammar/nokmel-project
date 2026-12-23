import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import type { Server as HttpsServer } from "node:https";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import { generateSync } from "otplib";
import { commercialEvidence, managedBotEnrollments, memberships, sessions, stores, users, valueObservations } from "../../src/db/schema";
import { issueSession } from "../../src/modules/identity";
import {
  changeDiscoveryProfile, createDiscoveryNote, createDiscoveryProfile, getDiscoveryProfile, listDiscoveryNotes,
  listDiscoveryProfiles, listValueObservations,
} from "../../src/modules/merchant-discovery";
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from "../../src/shared/cookies";
import { createDisposableDatabase, openDatabase } from "../db/support";
import { configureTestMfa, seedVerifiedFounder } from "../fixtures/founder-mfa";
import { startFounderBrowserTlsProxy } from "../fixtures/founder-browser-tls";

const productionBuild = process.env.FOUNDER_MERCHANTS_PRODUCTION === "1";
const origin = productionBuild ? "https://127.0.0.1:3153" : "http://127.0.0.1:3152";
const screenshotDir = "test-results/founder-merchants";
const contextOptions = { ignoreHTTPSErrors: productionBuild };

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

/** A TOTP for a step strictly newer than any code already accepted by the
 * synthetic factor; the factor rejects replayed steps. */
async function freshStepAuthenticatorCode(seed: string) {
  const elapsed = Date.now() % 30_000;
  await delay(35_100 - elapsed);
  return generateSync({ secret: seed, epoch: Math.floor(Date.now() / 1000) });
}

async function addSession(context: BrowserContext, session: { sessionToken: string; csrfToken: string }) {
  await context.addCookies([
    {
      name: SESSION_COOKIE, value: session.sessionToken, url: origin, secure: productionBuild,
      httpOnly: true, sameSite: "Lax",
    },
    {
      name: CSRF_COOKIE, value: session.csrfToken, url: origin, secure: productionBuild,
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
      await page.screenshot({ path: `${screenshotDir}/${name}.png`, fullPage: true, caret: "initial" });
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

async function reveal(page: Page, selector: string) {
  await page.locator(selector).evaluate((element) => {
    (element as HTMLDetailsElement).open = true;
  });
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

async function seedArchivedFixture(
  db: Parameters<typeof createDiscoveryProfile>[0],
  principal: Parameters<typeof createDiscoveryProfile>[1],
) {
  const archived = await createDiscoveryProfile(db, principal, {
    operationKey: randomUUID(),
    fields: { displayName: "Archived prospect" },
  });
  await changeDiscoveryProfile(db, principal, archived.profileId, {
    command: "archive", expectedRevision: 0, operationKey: randomUUID(),
  });
  return archived;
}

async function seedActiveFixtures(
  db: Parameters<typeof createDiscoveryProfile>[0],
  principal: Parameters<typeof createDiscoveryProfile>[1],
) {
  const attentionProfile = await createDiscoveryProfile(db, principal, {
    operationKey: randomUUID(),
    fields: {
      displayName: "Attention prospect", followUpDate: "2026-12-01", nextAction: "Call the merchant",
      pilotState: "participating",
    },
  });
  for (const name of ["Pagination one", "Pagination two", "Pagination three"]) {
    await createDiscoveryProfile(db, principal, {
      operationKey: randomUUID(), fields: { displayName: name },
    });
  }
  return attentionProfile;
}

async function main() {
  const isolated = await createDisposableDatabase("founder_merchants_browser");
  const { db, close } = openDatabase(isolated.url);
  let stage = "fixture setup";
  let server: ChildProcess | undefined;
  let browser: Browser | undefined;
  let httpsProxy: HttpsServer | undefined;
  try {
    configureTestMfa();
    const [founderUser, merchantUser, buyerUser, secondFounderUser, enrollmentOwnerUser] = await db.insert(users).values([
      { email: "merchant-console-founder@example.test", passwordHash: "fixture", isPlatformAdmin: true },
      { email: "merchant-console-user@example.test", passwordHash: "fixture" },
      { email: "merchant-console-buyer@example.test", passwordHash: "fixture" },
      { email: "merchant-console-founder-2@example.test", passwordHash: "fixture", isPlatformAdmin: true },
      { email: "merchant-console-enrollment-owner@example.test", passwordHash: "fixture" },
    ]).returning({ id: users.id });
    const founder = await seedVerifiedFounder(db, founderUser);
    const secondFounder = await seedVerifiedFounder(db, secondFounderUser);
    const merchant = await issueSession(db, merchantUser.id);
    const buyer = await issueSession(db, buyerUser.id);
    const [store] = await db.insert(stores).values({
      name: "Console linkable store", status: "active", createdBy: founderUser.id,
      nameAr: "متجر قابل للربط", nameEn: "Console linkable store",
      greetingAr: "مرحباً", greetingEn: "Welcome", supportPhone: "+201000000009",
    }).returning({ id: stores.id });
    const [otherStore] = await db.insert(stores).values({
      name: "Second reviewed store", status: "active", createdBy: founderUser.id,
    }).returning({ id: stores.id });
    await db.insert(memberships).values({ storeId: store.id, userId: enrollmentOwnerUser.id, role: "owner" });

    stage = "local server startup";
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", productionBuild ? "start" : "dev", "--hostname", "127.0.0.1", "--port", "3152"], {
      detached: true,
      stdio: process.env.F02E_DEBUG === "1" ? "inherit" : "ignore",
      env: {
        ...process.env, NODE_ENV: productionBuild ? "production" : "development", DATABASE_URL: isolated.url, APP_ORIGIN: origin,
        NEXT_TELEMETRY_DISABLED: "1", NOKMEL_E2E: "1",
      },
    });
    if (productionBuild) httpsProxy = await startFounderBrowserTlsProxy(3153, 3152);
    await waitForUpstream(server);
    browser = await chromium.launch();
    mkdirSync(screenshotDir, { recursive: true });

    stage = "founder-only access";
    const anonymous = await browser.newContext(contextOptions);
    try {
      const page = await anonymous.request.get(`${origin}/en/admin/merchants?segment=S1`, { maxRedirects: 0, headers: { "x-nokmel-founder-return-context": "/en/admin" } });
      expect(page.status()).toBe(307);
      expect(page.headers().location).toContain("/en/admin/login");
      expect(new URL(page.headers().location, origin).searchParams.get("next")).toBe("/en/admin/merchants?segment=S1");
      expect((await anonymous.request.get(`${origin}/ar/admin/merchants`, { maxRedirects: 0 })).status()).toBe(307);
    } finally {
      await anonymous.close();
    }

    const merchantContext = await browser.newContext(contextOptions);
    try {
      await addSession(merchantContext, merchant);
      const page = await merchantContext.request.get(`${origin}/en/admin/merchants`, { maxRedirects: 0 });
      expect(page.status()).toBe(307);
      expect(page.headers().location).toContain("/en/app");
      const earlyDenied = await merchantContext.request.post(`${origin}/api/admin/merchants/${randomUUID()}/notes`, {
        headers: { Origin: origin, [CSRF_HEADER]: merchant.csrfToken, "Content-Type": "application/json" },
        data: {
          command: "create", expectedStoreId: null, operationKey: randomUUID(),
          kind: "general", body: "Unauthorized", source: "founder_observed", observedAt: "2026-12-01T00:00:00Z",
        },
      });
      expect(earlyDenied.status()).toBe(403);
      expect(await earlyDenied.json()).toEqual({ error: { code: "forbidden" } });
    } finally {
      await merchantContext.close();
    }

    const buyerContext = await browser.newContext(contextOptions);
    try {
      await addSession(buyerContext, buyer);
      const page = await buyerContext.request.get(`${origin}/en/admin/merchants`, { maxRedirects: 0 });
      expect(page.status()).toBe(307);
      expect(page.headers().location).toContain("/en/app");
    } finally {
      await buyerContext.close();
    }

    const context = await browser.newContext({
      ...contextOptions,
      viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true, timezoneId: "America/Los_Angeles",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(90_000);
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(error.name));
    page.on("console", (message) => {
      if (message.type() === "error" && process.env.F02E_DEBUG === "1") console.error("PAGE", message.text());
    });
    await addSession(context, founder);

    stage = "empty directory and empty attention";
    const attentionPanel = page.locator("section[aria-labelledby=merchant-attention-title]");
    const directoryPanel = page.locator("section[aria-labelledby=merchant-directory-title]");
    await page.goto(`${origin}/en/admin/merchants`);
    await expect(page.getByRole("heading", { level: 1, name: "Merchants" })).toBeVisible({ timeout: 90_000 });
    await expect(page.locator("header")).toHaveCount(1);
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.locator("header a[href*='/app'], nav a[href*='/app']")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Founder navigation" }).getByRole("link", { name: "Merchants", exact: true }))
      .toHaveAttribute("aria-current", "page");
    await expect(attentionPanel.getByText("Nothing needs attention right now.", { exact: true })).toBeVisible();
    await expect(attentionPanel.locator(".badge")).toHaveCount(0);
    await expect(attentionPanel.getByText("20", { exact: true })).toHaveCount(0);
    await expect(directoryPanel.getByText("No active merchant profiles", { exact: true })).toBeVisible();
    await expect(directoryPanel.getByText("No merchants added yet", { exact: true })).toHaveCount(0);
    await expect(directoryPanel.getByRole("link", { name: "View archived profiles" })).toBeVisible();
    await expect(directoryPanel.locator(".badge")).toHaveCount(0);
    await shot(page, "directory-empty-320-en");

    stage = "archived empty state";
    await page.goto(`${origin}/en/admin/merchants?archive=archived`);
    await expect(directoryPanel.getByRole("heading", { level: 3, name: "No archived profiles" })).toBeVisible();
    await expect(directoryPanel.getByText("No profiles have been archived", { exact: false })).toBeVisible();
    await directoryPanel.getByRole("link", { name: "Back to active merchants" }).click();
    await expect(page).toHaveURL(/\/en\/admin\/merchants$/);

    await page.goto(`${origin}/ar/admin/merchants`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(attentionPanel.getByText("لا شيء يحتاج متابعة الآن.", { exact: true })).toBeVisible();
    await expect(attentionPanel.locator(".badge")).toHaveCount(0);
    await expect(directoryPanel.getByText("لا توجد ملفات تجار نشطة", { exact: true })).toBeVisible();
    await expect(directoryPanel.getByText("لم تُضف أي تاجر بعد", { exact: true })).toHaveCount(0);
    await expect(directoryPanel.getByRole("link", { name: "عرض الملفات المؤرشفة" })).toBeVisible();
    await shot(page, "directory-empty-320-ar");

    stage = "archived-only directory state";
    await seedArchivedFixture(db, founder.principal);
    await page.goto(`${origin}/en/admin/merchants`);
    await expect(directoryPanel.getByText("No active merchant profiles", { exact: true })).toBeVisible();
    await expect(directoryPanel.getByText("No merchants added yet", { exact: true })).toHaveCount(0);
    await directoryPanel.getByRole("link", { name: "View archived profiles" }).click();
    await expect(page).toHaveURL(/archive=archived/);
    await expect(directoryPanel.getByText("Archived prospect", { exact: true })).toBeVisible();

    await page.goto(`${origin}/ar/admin/merchants`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(directoryPanel.getByText("لا توجد ملفات تجار نشطة", { exact: true })).toBeVisible();
    await expect(directoryPanel.getByText("لم تُضف أي تاجر بعد", { exact: true })).toHaveCount(0);
    await directoryPanel.getByRole("link", { name: "عرض الملفات المؤرشفة" }).click();
    await expect(page).toHaveURL(/archive=archived/);
    await expect(directoryPanel.getByText("Archived prospect", { exact: true })).toBeVisible();

    stage = "discovery fixtures";
    const attentionProfile = await seedActiveFixtures(db, founder.principal);

    stage = "authenticated merchant denied on existing discovery profile";
    const existingRecordMerchantContext = await browser.newContext(contextOptions);
    try {
      await addSession(existingRecordMerchantContext, merchant);
      const getDenied = await existingRecordMerchantContext.request.get(
        `${origin}/api/admin/merchants/${attentionProfile.profileId}`,
      );
      expect(getDenied.status()).toBe(403);
      expect(await getDenied.json()).toEqual({ error: { code: "forbidden" } });

      const noteDenied = await existingRecordMerchantContext.request.post(
        `${origin}/api/admin/merchants/${attentionProfile.profileId}/notes`,
        {
          headers: { Origin: origin, [CSRF_HEADER]: merchant.csrfToken, "Content-Type": "application/json" },
          data: {
            command: "create", expectedStoreId: null, operationKey: randomUUID(),
            kind: "general", body: "Unauthorized merchant note", source: "founder_observed",
            observedAt: "2026-12-01T00:00:00Z",
          },
        },
      );
      expect(noteDenied.status()).toBe(403);
      expect(await noteDenied.json()).toEqual({ error: { code: "forbidden" } });

      const editDenied = await existingRecordMerchantContext.request.post(
        `${origin}/api/admin/merchants/${attentionProfile.profileId}`,
        {
          headers: { Origin: origin, [CSRF_HEADER]: merchant.csrfToken, "Content-Type": "application/json" },
          data: {
            command: "edit", expectedRevision: 0, operationKey: randomUUID(),
            fields: { nextAction: "Unauthorized edit" },
          },
        },
      );
      expect(editDenied.status()).toBe(403);
      expect(await editDenied.json()).toEqual({ error: { code: "forbidden" } });
    } finally {
      await existingRecordMerchantContext.close();
    }
    const unchangedNotes = await listDiscoveryNotes(db, founder.sessionToken, attentionProfile.profileId, { limit: 10 });
    expect(unchangedNotes.items).toHaveLength(0);
    const unchangedProfile = await getDiscoveryProfile(db, founder.sessionToken, attentionProfile.profileId);
    expect(unchangedProfile.revision).toBe(0);
    expect(unchangedProfile.nextAction).toBe("Call the merchant");

    stage = "directory at 320px";
    await page.goto(`${origin}/en/admin/merchants`);
    await expect(page.getByRole("heading", { level: 1, name: "Merchants" })).toBeVisible();
    await expect(attentionPanel.getByText("Attention prospect", { exact: true }).first()).toBeVisible();
    await expect(attentionPanel.getByText("Items: 2", { exact: true })).toBeVisible();
    await expect(attentionPanel.getByText("Pilot running without a current-store baseline", { exact: true })).toBeVisible();
    await expect(attentionPanel.locator("li")).toHaveCount(2);
    await expect(attentionPanel.getByText("20", { exact: true })).toHaveCount(0);
    await expect(attentionPanel.getByText("more may exist", { exact: false })).toHaveCount(0);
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
    await reveal(page, "details.merchant-edit-disclosure");
    await expect(editForm.getByRole("button", { name: "Save profile" })).toBeEnabled();
    await editForm.getByText("Pilot and follow-up", { exact: true }).click();
    await editForm.locator("input[name=nextAction]").fill("Follow up next week");
    await editForm.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText("Profile saved.", { exact: true })).toBeVisible();

    stage = "store linking";
    const linkForm = form(page, "Link store");
    const storeSelect = linkForm.locator("select[name=storeId]");
    await expect(storeSelect).toBeEnabled();
    const storeOptions = await storeSelect.locator("option").evaluateAll((entries) =>
      entries.map((entry) => ({ value: (entry as HTMLOptionElement).value, text: entry.textContent ?? "" })));
    const storeValue = storeOptions.find((option) => option.text.includes("Console linkable store"))!.value;
    await storeSelect.selectOption(storeValue);
    await linkForm.locator("input[name=confirm]").check();
    await linkForm.getByRole("button", { name: "Link store" }).click();
    const linkedStorePanel = page.locator("section[aria-labelledby=merchant-store-title]");
    await expect(linkedStorePanel.getByText("Store linked.", { exact: false })).toBeVisible();
    const linkedStore = linkedStorePanel.getByRole("link", { name: "Console linkable store", exact: true });
    await expect(linkedStore).toBeVisible();
    await expect(linkedStore).toHaveAttribute("href", `/en/admin/stores/${storeValue}`);
    await shot(page, "profile-overview-320-en");

    stage = "notes and support summary";
    await page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name: "Notes", exact: true }).click();
    await expect(page).toHaveURL(/tab=notes/);
    await reveal(page, 'details[data-merchant-composer="notes"]');
    const noteForm = form(page, "Add note");
    await expect(noteForm.getByRole("button", { name: "Add note" })).toBeEnabled();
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
      await reveal(page, 'details[data-merchant-composer="value"]');
      const valueForm = form(page, "Save observation");
      await expect(valueForm.getByRole("button", { name: "Save observation" })).toBeEnabled();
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
    const against = await againstSelect.locator("option").filter({ hasText: "7 count" }).getAttribute("value");
    expect(against).toBeTruthy();
    await baselineSelect.selectOption(baseline.value);
    await againstSelect.selectOption(against!);
    await page.getByRole("button", { name: "Compare", exact: true }).click();
    await expect(page.getByText("-30%", { exact: true })).toBeVisible();
    await expect(page.getByText("Decrease", { exact: true })).toBeVisible();
    const [afterValue] = (await listValueObservations(db, founder.sessionToken, profileId)).items;
    expect(afterValue.observedAt).toBe("2026-12-11T09:00:00.000000Z");
    await assertNoOverflow(page, "value 320");
    await shot(page, "value-comparison-320-en");

    stage = "journey evidence";
    await page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name: "Journey", exact: true }).click();
    await page.getByText("Attest journey evidence", { exact: true }).click();
    const journeyForm = form(page, "Attest evidence");
    await expect(journeyForm.getByRole("button", { name: "Attest evidence" })).toBeEnabled();
    await journeyForm.locator("select[name=journeyKey]").selectOption("independent_merchant_use");
    await expect(journeyForm.locator("input[name=realCommerce]")).toBeVisible();
    await expect(journeyForm.locator("input[name=independentlyCompleted]")).toBeVisible();
    await journeyForm.locator("select[name=journeyKey]").selectOption("first_real_order");
    await journeyForm.locator("select[name=source]").selectOption("founder_observed");
    await journeyForm.locator("input[name=occurredAt]").fill("2026-12-11T11:00");
    await journeyForm.locator("textarea[name=body]").fill("First real order observed");
    await journeyForm.locator("input[name=realCommerce]").check();
    await journeyForm.getByRole("button", { name: "Attest evidence" }).click();
    await expect(page.getByText("Journey evidence recorded.", { exact: true })).toBeVisible();
    await expect(page.locator(".merchant-evidence-list").getByText("First real order", { exact: false }).first()).toBeVisible();
    await assertNoOverflow(page, "journey 320");
    await shot(page, "journey-320-en");

    stage = "commercial offer and response";
    await page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name: "Overview", exact: true }).click();
    await page.locator("summary", { hasText: "Record offer" }).click();
    const offerForm = page.locator("form").filter({ has: page.getByLabel("Offer terms") });
    await expect(offerForm.getByRole("button", { name: "Record evidence" })).toBeEnabled();
    await offerForm.locator("input[name=amount]").fill("12.34");
    await offerForm.locator("select[name=currency]").selectOption("EGP");
    await offerForm.locator("select[name=billingInterval]").selectOption("one_time");
    await offerForm.locator("select[name=source]").selectOption("founder_observed");
    await offerForm.locator("input[name=observedAt]").fill("2026-12-11T12:00");
    await offerForm.locator("textarea[name=offerTerms]").fill("Synthetic terms");
    await submitAndWait(page, offerForm.getByRole("button", { name: "Record evidence" }), "/commercial");
    await expect(offerForm.getByText("Commercial evidence recorded.", { exact: true })).toBeVisible();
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
    await expect(paymentForm.getByText("Commercial evidence recorded.", { exact: true })).toBeVisible();
    await expect(page.locator(".console-facts div").filter({ hasText: "Recorded payment evidence" }).getByText("Yes")).toBeVisible();
    await shot(page, "commercial-320-en");

    stage = "founder managed-bot enrollment browser acceptance";
    await page.goto(`${origin}/en/admin/stores/${store.id}`);
    const enrollmentPanel = page.locator("section[aria-labelledby=managed-bot-enrollment-title]");
    await expect(enrollmentPanel.getByText("Not approved", { exact: true })).toBeVisible();
    // Fresh MFA is mandatory for the persistent per-store approval: a stale
    // session must be denied and upgraded before any enrollment is written.
    await db.update(sessions).set({ mfaVerifiedAt: new Date(Date.now() - 300_000) })
      .where(eq(sessions.id, founder.principal.sessionId));
    await submitAndWait(page, enrollmentPanel.getByRole("button", { name: "Approve store", exact: true }), "/managed-bots", 403);
    const enrollmentStepUp = page.locator(".founder-step-up");
    await expect(enrollmentStepUp).toBeVisible();
    await expect(enrollmentPanel.getByText("Not approved", { exact: true })).toBeVisible();
    // freshStepAuthenticatorCode guarantees a TOTP step strictly newer than the
    // payment verification above (the factor rejects replayed steps).
    await enrollmentStepUp.getByRole("textbox", { name: "Six-digit authenticator code" }).fill(await freshStepAuthenticatorCode(founder.seed));
    await enrollmentStepUp.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(enrollmentPanel.getByText("Approved", { exact: true })).toBeVisible();
    expect(await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, store.id)))
      .toMatchObject([{ status: "active", ownerId: enrollmentOwnerUser.id }]);
    await submitAndWait(page, enrollmentPanel.getByRole("button", { name: "Revoke eligibility", exact: true }), "/managed-bots");
    await expect(enrollmentPanel.getByText("Revoked", { exact: true })).toBeVisible();
    expect(await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, store.id)))
      .toMatchObject([{ status: "revoked" }]);
    await submitAndWait(page, enrollmentPanel.getByRole("button", { name: "Restore eligibility", exact: true }), "/managed-bots");
    await expect(enrollmentPanel.getByText("Approved", { exact: true })).toBeVisible();
    expect(await db.select().from(managedBotEnrollments).where(eq(managedBotEnrollments.storeId, store.id)))
      .toMatchObject([{ status: "active", ownerId: enrollmentOwnerUser.id }]);
    await page.goto(`${origin}/en/admin/merchants/${profileId}`);

    stage = "stale revision preserves the draft";
    const profileUrl = `${origin}/en/admin/merchants/${profileId}`;
    await page.goto(profileUrl);
    const secondContext = await browser.newContext(contextOptions);
    await addSession(secondContext, secondFounder);
    const secondPage = await secondContext.newPage();
    const secondForm = form(secondPage, "Save profile");
    const secondSave = secondForm.getByRole("button", { name: "Save profile" });
    const staleForm = form(page, "Save profile");
    const staleSave = staleForm.getByRole("button", { name: "Save profile" });
    await reveal(page, "details.merchant-edit-disclosure");
    await expect(staleSave).toBeEnabled();
    await secondPage.goto(profileUrl);
    await reveal(secondPage, "details.merchant-edit-disclosure");
    await expect(secondSave).toBeEnabled();
    await staleForm.getByText("Identity", { exact: true }).click();
    await expect(staleForm.locator("input[name=businessName]")).toHaveValue("Synthetic Trading");
    await secondForm.getByText("Identity", { exact: true }).click();
    await secondForm.locator("input[name=businessName]").fill("Second Founder business name");
    await secondSave.click();
    await expect(secondPage.getByText("Profile saved.", { exact: true })).toBeVisible();
    await staleForm.getByText("Pilot and follow-up", { exact: true }).click();
    await staleForm.locator("input[name=nextAction]").fill("Draft preserved through conflict");
    await submitAndWait(page, staleSave, `/api/admin/merchants/${profileId}`, 409);
    await expect(page.getByText(/changed elsewhere/)).toBeVisible();
    await expect(staleForm.locator("input[name=nextAction]")).toHaveValue("Draft preserved through conflict");
    await expect(staleForm.locator("input[name=businessName]")).toHaveValue("Second Founder business name");
    expect((await getDiscoveryProfile(db, founder.sessionToken, profileId)).nextAction).toBe("Follow up next week");
    await staleSave.click();
    await expect(page.getByText("Profile saved.", { exact: true })).toBeVisible();
    expect(await getDiscoveryProfile(db, founder.sessionToken, profileId)).toMatchObject({
      businessName: "Second Founder business name", nextAction: "Draft preserved through conflict",
    });

    stage = "same-field conflict with failed refresh and explicit retry";
    await expect(staleSave).toBeEnabled();
    await staleForm.getByText("Pilot and follow-up", { exact: true }).click();
    await staleForm.locator("input[name=nextAction]").fill("First Founder same-field draft");
    await secondPage.goto(profileUrl);
    await reveal(secondPage, "details.merchant-edit-disclosure");
    await expect(secondSave).toBeEnabled();
    await secondForm.getByText("Pilot and follow-up", { exact: true }).click();
    await secondForm.locator("input[name=nextAction]").fill("Second Founder's current value");
    await secondSave.click();
    await expect(secondPage.getByText("Profile saved.", { exact: true })).toBeVisible();
    const detailApi = `${origin}/api/admin/merchants/${profileId}`;
    await page.route(detailApi, (route) => route.request().method() === "GET"
      ? route.fulfill({ status: 503, json: { error: { code: "internal" } } })
      : route.continue());
    await submitAndWait(page, staleSave, detailApi, 409);
    const editPanel = page.locator("section[aria-labelledby=merchant-edit-title]");
    await expect(editPanel.getByRole("alert")).toContainText("latest state could not be refreshed");
    await expect(staleSave).toBeDisabled();
    await expect(staleForm.locator("input[name=nextAction]")).toHaveValue("First Founder same-field draft");
    await page.unroute(detailApi);
    await editPanel.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(editPanel.getByText("Second Founder's current value", { exact: true })).toBeVisible();
    await expect(staleForm.locator("input[name=nextAction]")).toHaveValue("First Founder same-field draft");
    // A button click before acknowledgment must not issue another command.
    await staleSave.click();
    expect((await getDiscoveryProfile(db, founder.sessionToken, profileId)).nextAction).toBe("Second Founder's current value");
    await staleForm.locator("input[name=acceptConflict]").check();
    await staleSave.click();
    await expect(editPanel.getByText("Profile saved.", { exact: true })).toBeVisible();
    expect((await getDiscoveryProfile(db, founder.sessionToken, profileId)).nextAction).toBe("First Founder same-field draft");

    stage = "nullable profile fields clear and a committed write is honest when refresh fails";
    const current = await getDiscoveryProfile(db, founder.sessionToken, profileId);
    await changeDiscoveryProfile(db, secondFounder.principal, profileId, {
      command: "edit", operationKey: randomUUID(), expectedRevision: current.revision,
      fields: { segment: "S1", weeklyOrdersMin: 0, followUpDate: "2026-12-20", otherChannels: ["whatsapp"] },
    });
    await page.goto(profileUrl);
    await reveal(page, "details.merchant-edit-disclosure");
    await expect(staleSave).toBeEnabled();
    await staleForm.getByText("Identity", { exact: true }).click();
    await staleForm.getByText("Operations", { exact: true }).click();
    await staleForm.getByText("Pilot and follow-up", { exact: true }).click();
    await staleForm.locator("input[name=businessName]").fill("");
    await staleForm.locator("select[name=segment]").selectOption("");
    await expect(staleForm.locator("input[name=weeklyOrdersMin]")).toHaveValue("0");
    await staleForm.locator("input[name=weeklyOrdersMin]").fill("");
    await staleForm.locator("input[name=followUpDate]").fill("");
    await staleForm.locator("input[name=otherChannels][value=whatsapp]").uncheck();
    await page.route(detailApi, (route) => route.request().method() === "GET"
      ? route.fulfill({ status: 503, json: { error: { code: "internal" } } })
      : route.continue());
    await submitAndWait(page, staleSave, detailApi);
    await expect(editPanel.getByText("Profile saved.", { exact: true })).toBeVisible();
    await expect(editPanel.getByRole("alert")).toContainText("latest state could not be refreshed");
    await expect(staleSave).toBeDisabled();
    await page.unroute(detailApi);
    await editPanel.getByRole("button", { name: "Try again", exact: true }).click();
    await expect(staleSave).toBeEnabled();
    expect(await getDiscoveryProfile(db, founder.sessionToken, profileId)).toMatchObject({
      businessName: null, segment: null, weeklyOrdersMin: null, followUpDate: null, otherChannels: null,
    });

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

    stage = "a stale note stays in draft until the relink is explicitly reviewed";
    await page.goto(`${profileUrl}?tab=notes`);
    await reveal(page, 'details[data-merchant-composer="notes"]');
    const pendingNote = form(page, "Add note");
    await expect(pendingNote.getByRole("button", { name: "Add note" })).toBeEnabled();
    await expect(pendingNote.getByText(/Console linkable store/)).toBeVisible();
    await pendingNote.locator("textarea[name=body]").fill("Same draft after a deliberate relink");
    await pendingNote.locator("input[name=occurredAt]").fill("2026-12-10T22:03");
    await secondPage.goto(profileUrl);
    const previousLink = form(secondPage, "Unlink store");
    await expect(previousLink.getByRole("button", { name: "Unlink store" })).toBeEnabled();
    await previousLink.locator("input[name=confirm]").check();
    await previousLink.getByRole("button", { name: "Unlink store" }).click();
    await expect(secondPage.getByText("Store unlinked.", { exact: true })).toBeVisible();
    const replacement = form(secondPage, "Link store");
    await expect(replacement.locator("select[name=storeId]")).toBeEnabled();
    await replacement.locator("select[name=storeId]").selectOption(otherStore.id);
    await replacement.locator("input[name=confirm]").check();
    await replacement.getByRole("button", { name: "Link store" }).click();
    await expect(secondPage.getByText("Store linked. Historical evidence keeps its original store scope.", { exact: true })).toBeVisible();
    const noteSubmit = pendingNote.getByRole("button", { name: "Add note" });
    await submitAndWait(page, noteSubmit, "/notes", 409);
    await expect(noteSubmit).toBeDisabled();
    await expect(pendingNote.getByText(/Second reviewed store/)).toBeVisible();
    await expect(pendingNote.locator("textarea[name=body]")).toHaveValue("Same draft after a deliberate relink");
    await pendingNote.getByRole("button", { name: "Use the current scope for this draft" }).click();
    await submitAndWait(page, noteSubmit, "/notes");
    await expect(pendingNote.getByText("Note added.", { exact: true })).toBeVisible();
    expect((await listDiscoveryNotes(db, founder.sessionToken, profileId)).items).toEqual(expect.arrayContaining([
      expect.objectContaining({ body: "Synthetic interview note", storeId: store.id }),
      expect.objectContaining({ body: "Same draft after a deliberate relink", storeId: otherStore.id, occurredAt: "2026-12-10T22:03:00.000000Z" }),
    ]));

    stage = "unlink preserves history";
    await page.goto(profileUrl);
    const unlinkForm = form(page, "Unlink store");
    await unlinkForm.locator("input[name=confirm]").check();
    await unlinkForm.getByRole("button", { name: "Unlink store" }).click();
    await expect(page.getByText("Store unlinked.", { exact: true })).toBeVisible();
    await secondContext.close();

    stage = "historical correction clears optional values and preserves timestamp precision";
    const exactInstant = "2026-12-10T22:00:31.987654Z";
    await createDiscoveryNote(db, founder.principal, profileId, {
      operationKey: randomUUID(), expectedStoreId: null,
      fields: {
        kind: "support", body: "Precise legacy fixture", source: "manual_record", occurredAt: exactInstant,
        durationMinutes: 0, taskContext: "Original task", reference: "Old reference", hypotheses: ["H1"],
      },
    });
    await page.goto(`${profileUrl}?tab=notes`);
    async function correctNote(oldBody: string, newBody: string, time?: string) {
      const record = page.locator(".merchant-evidence-item").filter({ hasText: oldBody });
      await record.locator("summary").filter({ hasText: "Correct note" }).click();
      const correction = record.locator("form").filter({ has: page.locator("[name=correctBody]") });
      await expect(correction.locator("input[name=correctOccurredAt]")).toHaveValue("2026-12-10T22:00");
      await correction.locator("[name=correctBody]").fill(newBody);
      await correction.locator("[name=correctDuration]").fill("");
      await correction.locator("[name=correctTaskContext]").fill("");
      await correction.locator("[name=correctReference]").fill("");
      const selectedHypothesis = correction.locator("[name=correctHypotheses][value=H1]");
      if (await selectedHypothesis.isChecked()) await selectedHypothesis.uncheck();
      if (time) await correction.locator("input[name=correctOccurredAt]").fill(time);
      await correction.locator("[name=confirm]").check();
      await submitAndWait(page, correction.getByRole("button", { name: "Save correction" }), "/notes");
      await expect(page.locator("p.merchant-research-text").filter({ hasText: newBody })).toBeVisible();
    }
    await correctNote("Precise legacy fixture", "Clear old optional measurements");
    const effectiveNotes = () => listDiscoveryNotes(db, founder.sessionToken, profileId, { effectiveOnly: true });
    expect((await effectiveNotes()).items.find(({ body }) => body === "Clear old optional measurements"))
      .toMatchObject({ occurredAt: exactInstant, durationMinutes: null, taskContext: null, reference: null, hypotheses: null });
    await correctNote("Clear old optional measurements", "Explicit change to UTC time", "2026-12-10T21:59");
    expect((await effectiveNotes()).items.find(({ body }) => body === "Explicit change to UTC time")?.occurredAt)
      .toBe("2026-12-10T21:59:00.000000Z");

    stage = "another intentional identical note gets its own operation key";
    await reveal(page, 'details[data-merchant-composer="notes"]');
    const repeatedNote = form(page, "Add note");
    async function createIdenticalNote() {
      await repeatedNote.locator("[name=body]").fill("Repeated deliberate evidence");
      await repeatedNote.locator("[name=occurredAt]").fill("2026-12-10T22:10");
      await submitAndWait(page, repeatedNote.getByRole("button", { name: "Add note" }), "/notes");
      await expect(repeatedNote.locator("[name=body]")).toHaveValue("");
    }
    await createIdenticalNote();
    await createIdenticalNote();
    expect((await effectiveNotes()).items.filter(({ body }) => body === "Repeated deliberate evidence")).toHaveLength(2);

    stage = "comparison stays scoped to the URL's profile";
    await page.goto(`${origin}/en/admin/merchants/${attentionProfile.profileId}?tab=value&compareBaseline=${baseline.value}&compareAgainst=${against}`);
    await expect(page.getByRole("heading", { name: "Attention prospect" })).toBeVisible();
    await expect(page.getByText("Choose two current observations.", { exact: true }).last()).toBeVisible();
    await expect(page.getByText("-30%", { exact: true })).toHaveCount(0);

    stage = "bounded pickers reach a third page and keep draft and exact target";
    const fillerStores = await db.insert(stores).values(Array.from({ length: 55 }, (_, index) => ({
      name: `Historical fixture store ${index}`, createdBy: founderUser.id,
    }))).returning({ id: stores.id, name: stores.name });
    const pickerProfile = await createDiscoveryProfile(db, founder.principal, {
      operationKey: randomUUID(), fields: { displayName: "Bounded choice fixture" },
    });
    const pickerUrl = `${origin}/en/admin/merchants/${pickerProfile.profileId}`;
    await page.goto(pickerUrl);
    const storePanel = page.locator("section[aria-labelledby=merchant-store-title]");
    const pagedStore = form(page, "Link store").locator("select[name=storeId]");
    await expect(pagedStore.locator(`option[value="${store.id}"]`)).toHaveCount(0);
    async function nextChoices(panel: ReturnType<Page["locator"]>, endpoint: string) {
      const response = page.waitForResponse((candidate) => candidate.url().includes(endpoint)
        && candidate.request().method() === "GET" && new URL(candidate.url()).searchParams.has("cursor"));
      const next = panel.getByRole("button", { name: "Load more choices", exact: true });
      await next.click();
      expect((await response).status()).toBe(200);
      await expect(panel.getByRole("button", { name: "First page", exact: true })).toBeEnabled();
    }
    await nextChoices(storePanel, "/unlinked-stores");
    await nextChoices(storePanel, "/unlinked-stores");
    await pagedStore.selectOption(store.id);
    await storePanel.getByRole("button", { name: "First page", exact: true }).click();
    await expect(pagedStore).toHaveValue(store.id);
    await form(page, "Link store").locator("[name=confirm]").check();
    await form(page, "Link store").getByRole("button", { name: "Link store" }).click();
    await expect(storePanel.getByText("Store linked. Historical evidence keeps its original store scope.", { exact: true })).toBeVisible();

    const fixtureDay = (index: number) => new Date(Date.UTC(2026, 1, 1, 12, index)).toISOString();
    const baseOffer = {
      profileId: pickerProfile.profileId, storeId: store.id, createdBy: founderUser.id,
      recordType: "offer" as const, amountMinor: 1234, currency: "EGP" as const, billingInterval: "monthly" as const,
      source: "founder_observed" as const,
    };
    const offerFixtures = await db.insert(commercialEvidence).values(Array.from({ length: 55 }, (_, index) => ({
      ...baseOffer, offerTerms: `Distinct offer version ${index}`, observedAt: fixtureDay(index),
    }))).returning({ id: commercialEvidence.id });
    await db.insert(commercialEvidence).values([
      { ...baseOffer, supersedesId: offerFixtures[3].id, offerTerms: "Corrected terms", observedAt: fixtureDay(57) },
      { ...baseOffer, storeId: otherStore.id, offerTerms: "Historical offer from another store", observedAt: fixtureDay(58) },
    ]);
    await page.goto(pickerUrl);
    const commercialPanel = page.locator("section[aria-labelledby=merchant-commercial-record]");
    await commercialPanel.locator("summary", { hasText: "Record response" }).click();
    const pagedOfferForm = page.locator("form").filter({ has: page.getByLabel("Response to offer") });
    const pagedOffer = pagedOfferForm.locator("select[name=offerId]");
    await pagedOfferForm.locator("[name=notes]").fill("Keep this response draft through pagination");
    await expect(pagedOffer.locator(`option[value="${offerFixtures[0].id}"]`)).toHaveCount(0);
    await expect(pagedOffer.locator("option").filter({ hasText: "Historical offer from another store" })).toHaveCount(0);
    await nextChoices(commercialPanel, "/commercial");
    await nextChoices(commercialPanel, "/commercial");
    await expect(pagedOffer.locator(`option[value="${offerFixtures[3].id}"]`)).toHaveCount(0);
    await pagedOffer.selectOption(offerFixtures[0].id);
    await commercialPanel.getByRole("button", { name: "First page", exact: true }).click();
    await expect(pagedOffer).toHaveValue(offerFixtures[0].id);
    await expect(pagedOfferForm.locator("[name=notes]")).toHaveValue("Keep this response draft through pagination");
    await pagedOfferForm.locator("[name=observedAt]").fill("2026-12-10T22:15");
    await submitAndWait(page, pagedOfferForm.getByRole("button", { name: "Record evidence" }), "/commercial");
    const recorded = await db.select({ offerId: commercialEvidence.offerId }).from(commercialEvidence)
      .where(eq(commercialEvidence.notes, "Keep this response draft through pagination"));
    expect(recorded.map(({ offerId }) => offerId)).toEqual([offerFixtures[0].id]);

    const observationFixtures = await db.insert(valueObservations).values(fillerStores.map<typeof valueObservations.$inferInsert>((historical, index) => ({
      profileId: pickerProfile.profileId, storeId: index < 2 ? store.id : historical.id, createdBy: founderUser.id,
      metric: index < 35 ? "manual_steps" : "tool_count", phase: index % 2 ? "after" : "before",
      unit: "count", numericValue: index === 0 ? "10" : "7", comparisonContext: "Same fixture task",
      source: "founder_observed", observedAt: fixtureDay(index),
    }))).returning({ id: valueObservations.id });
    await page.goto(`${pickerUrl}?tab=value&valueMetric=manual_steps`);
    const comparePanel = page.locator("section[aria-labelledby=merchant-value-comparison]");
    const pagedBaseline = page.getByLabel("Before observation");
    const pagedAgainst = page.getByLabel("During or after observation");
    // The history and the eligible picker reference more than 20 distinct stores between them.
    await expect(pagedBaseline.locator("option").filter({ hasText: fillerStores[54].name })).toHaveCount(1);
    await expect(page.locator(".merchant-evidence-list").getByText(fillerStores[34].name, { exact: false })).toBeVisible();
    await nextChoices(comparePanel, "/observations");
    await nextChoices(comparePanel, "/observations");
    await pagedBaseline.selectOption(observationFixtures[0].id);
    await pagedAgainst.selectOption(observationFixtures[1].id);
    await comparePanel.getByRole("button", { name: "First page", exact: true }).click();
    await expect(pagedBaseline).toHaveValue(observationFixtures[0].id);
    await expect(pagedAgainst).toHaveValue(observationFixtures[1].id);
    await comparePanel.getByRole("button", { name: "Compare", exact: true }).click();
    await expect(comparePanel.getByText("-30%", { exact: true })).toBeVisible();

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
    await page.goto(`${origin}/en/admin/merchants`);
    const searchForm = page.locator("form.merchant-search");
    const advancedForm = page.locator("form.merchant-advanced-filters");
    await searchForm.locator("input[name=q]").fill("Pagination");
    await searchForm.getByRole("button", { name: "Search merchants" }).click();
    await expect(page).toHaveURL(/q=Pagination/);
    await expect(page.getByText("Some filters were invalid", { exact: false })).toHaveCount(0);
    await expect(page.locator(".merchant-directory-list").getByText("Pagination one", { exact: true })).toBeVisible();
    await expect(page.locator(".merchant-directory-list").getByText("Attention prospect", { exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "Pagination one", exact: true }).click();
    await page.getByRole("navigation", { name: "Profile sections" }).getByRole("link", { name: "Notes", exact: true }).click();
    await expect(page).toHaveURL(/tab=notes&back=q%3DPagination/);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator(".founder-nav a[lang=ar]").click();
    await expect(page).toHaveURL(/\/ar\/admin\/merchants\/[0-9a-f-]+\?tab=notes&back=q%3DPagination/);
    await page.locator(".founder-nav a[lang=en]").click();
    await expect(page).toHaveURL(/\/en\/admin\/merchants\/[0-9a-f-]+\?tab=notes&back=q%3DPagination/);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByRole("link", { name: "All merchants" }).click();
    await expect(page).toHaveURL(/q=Pagination/);
    await expect(searchForm.locator("input[name=q]")).toHaveValue("Pagination");
    await searchForm.locator("input[name=q]").fill("No matching fixture");
    await searchForm.getByRole("button", { name: "Search merchants" }).click();
    await expect(page.getByRole("heading", { level: 3, name: "No matching merchants" })).toBeVisible();
    await expect(page.getByText("No merchants match the selected filters.", { exact: true })).toBeVisible();
    await expect(page.getByText("No active merchant profiles", { exact: true })).toHaveCount(0);
    await searchForm.locator("input[name=q]").fill("");
    await searchForm.getByRole("button", { name: "Search merchants" }).click();
    await expect(page).toHaveURL(/\/en\/admin\/merchants$/);
    await page.locator("details.merchant-filters-disclosure summary").click();
    await advancedForm.locator("select[name=archive]").selectOption("archived");
    await advancedForm.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/archive=archived/);
    await expect(page.locator(".merchant-directory-list").getByText("Archived prospect", { exact: true })).toBeVisible();
    await page.goto(`${origin}/en/admin/merchants?limit=2`);
    await searchForm.locator("input[name=q]").fill("DirtyBeforeNextPage");
    await expect(page.getByRole("link", { name: "Next page" })).toBeVisible();
    await page.getByRole("link", { name: "Next page" }).click();
    await expect(page).toHaveURL(/cursor=/);
    await expect(searchForm.locator("input[name=q]")).toHaveValue("");
    await page.getByRole("link", { name: "Due follow-ups" }).click();
    await expect(page).toHaveURL(/followUp=due/);
    await expect(page).not.toHaveURL(/cursor=/);
    await page.getByRole("link", { name: "All active" }).click();
    await expect(page).toHaveURL(/\/en\/admin\/merchants$/);

    stage = "empty cursor page";
    const allActive = await listDiscoveryProfiles(db, founder.sessionToken, { limit: 50 });
    const lastActive = allActive.items.at(-1)!;
    const exhaustedCursor = `${lastActive.createdAt}.${lastActive.id}`;
    await page.goto(`${origin}/en/admin/merchants?limit=2&cursor=${encodeURIComponent(exhaustedCursor)}`);
    await expect(directoryPanel.getByRole("heading", { level: 3, name: "No more profiles on this page" })).toBeVisible();
    await expect(directoryPanel.getByText("No active merchant profiles", { exact: true })).toHaveCount(0);
    await expect(directoryPanel.getByText("No matching merchants", { exact: true })).toHaveCount(0);
    await directoryPanel.getByRole("link", { name: "First page" }).click();
    await expect(page).toHaveURL(/\/en\/admin\/merchants\?limit=2$/);
    await expect(directoryPanel.locator(".merchant-directory-list li")).toHaveCount(2);

    await page.goto(`${origin}/ar/admin/merchants?limit=2&cursor=${encodeURIComponent(exhaustedCursor)}`);
    await expect(directoryPanel.getByRole("heading", { level: 3, name: "لا توجد ملفات أخرى في هذه الصفحة" })).toBeVisible();
    await directoryPanel.getByRole("link", { name: "الصفحة الأولى" }).click();
    await expect(page).toHaveURL(/\/ar\/admin\/merchants\?limit=2$/);

    stage = "invalid query fallback consistency";
    for (const badQuery of [
      "segment=BOGUS&q=Pagination",
      "followUpFrom=2026-02-30&q=Pagination",
      "followUp=unset&followUpFrom=2026-12-01",
      "cursor=bad-cursor&q=Pagination",
    ]) {
      await page.goto(`${origin}/en/admin/merchants?${badQuery}`);
      await expect(page.getByText("Some filters were invalid, so the default view is shown.", { exact: true })).toBeVisible();
      await expect(searchForm.locator("input[name=q]")).toHaveValue("");
      await expect(advancedForm.locator("select[name=segment]")).toHaveValue("");
      await expect(advancedForm.locator("select[name=followUp]")).toHaveValue("");
      await expect(advancedForm.locator("input[name=followUpFrom]")).toHaveValue("");
      await expect(directoryPanel.getByText("Attention prospect", { exact: true })).toBeVisible();
      await expect(directoryPanel.getByRole("link", { name: "First page" })).toHaveCount(0);
      const profileHrefValue = await directoryPanel.locator(".merchant-directory-list a.entity-title").first().getAttribute("href");
      expect(profileHrefValue).toBeTruthy();
      expect(profileHrefValue).not.toMatch(/BOGUS|2026-02-30|unset|bad-cursor|q=Pagination|back=/);
    }

    stage = "Arabic RTL and responsive widths";
    await page.goto(`${origin}/ar/admin/merchants`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1, name: "التجار" })).toBeVisible();
    await expect(page.getByRole("button", { name: "إضافة مهتم محتمل" })).toBeEnabled();
    await expect(attentionPanel.getByText("العناصر: 2", { exact: true })).toBeVisible();
    await expect(attentionPanel.getByText("تجربة جارية دون خط أساس للمتجر الحالي", { exact: true })).toBeVisible();
    await assertNoOverflow(page, "directory ar 320");
    await shot(page, "directory-320-ar");
    await page.setViewportSize({ width: 360, height: 800 });
    await assertNoOverflow(page, "directory ar 360");
    await shot(page, "directory-360-ar");
    await page.setViewportSize({ width: 390, height: 844 });
    await assertNoOverflow(page, "directory ar 390");
    await shot(page, "directory-390-ar");
    await page.setViewportSize({ width: 430, height: 932 });
    await assertNoOverflow(page, "directory ar 430");
    await shot(page, "directory-430-ar");
    await page.setViewportSize({ width: 768, height: 1024 });
    await assertNoOverflow(page, "directory ar 768");
    await shot(page, "directory-768-ar");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/ar/admin/merchants/${pickerProfile.profileId}?tab=journey`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("section[aria-labelledby=merchant-journey-readiness]")).toBeVisible();
    await expect(page.locator("section[aria-labelledby=merchant-journey-readiness]").getByText("buyer_selection")).toHaveCount(0);
    await expect(page.locator("section[aria-labelledby=merchant-journey-readiness]").getByText("اختيار المشتري")).toBeVisible();
    await page.goto(`${origin}/ar/admin/merchants/${attentionProfile.profileId}?tab=notes`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("section[aria-labelledby=merchant-notes-add-title]")).toBeVisible();
    await assertNoOverflow(page, "notes ar 390");
    await shot(page, "notes-390-ar");

    stage = "advanced filter disclosure, chips, quick presets and keyboard access";
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}/en/admin/merchants`);
    const advancedDisclosure = page.locator("details.merchant-filters-disclosure");
    await expect(advancedDisclosure).not.toHaveAttribute("open", "");
    await expect(advancedForm.locator("select[name=segment]")).toBeHidden();
    await expect(advancedForm.locator("select[name=followUp]")).toBeHidden();
    await expect(page.locator(".merchant-filter-chips")).toHaveCount(0);
    await expect(page.locator(".merchant-quick-chips a[aria-current=true]")).toHaveText("All active");

    // Wait until the client shell has hydrated so native keyboard toggling is not reset.
    await page.waitForFunction(() => Boolean(
      document.querySelector(".founder-workspace")?.getAttribute("style")?.match(/--founder-nav-height/),
    ));
    await advancedDisclosure.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(advancedDisclosure).toHaveAttribute("open", "");
    // Keyboard focus moves into the disclosed filter controls.
    await page.keyboard.press("Tab");
    await expect(advancedForm.locator("select[name=archive]")).toBeFocused();
    await advancedForm.locator("select[name=followUp]").selectOption("due");
    await advancedForm.locator("select[name=segment]").selectOption("S2");
    await advancedForm.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/followUp=due/);
    await expect(page).toHaveURL(/segment=S2/);
    await expect(advancedDisclosure).not.toHaveAttribute("open", "");
    await expect(advancedDisclosure.locator(".badge")).toHaveText("2");
    await expect(page.locator(".merchant-filter-chip").filter({ hasText: "Follow-up: Due or overdue" })).toBeVisible();
    await expect(page.locator(".merchant-filter-chip").filter({ hasText: "Segment: S2" })).toBeVisible();
    const chipRemoveBox = await page.locator(".merchant-filter-chip").filter({ hasText: "Segment: S2" }).getByRole("link").boundingBox();
    expect(chipRemoveBox && chipRemoveBox.height >= 44 && chipRemoveBox.width >= 44).toBe(true);
    await advancedDisclosure.locator("summary").click();
    await expect(advancedDisclosure).toHaveAttribute("open", "");
    await expect(advancedForm.locator("select[name=followUp]")).toHaveValue("due");
    await expect(advancedForm.locator("select[name=segment]")).toHaveValue("S2");
    await shot(page, "directory-filters-390-en");

    // Removing a chip collapses/keeps panel closed and clears the removed control state (R01/R02).
    await page.locator(".merchant-filter-chip").filter({ hasText: "Segment: S2" }).getByRole("link").click();
    await expect(page).toHaveURL(/followUp=due/);
    await expect(page).not.toHaveURL(/segment=S2/);
    await expect(advancedDisclosure).not.toHaveAttribute("open", "");
    await expect(advancedForm.locator("select[name=segment]")).toHaveValue("");
    await expect(advancedForm.locator("select[name=followUp]")).toHaveValue("due");
    await expect(page.locator(".merchant-filter-chip").filter({ hasText: "Follow-up: Due or overdue" })).toBeVisible();

    // Browser back/forward keeps uncontrolled form values synced with the URL (R01).
    await page.goBack();
    await expect(page).toHaveURL(/segment=S2/);
    await expect(advancedForm.locator("select[name=segment]")).toHaveValue("S2");
    await page.goForward();
    await expect(page).not.toHaveURL(/segment=S2/);
    await expect(advancedForm.locator("select[name=segment]")).toHaveValue("");

    await page.getByRole("link", { name: "Reset all" }).click();
    await expect(page).toHaveURL(/\/en\/admin\/merchants$/);
    await expect(page.locator(".merchant-filter-chips")).toHaveCount(0);
    await expect(advancedForm.locator("select[name=followUp]")).toHaveValue("");

    // Dirty unsaved search text does not linger after clicking a quick preset, and quick presets do not auto-open filters.
    await searchForm.locator("input[name=q]").fill("UnsavedDirty");
    await page.getByRole("link", { name: "Due follow-ups" }).click();
    await expect(page).toHaveURL(/followUp=due/);
    await expect(advancedDisclosure).not.toHaveAttribute("open", "");
    await expect(searchForm.locator("input[name=q]")).toHaveValue("");
    await expect(advancedForm.locator("select[name=followUp]")).toHaveValue("due");
    await expect(page.locator(".merchant-quick-chips a[aria-current=true]")).toHaveText("Due follow-ups");
    await page.getByRole("link", { name: "All active" }).click();
    await expect(page).toHaveURL(/\/en\/admin\/merchants$/);
    await expect(advancedForm.locator("select[name=followUp]")).toHaveValue("");

    // Validation error for invalid date range inside advanced filters stays open & focused (R02).
    await advancedDisclosure.locator("summary").click();
    await advancedForm.locator("input[name=followUpFrom]").fill("2026-12-20");
    await advancedForm.locator("input[name=followUpThrough]").fill("2026-12-10");
    await advancedForm.getByRole("button", { name: "Apply" }).click();
    await expect(advancedDisclosure).toHaveAttribute("open", "");
    await expect(advancedForm.getByRole("alert")).toBeFocused();
    await advancedForm.locator("input[name=followUpFrom]").fill("");
    await advancedForm.locator("input[name=followUpThrough]").fill("");

    // Applying Due via advanced filters (default archive=active) highlights Due follow-ups preset (R04).
    await advancedForm.locator("select[name=followUp]").selectOption("due");
    await advancedForm.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/followUp=due/);
    await expect(page.locator(".merchant-quick-chips a[aria-current=true]")).toHaveText("Due follow-ups");
    await page.getByRole("link", { name: "All active" }).click();
    await expect(page).toHaveURL(/\/en\/admin\/merchants$/);

    // Whitespace-only search cleans URL and resets input; Arabic/percent search preserves consistency across locale switch.
    await searchForm.locator("input[name=q]").fill("   ");
    await searchForm.getByRole("button", { name: "Search merchants" }).click();
    await expect(page).toHaveURL(/\/en\/admin\/merchants$/);
    await expect(searchForm.locator("input[name=q]")).toHaveValue("");
    await searchForm.locator("input[name=q]").fill("  Pagination  ");
    await searchForm.getByRole("button", { name: "Search merchants" }).click();
    await expect(page).toHaveURL(/q=Pagination/);
    await expect(searchForm.locator("input[name=q]")).toHaveValue("Pagination");
    await searchForm.locator("input[name=q]").fill("UnsavedOnPage");
    await page.getByRole("link", { name: "All active" }).click();
    await expect(page).toHaveURL(/\/en\/admin\/merchants$/);
    await expect(searchForm.locator("input[name=q]")).toHaveValue("");

    // Search preserves other applied filters and stays above the fold with results.
    await page.locator("details.merchant-filters-disclosure summary").click();
    await advancedForm.locator("select[name=followUp]").selectOption("");
    await advancedForm.locator("select[name=segment]").selectOption("");
    await advancedForm.locator("select[name=pilotState]").selectOption("participating");
    await advancedForm.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/pilotState=participating/);
    await expect(page).not.toHaveURL(/segment=/);
    await expect(page).not.toHaveURL(/followUp=/);
    await expect(advancedDisclosure.locator(".badge")).toHaveText("1");
    await searchForm.locator("input[name=q]").fill("Attention");
    await searchForm.getByRole("button", { name: "Search merchants" }).click();
    await expect(page).toHaveURL(/q=Attention/);
    await expect(page).toHaveURL(/pilotState=participating/);
    await expect(page.locator(".merchant-directory-list").getByText("Attention prospect", { exact: true })).toBeVisible();
    await assertNoOverflow(page, "directory filtered 390");

    stage = "composer validation errors stay visible and keyboard-focused and journey never suggests unknown";
    await page.goto(`${origin}/en/admin/merchants/${pickerProfile.profileId}?tab=notes`);
    await reveal(page, 'details[data-merchant-composer="notes"]');
    const emptyNoteSubmit = form(page, "Add note").getByRole("button", { name: "Add note" });
    await emptyNoteSubmit.click();
    const notesAlert = page.locator("section[aria-labelledby=merchant-notes-add-title]").getByRole("alert");
    await expect(notesAlert).toBeFocused();
    await page.locator('details[data-merchant-composer="notes"] summary').click();
    await expect(notesAlert).toBeVisible();
    await page.goto(`${origin}/en/admin/merchants/${pickerProfile.profileId}?tab=journey`);
    await expect(page.locator(".merchant-next-milestone")).toContainText("Not yet");
    await expect(page.locator(".merchant-next-milestone")).not.toContainText("Unknown");
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(`${origin}/en/admin/merchants`);
    await assertNoOverflow(page, "directory dark 390");
    await page.emulateMedia({ colorScheme: "light" });

    stage = "desktop layout";
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${origin}/en/admin/merchants`);
    await expect(page.getByRole("heading", { level: 1, name: "Merchants" })).toBeVisible();
    await assertNoOverflow(page, "directory desktop");
    await shot(page, "directory-1280-en");
    await page.goto(`${origin}/en/admin/merchants/${attentionProfile.profileId}?tab=journey`);
    await expect(page.locator("section[aria-labelledby=merchant-journey-milestones]")).toBeVisible();
    await assertNoOverflow(page, "journey desktop");
    await shot(page, "journey-1280-en");
    await page.goto(`${origin}/en/admin/merchants/${attentionProfile.profileId}?tab=overview`);
    await expect(page.locator("section[aria-labelledby=merchant-commercial-record]")).toBeVisible();
    await expect(page.locator("section[aria-labelledby=merchant-snapshot-title]")).toBeVisible();
    await assertNoOverflow(page, "commercial desktop");
    await shot(page, "commercial-1280-en");
    await shot(page, "profile-overview-1280-en");
    await page.goto(`${origin}/ar/admin/merchants`);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1, name: "التجار" })).toBeVisible();
    await assertNoOverflow(page, "directory desktop ar");
    await shot(page, "directory-1280-ar");

    stage = "directory read failure and recovery";
    await page.setViewportSize({ width: 320, height: 640 });
    await db.execute(sql.raw("alter table stores rename to stores_directory_failure"));
    try {
      await page.goto(`${origin}/ar/admin/merchants`);
      await expect(directoryPanel.getByText("تعذّر تحميل الدليل. لا تُعرض بيانات مخزّنة أو مقدّرة.", { exact: true })).toBeVisible();
      await expect(directoryPanel.getByRole("link", { name: "إعادة المحاولة" })).toBeVisible();

      await page.goto(`${origin}/en/admin/merchants`);
      await expect(directoryPanel.getByText("The directory could not be loaded. No cached or estimated data is shown.", { exact: true })).toBeVisible();
      await expect(directoryPanel.getByRole("link", { name: "Try again" })).toBeVisible();
      await expect(directoryPanel.getByText("No active merchant profiles", { exact: true })).toHaveCount(0);
      await expect(attentionPanel.getByText("Items: 2", { exact: true })).toBeVisible();
      await shot(page, "directory-unavailable-320-en");
    } finally {
      await db.execute(sql.raw("alter table stores_directory_failure rename to stores"));
    }
    await directoryPanel.getByRole("link", { name: "Try again" }).click();
    await expect(directoryPanel.getByText("Attention prospect", { exact: true })).toBeVisible();

    stage = "store picker unavailable vs empty with truthful recovery";
    const pickerFailProfile = await createDiscoveryProfile(db, founder.principal, {
      operationKey: randomUUID(), fields: { displayName: "Picker failure fixture" },
    });
    const pickerFailUrl = `${origin}/en/admin/merchants/${pickerFailProfile.profileId}`;
    const pickerStorePanel = page.locator("section[aria-labelledby=merchant-store-title]");
    const pickerUnavailableEn = "Unlinked stores could not be loaded right now. No cached or estimated choices are shown. Refresh to try again.";
    // Fail only the picker read: the stand-in stores relation exposes just the
    // columns the profile join needs, so the picker query fails while the
    // profile itself still renders.
    await db.execute(sql.raw("alter table stores rename to stores_picker_failure"));
    await db.execute(sql.raw("create view stores as select id, name from stores_picker_failure"));
    try {
      await page.goto(pickerFailUrl);
      await expect(pickerStorePanel.getByText(pickerUnavailableEn, { exact: true })).toBeVisible();
      await expect(pickerStorePanel.getByText("No unlinked stores match this search.", { exact: true })).toHaveCount(0);
      await expect(form(page, "Link store")).toHaveCount(0);
      await shot(page, "picker-unavailable-320-en");
    } finally {
      await db.execute(sql.raw("drop view stores"));
      await db.execute(sql.raw("alter table stores_picker_failure rename to stores"));
    }
    // A successful client retry clears the failure state and enables a valid association.
    await pickerStorePanel.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(pickerStorePanel.getByText(pickerUnavailableEn, { exact: true })).toHaveCount(0);
    const recoveredSelect = form(page, "Link store").locator("select[name=storeId]");
    await expect(recoveredSelect).toBeEnabled();
    await expect(recoveredSelect.locator("option")).toHaveCount(21);
    await shot(page, "picker-recovered-320-en");

    // Genuine successful empty result after a search without matches.
    await pickerStorePanel.locator("input[name=storeQ]").fill("No matching fixture");
    await pickerStorePanel.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(pickerStorePanel.getByText("No unlinked stores match this search.", { exact: true })).toBeVisible();

    // A subsequent failed search reports the failure and never claims emptiness.
    await page.route("**/api/admin/merchants/unlinked-stores*", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ status: 503, json: { error: { code: "internal" } } })
        : route.continue());
    await pickerStorePanel.locator("input[name=storeQ]").fill("Second reviewed");
    await pickerStorePanel.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(pickerStorePanel.getByText("Choices could not be loaded. Try again.", { exact: true })).toBeVisible();
    await expect(pickerStorePanel.getByText("No unlinked stores match this search.", { exact: true })).toHaveCount(0);
    await page.unroute("**/api/admin/merchants/unlinked-stores*");

    // Successful retry recovers the populated result and enables the association.
    await pickerStorePanel.getByRole("button", { name: "Apply filters", exact: true }).click();
    await expect(pickerStorePanel.getByText("Choices could not be loaded. Try again.", { exact: true })).toHaveCount(0);
    const recoveredLinkForm = form(page, "Link store");
    await expect(recoveredLinkForm.locator(`option[value="${otherStore.id}"]`)).toHaveCount(1);
    await recoveredLinkForm.locator("select[name=storeId]").selectOption(otherStore.id);
    await recoveredLinkForm.locator("[name=confirm]").check();
    await submitAndWait(page, recoveredLinkForm.getByRole("button", { name: "Link store", exact: true }),
      `/api/admin/merchants/${pickerFailProfile.profileId}`);
    await expect(pickerStorePanel.getByText("Store linked. Historical evidence keeps its original store scope.", { exact: true })).toBeVisible();

    // Arabic: the same truthful unavailable state, never a false empty claim.
    await db.execute(sql.raw("alter table stores rename to stores_picker_failure"));
    await db.execute(sql.raw("create view stores as select id, name from stores_picker_failure"));
    try {
      await page.goto(`${origin}/ar/admin/merchants/${attentionProfile.profileId}`);
      const arStorePanel = page.locator("section[aria-labelledby=merchant-store-title]");
      await expect(arStorePanel.getByText(
        "تعذّر تحميل المتاجر غير المرتبطة حالياً. لا تُعرض خيارات مخزّنة أو مقدّرة. أعد تحميل الصفحة للمحاولة مجدداً.",
        { exact: true },
      )).toBeVisible();
      await expect(arStorePanel.getByText("لا توجد متاجر غير مرتبطة تطابق هذا البحث.", { exact: true })).toHaveCount(0);
      await expect(page.locator("form").filter({ has: page.getByRole("button", { name: "ربط المتجر", exact: true }) })).toHaveCount(0);
      await shot(page, "picker-unavailable-320-ar");
    } finally {
      await db.execute(sql.raw("drop view stores"));
      await db.execute(sql.raw("alter table stores_picker_failure rename to stores"));
    }

    stage = "profile invalid query notices cover duplicated and bounded values";
    // Duplicated tab parameter reports the notice and shows Overview.
    await page.goto(`${pickerFailUrl}?tab=journey&tab=notes`);
    await expect(page.getByText("The requested tab was unrecognized, so Overview is shown.", { exact: true })).toBeVisible();
    await expect(page.locator("section[aria-labelledby=merchant-snapshot-title]")).toBeVisible();

    // Duplicated enum/boolean filter values produce the filter notice while valid filters remain applied.
    await page.goto(`${pickerFailUrl}?tab=overview&commercialType=offer&commercialType=payment&commercialEffective=1`);
    await expect(page.getByText("Some unrecognized filter values were ignored. Valid filters remain applied.", { exact: true })).toBeVisible();
    await expect(page.locator("form.merchant-filters input[name=commercialEffective]")).toBeChecked();

    // A rejected over-long cursor shows the first-page notice without touching the database.
    await page.goto(`${pickerFailUrl}?tab=overview&commercialCursor=${encodeURIComponent("x".repeat(300))}`);
    await expect(page.getByText("The requested page cursor was invalid, so the first page is shown.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "First page" })).toBeVisible();

    // Duplicated cursor values are reported the same way.
    await page.goto(`${pickerFailUrl}?tab=overview&commercialCursor=AAAA&commercialCursor=BBBB`);
    await expect(page.getByText("The requested page cursor was invalid, so the first page is shown.", { exact: true })).toBeVisible();

    // Notes and value tabs: duplicated filter values are reported without losing the section.
    await page.goto(`${pickerFailUrl}?tab=notes&noteKind=general&noteKind=support`);
    await expect(page.getByText("Some unrecognized filter values were ignored. Valid filters remain applied.", { exact: true })).toBeVisible();
    await expect(page.locator("section[aria-labelledby=merchant-notes-add-title]")).toBeVisible();
    await page.goto(`${pickerFailUrl}?tab=value&valueMetric=manual_steps&valueMetric=tool_count`);
    await expect(page.getByText("Some unrecognized filter values were ignored. Valid filters remain applied.", { exact: true })).toBeVisible();
    await expect(page.locator("section[aria-labelledby=merchant-value-add-title]")).toBeVisible();

    // Journey: an over-long cursor shows the notice and the first page.
    await page.goto(`${pickerFailUrl}?tab=journey&journeyCursor=${encodeURIComponent("y".repeat(201))}`);
    await expect(page.getByText("The requested page cursor was invalid, so the first page is shown.", { exact: true })).toBeVisible();

    // Arabic duplicated tab still reports and lands on the overview.
    await page.goto(`${origin}/ar/admin/merchants/${pickerFailProfile.profileId}?tab=value&tab=notes`);
    await expect(page.getByText("التبويب المطلوب غير معروف، لذا تُعرض النظرة العامة.", { exact: true })).toBeVisible();
    await expect(page.locator("section[aria-labelledby=merchant-snapshot-title]")).toBeVisible();

    stage = "attention projection failure";
    await page.setViewportSize({ width: 320, height: 640 });
    const attentionTable = "value_observations";
    const failedAttentionTable = "value_observations_attention_failure";
    await db.execute(sql.raw(`alter table ${attentionTable} rename to ${failedAttentionTable}`));
    try {
      await page.goto(`${origin}/en/admin/merchants`);
      await expect(attentionPanel.getByText("Attention items could not be loaded. No cached or estimated items are shown.", { exact: true })).toBeVisible();
      await expect(attentionPanel.getByRole("link", { name: "Try again" })).toBeVisible();
      await expect(attentionPanel.locator(".badge")).toHaveCount(0);
      await expect(attentionPanel.locator("li")).toHaveCount(0);
      await expect(attentionPanel.getByText("20", { exact: true })).toHaveCount(0);
      await expect(attentionPanel.getByText("Showing", { exact: false })).toHaveCount(0);
      await shot(page, "directory-attention-unavailable-320-en");
    } finally {
      await db.execute(sql.raw(`alter table ${failedAttentionTable} rename to ${attentionTable}`));
    }
    await page.goto(`${origin}/en/admin/merchants`);
    await expect(attentionPanel.getByText("Items: 2", { exact: true })).toBeVisible();

    stage = "capped attention";
    for (let index = 0; index < 20; index += 1) {
      await createDiscoveryProfile(db, founder.principal, {
        operationKey: randomUUID(),
        fields: { displayName: `Attention fixture ${index}`, followUpDate: "2026-12-01" },
      });
    }
    await page.goto(`${origin}/en/admin/merchants`);
    await expect(attentionPanel.locator(":scope > ul.merchant-attention-list > li")).toHaveCount(2);
    await expect(attentionPanel.locator("li")).toHaveCount(20);
    await expect(attentionPanel.getByText("Items: 20", { exact: true })).toBeVisible();
    await expect(attentionPanel.getByText("Showing 20 items; more may exist.", { exact: true })).toBeVisible();
    await expect(attentionPanel.getByText("Merchants: 20", { exact: true })).toHaveCount(0);
    const searchInputBox = await searchForm.locator("input[name=q]").boundingBox();
    expect(searchInputBox?.y).toBeLessThan(650);
    await page.setViewportSize({ width: 390, height: 844 });
    const searchInputBox390 = await searchForm.locator("input[name=q]").boundingBox();
    expect(searchInputBox390?.y).toBeLessThan(620);
    await page.setViewportSize({ width: 320, height: 640 });
    await assertNoOverflow(page, "directory capped 320");
    await shot(page, "directory-attention-capped-320-en");

    // Verify invalid query pagination link does not propagate rejected filters when >20 active profiles exist
    await page.goto(`${origin}/en/admin/merchants?segment=BOGUS&q=Pagination`);
    await expect(page.getByText("Some filters were invalid, so the default view is shown.", { exact: true })).toBeVisible();
    const cleanNextHref = await directoryPanel.getByRole("link", { name: "Next page" }).getAttribute("href");
    expect(cleanNextHref).toBeTruthy();
    expect(cleanNextHref).toContain("cursor=");
    expect(cleanNextHref).not.toContain("segment=");
    expect(cleanNextHref).not.toContain("q=");

    await page.setViewportSize({ width: 430, height: 932 });
    await page.goto(`${origin}/ar/admin/merchants`);
    await expect(attentionPanel.getByText("العناصر: 20", { exact: true })).toBeVisible();
    await expect(attentionPanel.getByText("يُعرض 20 عنصراً، وقد توجد عناصر أخرى.", { exact: true })).toBeVisible();
    await assertNoOverflow(page, "directory capped ar 430");
    await shot(page, "directory-attention-capped-430-ar");

    expect(runtimeErrors).toEqual([]);
    console.log("Founder merchant discovery browser flow passed: empty directory and attention, archived empty state, add, edit, link, notes, value comparison, journey, commercial, fresh MFA, stale revision, archive/restore, unlink, XSS, search, progressive filter disclosure with chips and reset, quick presets, keyboard access, truthful attention counts, unavailable attention, capped attention, keyset pagination, cursor reset on filter change, Arabic RTL, mobile and desktop layouts.");
  } catch (error) {
    console.error(`Merchant console browser stage failed: ${stage}`);
    const debugPage = browser?.contexts().flatMap((entry) => entry.pages())[0];
    if (debugPage) {
      await debugPage.screenshot({ path: `${screenshotDir}/failure.png`, fullPage: true }).catch(() => undefined);
      console.error("PAGE URL", debugPage.url());
      console.error((await debugPage.textContent("body").catch(() => ""))?.slice(0, 1_500));
    }
    throw error;
  } finally {
    await browser?.close();
    httpsProxy?.closeAllConnections();
    httpsProxy?.close();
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
