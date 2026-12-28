import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect, type Browser } from "@playwright/test";
import { eq, sql } from "drizzle-orm";
import { generateSync } from "otplib";
import { invitations, memberships, stores, users } from "../../src/db/schema";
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
  // A production or earlier dev cache in .next can leave the dev server's
  // client manifest stale and block hydration. The browser flow owns this cache.
  rmSync(new URL("../../.next", import.meta.url), { recursive: true, force: true });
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
    const operationKeys = new Map<string, string[]>();
    page.on("pageerror", (error) => runtimeErrors.push(error.name));
    page.on("dialog", (dialog) => dialog.accept());
    page.on("request", (request) => {
      if (request.method() !== "POST") return;
      let body: unknown;
      try {
        body = request.postDataJSON();
      } catch {
        return;
      }
      if (!body || typeof body !== "object" || typeof (body as { operationKey?: unknown }).operationKey !== "string") return;
      const path = new URL(request.url()).pathname;
      operationKeys.set(path, [...(operationKeys.get(path) ?? []), (body as { operationKey: string }).operationKey]);
    });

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
      const current = stage;
      stage = `${current}: no session cookie`;
      expect((await context.cookies()).some(({ name }) => name.endsWith("_session"))).toBe(false);
      stage = `${current}: admin page redirect`;
      const adminPage = await page.request.get(`${origin}/en/admin`, { maxRedirects: 0 });
      expect(adminPage.status()).toBe(307);
      expect(adminPage.headers().location).toContain("/en/admin/login");
      stage = `${current}: protected write rejected`;
      const response = await page.request.post(`${origin}/api/admin/stores`, {
        headers: { Origin: origin }, data: { name: "Denied attempt", operationKey: randomUUID() },
      });
      expect(response.status()).toBe(403);
      stage = current;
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

    async function ageSession() {
      await db.execute(sql`update sessions set mfa_verified_at = clock_timestamp() - interval '300 seconds' where mfa_verified_at is not null`);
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
    await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();

    stage = "dashboard hides step-up on initial load";
    await expect(page.locator(".founder-step-up")).toHaveCount(0);
    await expect(page.locator("#founder-mfa-code")).toHaveCount(0);

    stage = "age the browser session";
    await ageSession();
    stage = "browsing with stale verification never prompts for step-up";
    await page.reload();
    await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();
    await expect(page.locator(".founder-step-up")).toHaveCount(0);
    await expect(page.locator("#founder-mfa-code")).toHaveCount(0);

    stage = "stale store creation on /admin/stores requests step-up without losing input";
    await page.getByRole("navigation", { name: "Founder navigation" }).getByRole("link", { name: "Stores", exact: true }).click();
    await page.waitForURL("**/en/admin/stores");
    await expect(page.getByRole("heading", { name: "Stores", level: 1 })).toBeVisible();
    await page.locator("#store-name").fill("Isolated browser store");
    await page.getByRole("button", { name: "Create draft", exact: true }).click();
    const stepUp = page.locator(".founder-step-up");
    await expect(stepUp).toBeVisible();
    await expect(stepUp.getByRole("heading", { name: "Refresh verification" })).toBeFocused();
    await expect(page.locator("#store-name")).toHaveValue("Isolated browser store");
    const firstCreateKeys = operationKeys.get("/api/admin/stores") ?? [];
    expect(firstCreateKeys).toHaveLength(1);
    const storeOperationKey = firstCreateKeys[0];

    stage = "step-up cancellation keeps the store input and operation key";
    await stepUp.getByRole("button", { name: "Cancel verification", exact: true }).click();
    await expect(stepUp).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Create draft", exact: true })).toBeFocused();
    await expect(page.getByText("Verification cancelled. Your input is still here; retry the action when ready.", { exact: true }))
      .toBeVisible();
    await expect(page.locator("#store-name")).toHaveValue("Isolated browser store");
    expect((operationKeys.get("/api/admin/stores") ?? [])).toHaveLength(1);
    expect(await db.select().from(stores).where(eq(stores.name, "Isolated browser store"))).toHaveLength(0);

    stage = "explicit store retry reuses the operation key and requests step-up";
    await page.getByRole("button", { name: "Create draft", exact: true }).click();
    await expect(stepUp).toBeVisible();
    const retriedCreateKeys = operationKeys.get("/api/admin/stores") ?? [];
    expect(retriedCreateKeys).toHaveLength(2);
    expect(retriedCreateKeys[1]).toBe(storeOperationKey);

    stage = "invalid step-up code keeps the form and shows feedback";
    await stepUp.getByRole("textbox", { name: "Six-digit authenticator code" }).fill("000000");
    await stepUp.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(stepUp.getByRole("alert")).toContainText("invalid or already used");
    await expect(stepUp).toBeVisible();

    stage = "step-up verification dismisses without replaying the store action";
    await stepUp.getByRole("textbox", { name: "Six-digit authenticator code" }).fill(await authenticatorCode(seed, true));
    await stepUp.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(stepUp).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Create draft", exact: true })).toBeFocused();
    await expect(page.getByText("Verified for five minutes. You can retry your action.", { exact: true })).toBeVisible();
    await expect(page.locator("#store-name")).toHaveValue("Isolated browser store");
    expect((operationKeys.get("/api/admin/stores") ?? [])).toHaveLength(2);

    stage = "single store write after explicit retry";
    await page.getByRole("button", { name: "Create draft", exact: true }).click();
    await expect(page.getByRole("link", { name: "Isolated browser store" })).toBeVisible();
    const createdStores = await db.select().from(stores).where(eq(stores.name, "Isolated browser store"));
    expect(createdStores).toHaveLength(1);
    const createdStore = createdStores[0];
    const completedCreateKeys = operationKeys.get("/api/admin/stores") ?? [];
    expect(completedCreateKeys).toHaveLength(3);
    expect(completedCreateKeys[2]).toBe(storeOperationKey);

    const [disableTarget] = await db.insert(users).values({
      email: "disable-browser@example.test", passwordHash: await hashPassword(password),
    }).returning({ id: users.id });
    await db.insert(memberships).values({
      storeId: createdStore.id, userId: disableTarget.id, role: "member", status: "active",
    });

    stage = "Arabic store page hides step-up while browsing with a stale session";
    await resetThrottle(db, throttleKey("founder-mfa", user.id));
    const storePath = `/ar/admin/stores/${createdStore.id}`;
    await page.goto(`${origin}${storePath}`);
    expect(await page.locator("html").getAttribute("dir")).toBe("rtl");
    await expect(page.locator(".founder-step-up")).toHaveCount(0);
    await ageSession();
    await page.goto(`${origin}${storePath}`);
    await expect(page.getByRole("link", { name: "المتاجر" })).toBeVisible();
    await expect(page.locator(".founder-step-up")).toHaveCount(0);

    stage = "Arabic stale invitation requests step-up and preserves input";
    await page.locator("#invite-email").fill("invite-browser@example.test");
    await page.getByRole("button", { name: "إنشاء دعوة", exact: true }).click();
    const arabicStepUp = page.locator(".founder-step-up");
    await expect(arabicStepUp).toBeVisible();
    await expect(arabicStepUp.getByRole("heading", { name: "تجديد التحقق" })).toBeFocused();
    await expect(page.locator("#invite-email")).toHaveValue("invite-browser@example.test");
    const invitePath = `/api/admin/stores/${createdStore.id}/invitations`;
    const firstInviteKeys = operationKeys.get(invitePath) ?? [];
    expect(firstInviteKeys).toHaveLength(1);
    const inviteOperationKey = firstInviteKeys[0];

    stage = "concurrent Arabic prompts keep each label bound to its own input";
    const disableButton = page.getByRole("listitem")
      .filter({ has: page.getByText("disable-browser@example.test", { exact: true }) })
      .getByRole("button", { name: "تعطيل الحساب", exact: true });
    await disableButton.click();
    const disableDialog = page.getByRole("dialog");
    await expect(disableDialog.getByRole("heading", { name: "تعطيل هذا الحساب؟" })).toBeVisible();
    await expect(disableDialog.getByText("disable-browser@example.test", { exact: true })).toBeVisible();
    await disableDialog.getByRole("button", { name: "تأكيد تعطيل الحساب", exact: true }).click();
    await expect(arabicStepUp).toHaveCount(2);
    expect(await arabicStepUp.evaluateAll((prompts) => {
      const labels = prompts.map((prompt) => prompt.querySelector("label"));
      return labels.every((label, index) => label?.control === prompts[index].querySelector("input")) &&
        labels[0]?.htmlFor !== labels[1]?.htmlFor;
    })).toBe(true);
    const disablePrompt = arabicStepUp.filter({ has: page.locator("h2:focus") });
    await disablePrompt.getByRole("button", { name: "إلغاء التحقق", exact: true }).click();
    await expect(arabicStepUp).toHaveCount(1);
    await expect(disableDialog.getByRole("button", { name: "تأكيد تعطيل الحساب", exact: true })).toBeFocused();
    await disableDialog.getByRole("button", { name: "إلغاء", exact: true }).click();
    await expect(disableDialog).toHaveCount(0);
    await expect(disableButton).toBeFocused();

    stage = "Arabic step-up cancellation preserves the invitation input";
    await arabicStepUp.getByRole("button", { name: "إلغاء التحقق", exact: true }).click();
    await expect(arabicStepUp).toHaveCount(0);
    await expect(page.getByRole("button", { name: "إنشاء دعوة", exact: true })).toBeFocused();
    const invitationStack = page.locator(".admin-stack").filter({ has: page.locator("#invite-email") });
    await expect(invitationStack.getByText("أُلغي التحقق. ما أدخلته محفوظ؛ أعد الإجراء عندما تكون جاهزاً.", { exact: true }))
      .toBeVisible();
    await expect(page.locator("#invite-email")).toHaveValue("invite-browser@example.test");
    expect((operationKeys.get(invitePath) ?? [])).toHaveLength(1);

    stage = "Arabic invalid step-up feedback and explicit invitation retry";
    await page.getByRole("button", { name: "إنشاء دعوة", exact: true }).click();
    await expect(arabicStepUp).toBeVisible();
    const retriedInviteKeys = operationKeys.get(invitePath) ?? [];
    expect(retriedInviteKeys).toHaveLength(2);
    expect(retriedInviteKeys[1]).toBe(inviteOperationKey);
    await arabicStepUp.getByRole("textbox", { name: "رمز تطبيق المصادقة المكوّن من ستة أرقام" }).fill("000000");
    await arabicStepUp.getByRole("button", { name: "تحقق", exact: true }).click();
    await expect(arabicStepUp.getByRole("alert")).toContainText("الرمز غير صالح أو استُخدم بالفعل");
    await arabicStepUp.getByRole("textbox", { name: "رمز تطبيق المصادقة المكوّن من ستة أرقام" }).fill(await authenticatorCode(seed, true));
    await arabicStepUp.getByRole("button", { name: "تحقق", exact: true }).click();
    await expect(arabicStepUp).toHaveCount(0);
    await expect(page.getByText("تم التحقق لمدة خمس دقائق. يمكنك إعادة الإجراء.", { exact: true })).toBeVisible();
    expect((operationKeys.get(invitePath) ?? [])).toHaveLength(2);
    await page.getByRole("button", { name: "إنشاء دعوة", exact: true }).click();
    await expect(page.locator("#invite-link")).toBeVisible();
    const completedInviteKeys = operationKeys.get(invitePath) ?? [];
    expect(completedInviteKeys).toHaveLength(3);
    expect(completedInviteKeys[2]).toBe(inviteOperationKey);
    const issuedInvitations = await db.select().from(invitations).where(eq(invitations.storeId, createdStore.id));
    expect(issuedInvitations).toHaveLength(1);

    stage = "Arabic revoke requests step-up and succeeds on explicit retry";
    await resetThrottle(db, throttleKey("founder-mfa", user.id));
    await ageSession();
    await page.goto(`${origin}${storePath}`);
    await expect(page.locator(".founder-step-up")).toHaveCount(0);
    await page.getByRole("button", { name: "إلغاء", exact: true }).click();
    const revokeDialog = page.getByRole("dialog");
    await expect(revokeDialog.getByRole("heading", { name: "إلغاء هذه الدعوة؟" })).toBeVisible();
    await revokeDialog.getByRole("button", { name: "تأكيد إلغاء الدعوة", exact: true }).click();
    await expect(arabicStepUp).toBeVisible();
    await expect(arabicStepUp.getByRole("heading", { name: "تجديد التحقق" })).toBeFocused();
    await arabicStepUp.getByRole("textbox", { name: "رمز تطبيق المصادقة المكوّن من ستة أرقام" }).fill(await authenticatorCode(seed, true));
    await arabicStepUp.getByRole("button", { name: "تحقق", exact: true }).click();
    await expect(arabicStepUp).toHaveCount(0);
    await expect(revokeDialog.getByRole("button", { name: "تأكيد إلغاء الدعوة", exact: true })).toBeFocused();
    await revokeDialog.getByRole("button", { name: "تأكيد إلغاء الدعوة", exact: true }).click();
    await expect(revokeDialog).toHaveCount(0);
    await expect.poll(async () => {
      const [stored] = await db.select().from(invitations).where(eq(invitations.id, issuedInvitations[0].id));
      return stored?.revokedAt !== null;
    }).toBe(true);

    for (const locale of ["ar", "en"] as const) {
      const arabic = locale === "ar";
      const email = `recipient-${locale}@example.test`;
      stage = `${locale} issue a link and separate code at 320px`;
      await page.goto(`${origin}/${locale}/admin/stores/${createdStore.id}`);
      await expect(page.locator("#invite-ttl")).toHaveValue("48");
      await page.locator("#invite-email").fill(email);
      await page.getByRole("button", { name: arabic ? "إنشاء دعوة" : "Create invitation", exact: true }).click();
      await expect(page.locator("#invite-code")).toBeVisible();
      const oldLink = await page.locator("#invite-link").inputValue();
      const oldCode = await page.locator("#invite-code").inputValue();
      expect(oldCode).toMatch(/^[a-f0-9]{32}$/);
      expect(oldLink).not.toContain(oldCode);
      await assertNoOverflow();

      stage = `${locale} replace the invitation atomically`;
      const [old] = await db.select({ id: invitations.id }).from(invitations).where(eq(invitations.email, email));
      const replacement = `replace:${old.id}`;
      await page.locator("#invite-action").selectOption(replacement);
      const replaceButton = page.getByRole("button", { name: arabic ? "استبدال الدعوة" : "Replace invitation", exact: true });
      if (arabic) {
        await resetThrottle(db, throttleKey("founder-mfa", user.id));
        await ageSession();
        await replaceButton.click();
        await expect(arabicStepUp).toBeVisible();
        await arabicStepUp.getByRole("textbox").fill(await authenticatorCode(seed, true));
        await arabicStepUp.getByRole("button", { name: "تحقق", exact: true }).click();
        await expect(arabicStepUp).toHaveCount(0);
        await expect(page.locator("#invite-action")).toHaveValue(replacement);
      }
      await replaceButton.click();
      await expect(page.locator("#invite-code")).toBeVisible();
      const link = await page.locator("#invite-link").inputValue();
      const code = await page.locator("#invite-code").inputValue();
      expect(link).not.toBe(oldLink);
      expect(code).not.toBe(oldCode);

      const recipient = await browser.newContext({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });
      try {
        const invitePage = await recipient.newPage();
        invitePage.setDefaultTimeout(45_000);
        const inviteError = invitePage.locator("main").getByRole("alert");
        stage = `${locale} old link is invalid`;
        const oldLookup = invitePage.waitForResponse("**/api/invitations/lookup");
        await invitePage.goto(oldLink);
        expect((await oldLookup).status()).toBe(410);
        await expect(inviteError)
          .toHaveText(arabic ? "أُلغيت هذه الدعوة." : "This invitation was revoked.");
        stage = `${locale} the same tab loads the replacement fragment`;
        const replacementLookup = invitePage.waitForResponse("**/api/invitations/lookup");
        await invitePage.goto(link);
        expect((await replacementLookup).status()).toBe(200);
        await expect(invitePage.locator("html")).toHaveAttribute("dir", arabic ? "rtl" : "ltr");
        await expect(invitePage.locator("#recipient-code")).toBeVisible();
        await invitePage.locator("#invite-password").fill(password);
        await invitePage.locator("#invite-confirm").fill(password);
        stage = `${locale} the replacement refuses link-only acceptance`;
        const accept = invitePage.locator("form").getByRole("button", { name: arabic ? "قبول الدعوة" : "Accept invitation", exact: true });
        await accept.click();
        await expect(inviteError).toHaveText(arabic
          ? "أدخل رمز التحقق الصحيح لهذه الدعوة." : "Enter the correct verification code for this invitation.");
        expect((await recipient.cookies()).some(({ name }) => name.endsWith("_session"))).toBe(false);
        expect(await invitePage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        stage = `${locale} independent code creates the recipient membership`;
        await invitePage.locator("#recipient-code").fill(code);
        await accept.click();
        await invitePage.waitForURL(`**/${locale}/app/stores/${createdStore.id}`);
        expect((await recipient.cookies()).some(({ name }) => name.endsWith("_session"))).toBe(true);
        await expect(invitePage.locator('[data-merchant-v2="store-name"]')).toBeVisible();
        await expect(invitePage.locator('[data-merchant-v2="store-switcher-trigger"]')).toHaveCount(0);
      } finally {
        await recipient.close();
      }
    }

    stage = "Arabic account disable requests step-up and succeeds on explicit retry";
    await resetThrottle(db, throttleKey("founder-mfa", user.id));
    await ageSession();
    await page.goto(`${origin}${storePath}`);
    await expect(page.locator(".founder-step-up")).toHaveCount(0);
    await disableButton.click();
    const disableConfirmDialog = page.getByRole("dialog");
    await expect(disableConfirmDialog.getByRole("heading", { name: "تعطيل هذا الحساب؟" })).toBeVisible();
    await disableConfirmDialog.getByRole("button", { name: "تأكيد تعطيل الحساب", exact: true }).click();
    await expect(arabicStepUp).toBeVisible();
    await expect(arabicStepUp.getByRole("heading", { name: "تجديد التحقق" })).toBeFocused();
    await arabicStepUp.getByRole("textbox", { name: "رمز تطبيق المصادقة المكوّن من ستة أرقام" }).fill(await authenticatorCode(seed, true));
    await arabicStepUp.getByRole("button", { name: "تحقق", exact: true }).click();
    await expect(arabicStepUp).toHaveCount(0);
    await expect(disableConfirmDialog.getByRole("button", { name: "تأكيد تعطيل الحساب", exact: true })).toBeFocused();
    await disableConfirmDialog.getByRole("button", { name: "تأكيد تعطيل الحساب", exact: true }).click();
    await expect(disableConfirmDialog).toHaveCount(0);
    await expect.poll(async () => {
      const [stored] = await db.select({ status: users.status }).from(users).where(eq(users.id, disableTarget.id));
      return stored?.status;
    }).toBe("disabled");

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
    await page.waitForURL("**/en/admin/login");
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

    stage = "dedicated founder entry renders founder copy without merchant guidance";
    await context.clearCookies();
    await page.goto(`${origin}/ar/admin/login`);
    expect(await page.locator("html").getAttribute("dir")).toBe("rtl");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("دخول المؤسس");
    await expect(page.getByText("لا يوجد تسجيل عام")).toHaveCount(0);
    await assertNoOverflow();

    stage = "dedicated founder entry issues only the pending challenge and honors the validated return path";
    await resetThrottle(db, throttleKey("founder-mfa", user.id));
    await page.goto(`${origin}/en/admin/merchants?segment=S1`);
    await page.waitForURL(url => url.pathname === "/en/admin/login" && url.searchParams.get("next") === "/en/admin/merchants?segment=S1");
    await signIn(founder, `/en/admin/login?next=${encodeURIComponent("/en/admin/merchants?segment=S1")}`);
    await page.waitForURL("**/en/login/mfa");
    expect((await context.cookies()).some(({ name }) => name.endsWith("_session"))).toBe(false);
    await assertNoAdminAccess();
    await page.locator("#founder-mfa-code").fill(await authenticatorCode(replacement, true));
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await page.waitForURL(url => url.pathname === "/en/admin/merchants" && url.searchParams.get("segment") === "S1");
    await expect(page.getByRole("heading", { level: 1, name: "Merchants" })).toBeVisible();

    stage = "dedicated founder entry denies a merchant generically without a session or challenge";
    await context.clearCookies();
    await page.goto(`${origin}/en/admin/login`);
    const founderSubmit = page.locator("form").getByRole("button", { name: "Sign in" });
    await expect(founderSubmit).toBeEnabled();
    await page.locator("#login-email").fill(merchant);
    await page.locator("#login-password").fill(password);
    await founderSubmit.click();
    await expect(page.locator("form .form-error")).toHaveText("The email or password is incorrect.");
    expect((await context.cookies()).some(({ name }) => name.endsWith("_session"))).toBe(false);
    expect((await context.cookies()).some(({ name }) => name.endsWith("mfa_pending"))).toBe(false);
    await assertNoAdminAccess();

    stage = "an authenticated merchant cannot gain founder access through the founder entry";
    await signIn(merchant);
    await page.waitForURL("**/en/app");
    await page.goto(`${origin}/en/admin/login?next=${encodeURIComponent("/en/admin")}`);
    await page.waitForURL("**/en/app");
    await expect(page.getByRole("heading", { name: "Your stores" })).toBeVisible();

    stage = "unsafe dedicated-entry destinations fall back to founder home after MFA";
    await context.clearCookies();
    await resetThrottle(db, throttleKey("founder-mfa", user.id));
    await signIn(founder, `/en/admin/login?next=${encodeURIComponent("https://evil.example/en/admin")}`);
    await page.waitForURL("**/en/login/mfa");
    await page.locator("#founder-mfa-code").fill(await authenticatorCode(replacement, true));
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await page.waitForURL("**/en/admin");
    await expect(page.getByRole("heading", { name: "Today" })).toBeVisible();

    expect(runtimeErrors).toHaveLength(0);
    console.log("Founder browser flow passed: narrow EN/AR enrollment and verified invitations, step-up, explicit retry, recovery, dedicated founder entry and merchant regression.");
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
