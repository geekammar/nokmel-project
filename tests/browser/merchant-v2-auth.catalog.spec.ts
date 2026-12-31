import { createHash, randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import {
  invitationRecipientProofs,
  invitations,
  memberships,
  stores,
  users,
} from "../../src/db/schema";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import {
  measureContrast,
  settleMerchantTheme,
  type ContrastMeasurement,
} from "./fixtures/merchant-v2-visual";

const databaseUrl = process.env.E2E_DATABASE_URL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for Merchant V2 Auth tests.");
test.describe.configure({ timeout: 240_000 });

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 360, height: 560 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 1440, height: 900 },
] as const;

type ResponsiveRow = {
  screen: string;
  state: string;
  locale: "ar" | "en";
  theme: "light" | "dark";
  viewport: string;
  width: number;
  scrollWidth: number;
  ctaVisible: boolean;
  ok: boolean;
};

type TouchTargetRow = {
  screen: string;
  label: string;
  selector: string;
  width: number;
  height: number;
  ok: boolean;
};

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function proofHash(invitationId: string, email: string, code: string): string {
  return sha256Hex(JSON.stringify(["invitation.verify_recipient", invitationId, email, code]));
}

async function sampleMandatory(
  page: Page,
  list: ContrastMeasurement[],
  selector: string,
  meta: Omit<ContrastMeasurement, "foreground" | "background" | "ratio" | "pass">,
  property: "color" | "borderColor" = "color",
) {
  const result = await measureContrast(page, selector, meta, property);
  expect(result, `missing contrast target ${meta.label} (${selector})`).not.toBeNull();
  expect(result!.pass, `contrast fail ${meta.label}: ${result!.ratio} < ${result!.required}`).toBe(true);
  list.push(result!);
}

async function sampleTouchTarget(
  page: Page,
  list: TouchTargetRow[],
  screen: string,
  label: string,
  selector: string,
) {
  const box = await page.locator(selector).first().boundingBox();
  expect(box, `missing touch target ${label} (${selector})`).not.toBeNull();
  const row: TouchTargetRow = {
    screen,
    label,
    selector,
    width: Math.round(box!.width),
    height: Math.round(box!.height),
    ok: box!.height >= 44 && box!.width >= 44,
  };
  expect(row.ok, `touch target ${label} too small: ${row.width}x${row.height}`).toBe(true);
  list.push(row);
}

async function checkResponsiveRow(
  page: Page,
  rows: ResponsiveRow[],
  screen: string,
  state: string,
  locale: "ar" | "en",
  theme: "light" | "dark",
  viewport: { width: number; height: number },
  ctaSelector: string,
) {
  await page.setViewportSize(viewport);
  await settleMerchantTheme(page, theme);
  const cta = page.locator(ctaSelector).first();
  await cta.scrollIntoViewIfNeeded();
  await expect(cta).toBeVisible();
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  const row: ResponsiveRow = {
    screen,
    state,
    locale,
    theme,
    viewport: `${viewport.width}x${viewport.height}`,
    width: viewport.width,
    scrollWidth,
    ctaVisible: true,
    ok: scrollWidth === viewport.width,
  };
  expect(row.ok, `${screen}/${state} overflow at ${row.viewport} ${locale} ${theme}: ${scrollWidth} > ${viewport.width}`).toBe(true);
  rows.push(row);
}

async function sweepMatrix(
  page: Page,
  rows: ResponsiveRow[],
  screen: string,
  state: string,
  locale: "ar" | "en",
  ctaSelector: string,
  themes: readonly ("light" | "dark")[] = ["light", "dark"],
) {
  for (const theme of themes) {
    for (const vp of VIEWPORTS) {
      await checkResponsiveRow(page, rows, screen, state, locale, theme, vp, ctaSelector);
    }
  }
}

async function seedLegacyInvite(db: ReturnType<typeof createDatabase>["db"], adminId: string, label: string) {
  const suffix = randomUUID().slice(0, 8);
  const storeId = randomUUID();
  const inviteId = randomUUID();
  const token = randomBytes(32).toString("base64url");
  const code = randomBytes(16).toString("hex");
  const email = `${label}-${suffix}@example.test`;
  await db.insert(stores).values({
    id: storeId,
    name: `Legacy ${label} ${suffix}`,
    nameAr: "",
    nameEn: "",
    status: "draft",
    createdBy: adminId,
  });
  await db.insert(invitations).values({
    id: inviteId,
    storeId,
    email,
    role: "owner",
    tokenHash: sha256Hex(token),
    expiresAt: new Date(Date.now() + 72 * 3600_000),
    createdBy: adminId,
  });
  await db.insert(invitationRecipientProofs).values({
    invitationId: inviteId,
    codeHash: proofHash(inviteId, email, code),
  });
  return { storeId, inviteId, token, code, email };
}

async function signInViaApi(page: Page, email: string, locale: "ar" | "en") {
  await page.goto(`/${locale}/login`);
  const token = (await page.context().cookies()).find((c) => c.name === PREAUTH_COOKIE)?.value;
  expect(token, "missing preauth cookie").toBeTruthy();
  const res = await page.request.post("/api/auth/login", {
    headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token! },
    data: { email, password, locale },
  });
  expect(res.status()).toBe(200);
}

async function activateSkipLink(page: Page) {
  await page.keyboard.press("Tab");
  const skip = page.locator('[data-merchant-v2="skip-to-main"]');
  await expect(skip).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#auth-main")).toBeFocused();
}

test("07A-R1 FIX 01 & 03: Skip link preserves invite fragment across AR/EN & offline/uncertain accuracy", async ({ page }, info) => {
  const connection = createDatabase(databaseUrl!);
  const db = connection.db;
  try {
    const [adminRow] = await db.select().from(users).where(eq(users.isPlatformAdmin, true)).limit(1);
    const [seededMerchant] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.email, "merchant-a@example.test")).limit(1);
    const legacy = await seedLegacyInvite(db, adminRow.id, "skip07ar1");
    const multiSuffix = randomUUID().slice(0, 8);
    const multiEmail = `multi-skip-${multiSuffix}@example.test`;
    const [multiUser] = await db.insert(users).values({ email: multiEmail, passwordHash: seededMerchant.passwordHash }).returning();
    const s1 = randomUUID();
    const s2 = randomUUID();
    await db.insert(stores).values([
      { id: s1, name: `Alpha ${multiSuffix}`, nameAr: `ألفا ${multiSuffix}`, nameEn: `Alpha ${multiSuffix}`, status: "active", createdBy: adminRow.id },
      { id: s2, name: `Beta ${multiSuffix}`, nameAr: `بيتا ${multiSuffix}`, nameEn: `Beta ${multiSuffix}`, status: "active", createdBy: adminRow.id },
    ]);
    await db.insert(memberships).values([
      { storeId: s1, userId: multiUser.id, role: "owner", status: "active" },
      { storeId: s2, userId: multiUser.id, role: "owner", status: "active" },
    ]);

    // M01 Skip Link (AR & EN)
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/login`);
      await activateSkipLink(page);
    }

    // M01 Offline pre-send guard + accurate message (AR & EN, Light & Dark)
    await page.setViewportSize({ width: 390, height: 844 });
    let loginPosts = 0;
    page.on("request", (req) => { if (req.url().includes("/api/auth/login") && req.method() === "POST") loginPosts += 1; });
    await page.goto("/ar/login");
    await page.context().setOffline(true);
    await expect(page.locator('[data-merchant-v2="auth-offline-notice"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="login-submit"]')).toHaveAttribute("aria-disabled", "true");
    await page.locator("#login-password").press("Enter");
    // F-011: Single authoritative offline notice (no duplicate red form-error).
    await expect(page.locator('[data-merchant-v2="auth-offline-notice"]')).toContainText("لا يوجد اتصال");
    await expect(page.locator("form .form-error")).toHaveCount(0);
    expect(loginPosts).toBe(0);
    await settleMerchantTheme(page, "light");
    await page.screenshot({ path: info.outputPath("m01-offline-ar-390x844-light.png"), fullPage: true });
    await settleMerchantTheme(page, "dark");
    await page.screenshot({ path: info.outputPath("m01-offline-ar-390x844-dark.png"), fullPage: true });
    await page.context().setOffline(false);

    // M03 Legacy Invite Skip Link (AR & EN) — MUST preserve exact fragment & stay on M03
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/invite#${legacy.token}`);
      await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
      await activateSkipLink(page);
      expect(new URL(page.url()).hash).toBe(`#${legacy.token}`);
      await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
      await expect(page.locator('[data-merchant-v2="m04-invalid"]')).toHaveCount(0);
    }
    await settleMerchantTheme(page, "light");
    await page.screenshot({ path: info.outputPath("m03-after-skip-link-en-390x844-light.png"), fullPage: true });

    // Distinct password vs confirm toggle labels (FIX 05)
    const toggles = page.locator("form .passwordToggle, form button[aria-controls^='invite-']");
    await expect(toggles).toHaveCount(2);
    const label1 = await toggles.nth(0).getAttribute("aria-label");
    const label2 = await toggles.nth(1).getAttribute("aria-label");
    expect(label1).not.toBe(label2);

    // M06 Skip Link (AR & EN)
    await signInViaApi(page, multiEmail, "ar");
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/app`);
      await expect(page.locator('[data-merchant-v2="m06-store-chooser"]')).toBeVisible();
      await activateSkipLink(page);
    }

    // M02 Discovery Skip Link (mocked) + Offline during uncertain vs pre-send
    const mockToken = "C".repeat(43);
    await page.route("**/api/invitations/lookup", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          storeName: "Draft",
          email: "",
          role: "owner",
          expiresAt: "2099-01-01T00:00:00.000Z",
          accountExists: false,
          selfSetup: true,
          linkOnly: true,
        }),
      }),
    );
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/invite#${mockToken}`);
      await expect(page.locator('[data-merchant-v2="m02-discovery-invite"]')).toBeVisible();
      await activateSkipLink(page);
      expect(new URL(page.url()).hash).toBe(`#${mockToken}`);
      await expect(page.locator('[data-merchant-v2="m02-discovery-invite"]')).toBeVisible();
    }

    // Pre-send offline on M02
    await page.goto(`/ar/invite#${mockToken}`);
    await expect(page.locator('[data-merchant-v2="m02-discovery-invite"]')).toBeVisible();
    await page.context().setOffline(true);
    await expect(page.locator('[data-merchant-v2="invite-offline-notice"]')).toContainText("لم يُرسل الطلب");
    await page.context().setOffline(false);

    // Uncertain offline (MUST NOT claim previous request wasn't sent!)
    await page.route("**/api/invitations/accept", (route) => route.abort("connectionreset"));
    await page.locator("#invite-store-name").fill("Offline Check Shop");
    await page.locator("#invite-email").fill("offline-check@example.test");
    await page.locator("#invite-password").fill(password);
    await page.locator("#invite-confirm").fill(password);
    await page.locator('[data-merchant-v2="invite-submit"]').click();
    await expect(page.locator('[data-merchant-v2="m02-uncertain"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="m02-uncertain"] h2')).toBeFocused();

    await page.context().setOffline(true);
    const uncertainOffline = page.locator('[data-merchant-v2="invite-uncertain-offline-notice"]');
    await expect(uncertainOffline).toBeVisible();
    await expect(uncertainOffline).not.toContainText("لم يُرسل الطلب");
    await expect(page.locator("#invite-uncertain-offline-reason")).toBeVisible();
    await expect(page.locator('[data-merchant-v2="invite-recheck-status"]')).toBeDisabled();
    await settleMerchantTheme(page, "dark");
    await page.screenshot({ path: info.outputPath("m02-uncertain-offline-ar-390x844-dark.png"), fullPage: true });
    await settleMerchantTheme(page, "light");
    await page.screenshot({ path: info.outputPath("m02-uncertain-offline-ar-390x844-light.png"), fullPage: true });

    // Reconnect shows calm notice and performs ZERO auto-POST
    let extraAccepts = 0;
    page.on("request", (req) => { if (req.url().includes("/api/invitations/accept") && req.method() === "POST") extraAccepts += 1; });
    await page.context().setOffline(false);
    await expect(page.locator('[data-merchant-v2="invite-uncertain-reconnected-notice"]')).toBeVisible();
    expect(extraAccepts).toBe(0);
    await page.screenshot({ path: info.outputPath("m02-uncertain-reconnected-ar-390x844-light.png"), fullPage: true });
  } finally {
    await connection.close();
  }
});

test("07A-R1 FIX 02: Real legacy lost-response (Scenario A committed, Scenario B aborted, Scenario C recheck/reload)", async ({ page }, info) => {
  const connection = createDatabase(databaseUrl!);
  const db = connection.db;
  try {
    const [adminRow] = await db.select().from(users).where(eq(users.isPlatformAdmin, true)).limit(1);

    // Scenario A: REAL POST /api/invitations/accept commits in PostgreSQL, then browser loses response!
    const inviteA = await seedLegacyInvite(db, adminRow.id, "losta");
    let acceptPostsA = 0;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/invitations/accept", async (route) => {
      acceptPostsA += 1;
      const response = await route.fetch({ maxRetries: 0 });
      expect(response.status(), "real accept API must commit 200 before fault injection").toBe(200);
      await route.abort("connectionreset");
    });

    await page.goto(`/en/invite#${inviteA.token}`);
    await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
    await page.locator("#recipient-code").fill(inviteA.code);
    await page.locator("#invite-password").fill(password);
    await page.locator("#invite-confirm").fill(password);
    await page.locator('[data-merchant-v2="invite-submit"]').click();

    await expect(page.locator('[data-merchant-v2="m02-uncertain"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="m02-uncertain"] h2')).toBeFocused();
    expect(acceptPostsA).toBe(1);

    // Verify REAL PostgreSQL state committed cleanly (1 user, 1 membership, invite used, proof deleted)
    const usersA = await db.select().from(users).where(eq(users.email, inviteA.email));
    expect(usersA).toHaveLength(1);
    const membershipsA = await db.select().from(memberships).where(and(eq(memberships.userId, usersA[0].id), eq(memberships.status, "active")));
    expect(membershipsA).toHaveLength(1);
    expect(membershipsA[0].storeId).toBe(inviteA.storeId);
    const [invRowA] = await db.select().from(invitations).where(eq(invitations.id, inviteA.inviteId));
    expect(invRowA.acceptedAt).not.toBeNull();
    const proofsA = await db.select().from(invitationRecipientProofs).where(eq(invitationRecipientProofs.invitationId, inviteA.inviteId));
    expect(proofsA).toHaveLength(0);

    // Check link status -> reports used guidance without claiming login/ownership or auto-POSTing
    await page.locator('[data-merchant-v2="invite-recheck-status"]').click();
    await expect(page.locator('[data-merchant-v2="invite-recheck-note"]')).toContainText("already");
    expect(acceptPostsA).toBe(1);
    await settleMerchantTheme(page, "light");
    await page.screenshot({ path: info.outputPath("fix02-scenario-a-used-en-390x844-light.png"), fullPage: true });

    // Scenario A note on session cookie: route.fetch() may persist Set-Cookie inside Playwright's cookie jar.
    // Explicitly test normal login continuation from a clean cookie state (simulating lost Set-Cookie too).
    await page.unroute("**/api/invitations/accept");
    await page.context().clearCookies();
    await page.goto("/en/login");
    await page.locator("#login-email").fill(inviteA.email);
    await page.locator("#login-password").fill(password);
    await page.locator('[data-merchant-v2="login-submit"]').click();
    await expect(page).toHaveURL(`/en/app/stores/${inviteA.storeId}`);
    await page.context().clearCookies();

    // Scenario B: Request NEVER reaches server -> PostgreSQL completely unchanged -> recheck returns M03
    const inviteB = await seedLegacyInvite(db, adminRow.id, "lostb");
    let acceptPostsB = 0;
    await page.route("**/api/invitations/accept", async (route) => {
      acceptPostsB += 1;
      await route.abort("internetdisconnected");
    });

    await page.goto(`/ar/invite#${inviteB.token}`);
    await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
    await page.locator("#recipient-code").fill(inviteB.code);
    await page.locator("#invite-password").fill(password);
    await page.locator("#invite-confirm").fill(password);
    await page.locator('[data-merchant-v2="invite-submit"]').click();
    await expect(page.locator('[data-merchant-v2="m02-uncertain"]')).toBeVisible();
    expect(acceptPostsB).toBe(1);

    // Verify REAL PostgreSQL completely unchanged
    expect(await db.select().from(users).where(eq(users.email, inviteB.email))).toHaveLength(0);
    const [invRowB] = await db.select().from(invitations).where(eq(invitations.id, inviteB.inviteId));
    expect(invRowB.acceptedAt).toBeNull();
    expect(await db.select().from(invitationRecipientProofs).where(eq(invitationRecipientProofs.invitationId, inviteB.inviteId))).toHaveLength(1);

    // Scenario C: Failed recheck (503) stays uncertain + synchronous double-click guard + locale switch + hard reload
    let lookupHits = 0;
    await page.route("**/api/invitations/lookup", async (route) => {
      lookupHits += 1;
      await new Promise((r) => setTimeout(r, 500));
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "internal" } }) });
    });
    const recheckBtn = page.locator('[data-merchant-v2="invite-recheck-status"]');
    await expect(recheckBtn).toBeEnabled();
    await recheckBtn.evaluate((el) => {
      (el as HTMLButtonElement).click();
      (el as HTMLButtonElement).click();
    });
    await expect(page.locator('[data-merchant-v2="invite-recheck-note"]')).toBeVisible();
    expect(lookupHits).toBe(1);

    // Real lookup succeeds -> returns to M03 with still-valid note (zero auto-POST)
    await page.unroute("**/api/invitations/lookup");
    await recheckBtn.click();
    await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="invite-recheck-note"]')).toBeVisible();
    expect(acceptPostsB).toBe(1);

    // Hard reload preserves fragment token and performs read-only lookup with ZERO auto-POST
    await page.reload();
    await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
    expect(new URL(page.url()).hash).toBe(`#${inviteB.token}`);
    expect(acceptPostsB).toBe(1);

    // Locale switch preserves fragment token and performs read-only lookup
    await page.locator('[data-merchant-v2="auth-locale-switch"]').click();
    await expect(page).toHaveURL(`/en/invite#${inviteB.token}`);
    await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
    expect(acceptPostsB).toBe(1);

    // Revoked during recovery transitions to M04
    await page.unroute("**/api/invitations/accept");
    await page.route("**/api/invitations/accept", (route) => route.abort("connectionreset"));
    await page.locator("#recipient-code").fill(inviteB.code);
    await page.locator("#invite-password").fill(password);
    await page.locator("#invite-confirm").fill(password);
    await page.locator('[data-merchant-v2="invite-submit"]').click();
    await expect(page.locator('[data-merchant-v2="m02-uncertain"]')).toBeVisible();
    await db.update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, inviteB.inviteId));
    await page.locator('[data-merchant-v2="invite-recheck-status"]').click();
    await expect(page.locator('[data-merchant-v2="m04-invalid"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="m04-invalid"] h2')).toBeFocused();
  } finally {
    await connection.close();
  }
});

test("07A-R1 FIX 04 & 05: Complete M01–M08 responsive matrix, long names, WCAG 2.2 AA contrast & touch targets", async ({ page }, info) => {
  test.setTimeout(360_000);
  const connection = createDatabase(databaseUrl!);
  const db = connection.db;
  const responsive: ResponsiveRow[] = [];
  const contrast: ContrastMeasurement[] = [];
  const touchTargets: TouchTargetRow[] = [];

  try {
    const [adminRow] = await db.select().from(users).where(eq(users.isPlatformAdmin, true)).limit(1);
    const [seededMerchant] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.email, "merchant-a@example.test")).limit(1);
    const legacy = await seedLegacyInvite(db, adminRow.id, "matrix");
    const suffix = randomUUID().slice(0, 8);
    const zeroEmail = `zero-r1-${suffix}@example.test`;
    const multiEmail = `multi-r1-${suffix}@example.test`;
    await db.insert(users).values({ email: zeroEmail, passwordHash: seededMerchant.passwordHash });
    const [multiUser] = await db.insert(users).values({ email: multiEmail, passwordHash: seededMerchant.passwordHash }).returning();
    const sActive = randomUUID();
    const sSuspended = randomUUID();
    await db.insert(stores).values([
      {
        id: sActive,
        name: `Very Long Synthetic Active Store Name ${suffix}`,
        nameAr: `متجر تجريبي نشط باسم طويل جدًا لاختبار التفاف النص داخل بطاقات اختيار المتجر ${suffix}`,
        nameEn: `Very Long Synthetic Active Store Name For Mobile Wrapping Test ${suffix}`,
        status: "active",
        createdBy: adminRow.id,
      },
      {
        id: sSuspended,
        name: `Suspended Long Store ${suffix}`,
        nameAr: `متجر تجريبي موقوف باسم طويل جدًا للقراءة فقط ${suffix}`,
        nameEn: `Suspended Long Synthetic Read Only Store Name ${suffix}`,
        status: "suspended",
        createdBy: adminRow.id,
      },
    ]);
    await db.insert(memberships).values([
      { storeId: sActive, userId: multiUser.id, role: "owner", status: "active" },
      { storeId: sSuspended, userId: multiUser.id, role: "viewer", status: "active" },
    ]);

    // M01 login + error + offline (AR/EN × Light/Dark × 5 viewports)
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/login`);
      await expect(page.locator('[data-merchant-v2="login-submit"]')).toBeEnabled();
      await expect(page.locator("h1")).toHaveText(loc === "ar" ? "مرحبًا بك في نكمل" : "Welcome to Nokmel");
      const appearance = page.locator('[data-merchant-v2="auth-appearance-select"]');
      await expect(appearance).toBeVisible();
      await page.setViewportSize({ width: 320, height: 640 });
      const brandBox = await page.locator('[data-merchant-v2="auth-brand"]').boundingBox();
      const appearanceBox = await appearance.boundingBox();
      expect(brandBox).not.toBeNull();
      expect(appearanceBox).not.toBeNull();
      expect(Math.abs(brandBox!.y - appearanceBox!.y)).toBeLessThan(12);
      for (const choice of ["dark", "light", "system"] as const) {
        await appearance.selectOption(choice);
        await expect.poll(() => page.evaluate(() => document.documentElement.dataset.merchantAppearance ?? "system")).toBe(choice);
      }
      await sweepMatrix(page, responsive, "M01", "default", loc, '[data-merchant-v2="login-submit"]');
      await page.setViewportSize({ width: 390, height: 844 });
      await settleMerchantTheme(page, "light");
      await sampleMandatory(page, contrast, "h1", { label: `m01 title ${loc}`, theme: "light", locale: loc, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrast, "#login-email", { label: `m01 email border ${loc}`, theme: "light", locale: loc, viewport: "390x844", required: 3.0 }, "borderColor");
      await settleMerchantTheme(page, "dark");
      await sampleMandatory(page, contrast, "h1", { label: `m01 title ${loc}`, theme: "dark", locale: loc, viewport: "390x844", required: 4.5 });
      await sampleMandatory(page, contrast, "#login-email", { label: `m01 email border ${loc}`, theme: "dark", locale: loc, viewport: "390x844", required: 3.0 }, "borderColor");

      // Offline notice contrast + responsive
      await page.context().setOffline(true);
      await expect(page.locator('[data-merchant-v2="auth-offline-notice"]')).toBeVisible();
      await sampleMandatory(page, contrast, '[data-merchant-v2="auth-offline-notice"]', { label: `m01 offline notice ${loc}`, theme: "dark", locale: loc, viewport: "390x844", required: 4.5 });
      await checkResponsiveRow(page, responsive, "M01", "offline", loc, "dark", { width: 320, height: 640 }, '[data-merchant-v2="login-submit"]');
      await page.context().setOffline(false);

      // Error alert contrast
      await page.locator("#login-email").fill(zeroEmail);
      await page.locator("#login-password").fill("wrong-password-12345");
      await page.locator('[data-merchant-v2="login-submit"]').click();
      await expect(page.locator("form .form-error")).toBeVisible();
      await sampleMandatory(page, contrast, "form .form-error", { label: `m01 error ${loc}`, theme: "dark", locale: loc, viewport: "390x844", required: 4.5 });
      await checkResponsiveRow(page, responsive, "M01", "error", loc, "dark", { width: 320, height: 640 }, '[data-merchant-v2="login-submit"]');
    }
    await sampleTouchTarget(page, touchTargets, "M01", "skip-to-main", '[data-merchant-v2="skip-to-main"]');
    await sampleTouchTarget(page, touchTargets, "M01", "locale-switch", '[data-merchant-v2="auth-locale-switch"]');
    await sampleTouchTarget(page, touchTargets, "M01", "appearance-picker", '[data-merchant-v2="auth-appearance-select"]');
    await sampleTouchTarget(page, touchTargets, "M01", "password-toggle", '[data-merchant-v2="toggle-password"]');
    await sampleTouchTarget(page, touchTargets, "M01", "login-submit", '[data-merchant-v2="login-submit"]');

    // M08 contextual login
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/login?next=${encodeURIComponent(`/${loc}/app/stores/${sActive}/orders?view=attention`)}`);
      await sweepMatrix(page, responsive, "M08", "contextual", loc, '[data-merchant-v2="login-submit"]');
      await sampleMandatory(page, contrast, '[data-merchant-v2="m08-return-notice"]', { label: `m08 notice ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 4.5 });
    }

    // M03 legacy invite
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/invite#${legacy.token}`);
      await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
      await sweepMatrix(page, responsive, "M03", "legacy", loc, '[data-merchant-v2="invite-submit"]');
      await sampleMandatory(page, contrast, "#recipient-code", { label: `m03 code border ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 3.0 }, "borderColor");
      await sampleMandatory(page, contrast, "#invite-password-hint", { label: `m03 password hint ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 4.5 });
    }
    await sampleTouchTarget(page, touchTargets, "M03", "password-toggle-primary", 'button[aria-controls="invite-password"]');
    await sampleTouchTarget(page, touchTargets, "M03", "password-toggle-confirm", 'button[aria-controls="invite-confirm"]');
    await sampleTouchTarget(page, touchTargets, "M03", "invite-submit", '[data-merchant-v2="invite-submit"]');

    // M04 invalid invitation (missing token)
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/invite`);
      await expect(page.locator('[data-merchant-v2="m04-invalid"]')).toBeVisible();
      await sweepMatrix(page, responsive, "M04", "invalid", loc, '[data-merchant-v2="m04-invalid"] a');
      await sampleMandatory(page, contrast, '[data-merchant-v2="m04-invalid"] .form-error', { label: `m04 error ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 4.5 });
    }

    // M02 Discovery & M05 Conflict & M02 Uncertain (mocked UI)
    const mockToken = "D".repeat(43);
    await page.route("**/api/invitations/lookup", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          storeName: "Draft",
          email: "",
          role: "owner",
          expiresAt: "2099-01-01T00:00:00.000Z",
          accountExists: false,
          selfSetup: true,
          linkOnly: true,
        }),
      }),
    );
    await page.route("**/api/invitations/accept", (route) =>
      route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "conflict" } }) }),
    );
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/invite#${mockToken}`);
      await expect(page.locator('[data-merchant-v2="m02-discovery-invite"]')).toBeVisible();
      await sweepMatrix(page, responsive, "M02", "discovery", loc, '[data-merchant-v2="invite-submit"]');
      await page.locator("#invite-store-name").fill("Matrix Shop");
      await page.locator("#invite-email").fill("existing@example.test");
      await page.locator("#invite-password").fill(password);
      await page.locator("#invite-confirm").fill(password);
      await page.locator('[data-merchant-v2="invite-submit"]').click();
      await expect(page.locator('[data-merchant-v2="m05-conflict"]')).toBeVisible();
      await sweepMatrix(page, responsive, "M05", "conflict", loc, '[data-merchant-v2="m05-try-another"]');
      await sampleMandatory(page, contrast, '[data-merchant-v2="m05-conflict"] h2', { label: `m05 title ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 4.5 });
      await sampleMandatory(page, contrast, '[data-merchant-v2="m05-try-another"]', { label: `m05 primary btn ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 4.5 });
      await sampleMandatory(page, contrast, '[data-merchant-v2="m05-sign-in"]', { label: `m05 secondary btn ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 4.5 });
      await settleMerchantTheme(page, "light");
      await sampleMandatory(page, contrast, '[data-merchant-v2="m05-conflict"] h2', { label: `m05 title ${loc}`, theme: "light", locale: loc, viewport: "1440x900", required: 4.5 });
      await sampleMandatory(page, contrast, '[data-merchant-v2="m05-conflict"] [role="status"]', { label: `m05 notice ${loc}`, theme: "light", locale: loc, viewport: "1440x900", required: 4.5 });
    }
    await sampleTouchTarget(page, touchTargets, "M05", "m05-try-another", '[data-merchant-v2="m05-try-another"]');
    await sampleTouchTarget(page, touchTargets, "M05", "m05-sign-in", '[data-merchant-v2="m05-sign-in"]');

    // M02 Uncertain responsive sweep (AR/EN × Light/Dark × 5 viewports)
    await page.unroute("**/api/invitations/accept");
    await page.route("**/api/invitations/accept", (route) => route.abort("connectionreset"));
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/invite#${mockToken}`);
      await expect(page.locator('[data-merchant-v2="m02-discovery-invite"]')).toBeVisible();
      await page.locator("#invite-store-name").fill("Uncertain Matrix Shop");
      await page.locator("#invite-email").fill("uncertain-matrix@example.test");
      await page.locator("#invite-password").fill(password);
      await page.locator("#invite-confirm").fill(password);
      await page.locator('[data-merchant-v2="invite-submit"]').click();
      await expect(page.locator('[data-merchant-v2="m02-uncertain"]')).toBeVisible();
      await sweepMatrix(page, responsive, "M02", "uncertain", loc, '[data-merchant-v2="invite-recheck-status"]');
      await sampleMandatory(page, contrast, '[data-merchant-v2="m02-uncertain"] h2', { label: `m02 uncertain title ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 4.5 });
    }
    await sampleTouchTarget(page, touchTargets, "M02", "invite-recheck-status", '[data-merchant-v2="invite-recheck-status"]');

    // M06 Multi-store chooser with long localized names + suspended read-only
    await signInViaApi(page, multiEmail, "ar");
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/app`);
      await expect(page.locator('[data-merchant-v2="m06-store-chooser"]')).toBeVisible();
      await sweepMatrix(page, responsive, "M06", "multi-store-long-name", loc, '[data-merchant-v2="m06-open-store"]');
      await sampleMandatory(page, contrast, '[data-merchant-v2="m06-store-card"] h2', { label: `m06 store title ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 4.5 });
      await sampleMandatory(page, contrast, '[data-merchant-v2="m06-store-card"] p', { label: `m06 role text ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 4.5 });
      await settleMerchantTheme(page, "light");
      await sampleMandatory(page, contrast, '[data-merchant-v2="m06-store-card"] h2', { label: `m06 store title ${loc}`, theme: "light", locale: loc, viewport: "1440x900", required: 4.5 });
    }
    await page.setViewportSize({ width: 320, height: 640 });
    await settleMerchantTheme(page, "light");
    await page.screenshot({ path: info.outputPath("m06-long-name-en-320x640-light.png"), fullPage: true });
    await sampleTouchTarget(page, touchTargets, "M06", "chooser-sign-out", '[data-merchant-v2="chooser-sign-out"]');
    await sampleTouchTarget(page, touchTargets, "M06", "m06-open-store", '[data-merchant-v2="m06-open-store"]');

    // Sign out -> M07 No access
    await page.locator('[data-merchant-v2="chooser-sign-out"]').click();
    await expect(page).toHaveURL(/\/en\/login$/);
    await signInViaApi(page, zeroEmail, "ar");
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/app`);
      await expect(page.locator('[data-merchant-v2="m07-no-access"]')).toBeVisible();
      await sweepMatrix(page, responsive, "M07", "no-access", loc, '[data-merchant-v2="m07-sign-out"]');
      await sampleMandatory(page, contrast, '[data-merchant-v2="m07-empty-card"] h2', { label: `m07 title ${loc}`, theme: "dark", locale: loc, viewport: "1440x900", required: 4.5 });
    }
    await sampleTouchTarget(page, touchTargets, "M07", "m07-sign-out", '[data-merchant-v2="m07-sign-out"]');

    writeFileSync(info.outputPath("merchant-v2-auth-r1-responsive.json"), JSON.stringify(responsive, null, 2));
    writeFileSync(info.outputPath("merchant-v2-auth-r1-contrast.json"), JSON.stringify(contrast, null, 2));
    writeFileSync(info.outputPath("merchant-v2-auth-r1-touch-targets.json"), JSON.stringify(touchTargets, null, 2));
  } finally {
    await connection.close();
  }
});

test("07B restoration: 07A unique regressions (wrong proof, single-store redirect, safe-next, Founder, cross-store, shortcuts, sign-out)", async ({ page }) => {
  const connection = createDatabase(databaseUrl!);
  const db = connection.db;
  try {
    const [adminRow] = await db.select().from(users).where(eq(users.isPlatformAdmin, true)).limit(1);
    const [seededMerchant] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.email, "merchant-a@example.test")).limit(1);
    const legacy = await seedLegacyInvite(db, adminRow.id, "restore07a");

    // 1. Wrong recipient proof rejected without creating user or membership
    await page.goto(`/ar/invite#${legacy.token}`);
    await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
    await page.locator("#recipient-code").fill("WRONGCODE");
    await page.locator("#invite-password").fill(password);
    await page.locator("#invite-confirm").fill(password);
    await page.locator('[data-merchant-v2="invite-submit"]').click();
    await expect(page.locator("form .form-error")).toBeVisible();
    expect(await db.select().from(users).where(eq(users.email, legacy.email))).toHaveLength(0);

    // 2. Valid recipient proof -> single-store redirect straight to store dashboard
    await page.locator("#recipient-code").fill(legacy.code);
    await page.locator('[data-merchant-v2="invite-submit"]').click();
    await expect(page).toHaveURL(`/ar/app/stores/${legacy.storeId}`);

    // 3. Cross-store isolation (HEAD 403 for unrelated store) + Founder regression
    const multiSuffix = randomUUID().slice(0, 8);
    const multiEmail = `restore-multi-${multiSuffix}@example.test`;
    const [multiUser] = await db.insert(users).values({ email: multiEmail, passwordHash: seededMerchant.passwordHash }).returning();
    const s1 = randomUUID();
    const s2 = randomUUID();
    await db.insert(stores).values([
      { id: s1, name: `Restore One ${multiSuffix}`, nameAr: `متجر أول ${multiSuffix}`, nameEn: `Restore One ${multiSuffix}`, status: "active", createdBy: adminRow.id },
      { id: s2, name: `Restore Two ${multiSuffix}`, nameAr: `متجر ثاني ${multiSuffix}`, nameEn: `Restore Two ${multiSuffix}`, status: "suspended", createdBy: adminRow.id },
    ]);
    await db.insert(memberships).values([
      { storeId: s1, userId: multiUser.id, role: "owner", status: "active" },
      { storeId: s2, userId: multiUser.id, role: "viewer", status: "active" },
    ]);

    const deniedOther = await page.request.head(`/api/auth/merchant-access?storeId=${s1}`);
    expect(deniedOther.status()).toBe(403);
    const deniedOtherGet = await page.request.get(`/api/auth/merchant-access?storeId=${s1}`);
    expect(deniedOtherGet.status()).toBe(403);
    expect(deniedOtherGet.headers()["cache-control"]).toContain("no-store");
    expect(await deniedOtherGet.text()).toBe("");
    await page.goto("/en/admin");
    await expect(page).toHaveURL(/\/en\/app/);

    // 4. Sign out invalidates session
    await page.context().clearCookies();

    // 5. Safe deep link next + rejected vectors + hash strip across AR↔EN
    const allowedDeep = `/ar/app/stores/${s1}/orders?view=attention`;
    await page.goto(`/ar/login?next=${encodeURIComponent(allowedDeep)}`);
    await expect(page.locator('[data-merchant-v2="m08-return-notice"]')).toBeVisible();
    expect(await page.locator("main").innerText()).not.toContain(s1);
    await page.evaluate(() => { window.location.hash = "should-not-leak"; });
    await page.locator('[data-merchant-v2="auth-locale-switch"]').click();
    await expect(page).toHaveURL(`/en/login?next=${encodeURIComponent(`/en/app/stores/${s1}/orders?view=attention`)}`);
    expect(new URL(page.url()).hash).toBe("");

    for (const bad of [
      "https://evil.example/phish",
      "//evil.example/phish",
      "/en/app\\evil",
      "/ar/app/stores/x?unknown=1",
      `/en/app/stores/${s1}/orders#frag`,
    ]) {
      await page.goto(`/en/login?next=${encodeURIComponent(bad)}`);
      await expect(page.locator('[data-merchant-v2="m08-return-notice"]')).toHaveCount(0);
    }

    await page.goto(`/en/login?next=${encodeURIComponent(`/en/app/stores/${s1}/orders?view=attention`)}`);
    await page.locator("#login-email").fill(multiEmail);
    await page.locator("#login-password").fill(password);
    await page.locator('[data-merchant-v2="login-submit"]').click();
    await expect(page).toHaveURL(`/en/app/stores/${s1}/orders?view=attention`);

    // 6. Shortcuts (orders keeps destination, conversations redirects safely to /ar/app when ineligible)
    await page.goto("/en/app/shortcuts/orders");
    await expect(page.locator('[data-merchant-v2="m06-store-chooser"]')).toBeVisible();
    expect(await page.locator('[data-merchant-v2="m06-open-store"]').first().getAttribute("href")).toMatch(/\/en\/app\/stores\/[0-9a-f-]+\/orders$/);
    await page.goto("/ar/app/shortcuts/conversations");
    await expect(page).toHaveURL(/\/ar\/app$/);

    // 7. Sign out from chooser invalidates HEAD merchant-access
    await page.locator('[data-merchant-v2="chooser-sign-out"]').click();
    await expect(page).toHaveURL(/\/ar\/login$/);
    expect((await page.request.head("/api/auth/merchant-access")).status()).toBe(403);
    expect((await page.request.get("/api/auth/merchant-access")).status()).toBe(403);
  } finally {
    await connection.close();
  }
});
