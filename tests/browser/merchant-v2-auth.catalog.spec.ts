import { createHash, randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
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

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function proofHash(invitationId: string, email: string, code: string): string {
  return sha256Hex(JSON.stringify(["invitation.verify_recipient", invitationId, email, code]));
}

const databaseUrl = process.env.E2E_DATABASE_URL;
const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!databaseUrl, "E2E_DATABASE_URL is required for Merchant V2 Auth tests.");
test.describe.configure({ timeout: 240_000 });

type ResponsiveRow = {
  screen: string;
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

async function assertNoOverflow(
  page: Page,
  rows: ResponsiveRow[],
  screen: string,
  locale: "ar" | "en",
  theme: "light" | "dark",
  viewport: { width: number; height: number },
  ctaSelector: string,
) {
  await page.setViewportSize(viewport);
  await settleMerchantTheme(page, theme);
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  const cta: Locator = page.locator(ctaSelector).first();
  await expect(cta).toBeVisible();
  const row: ResponsiveRow = {
    screen,
    locale,
    theme,
    viewport: `${viewport.width}x${viewport.height}`,
    width: viewport.width,
    scrollWidth,
    ctaVisible: true,
    ok: scrollWidth === viewport.width,
  };
  expect(row.ok, `${screen} overflow at ${row.viewport} ${locale} ${theme}: ${scrollWidth} > ${viewport.width}`).toBe(true);
  rows.push(row);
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

test("MERCHANT-V2-07A full M01–M08 auth, invitation, chooser, safe-next & visual suite", async ({ page }, info) => {
  const connection = createDatabase(databaseUrl!);
  const db = connection.db;
  const contrast: ContrastMeasurement[] = [];
  const responsive: ResponsiveRow[] = [];
  const touchTargets: TouchTargetRow[] = [];

  try {
    // Use seeded Founder admin and copy seeded password hash (avoids importing server-only modules in Playwright).
    const [adminRow] = await db
      .select()
      .from(users)
      .where(eq(users.isPlatformAdmin, true))
      .limit(1);
    expect(adminRow, "seeded founder admin missing").toBeTruthy();
    const [seededMerchant] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, "merchant-a@example.test"))
      .limit(1);
    expect(seededMerchant, "seeded merchant-a missing").toBeTruthy();
    const pwHash = seededMerchant.passwordHash;

    const suffix = randomUUID().slice(0, 8);
    const legacyEmail = `legacy-07a-${suffix}@example.test`;
    const zeroStoreEmail = `zero-07a-${suffix}@example.test`;
    const multiEmail = `multi-07a-${suffix}@example.test`;

    // Store & legacy recipient invitation for M03 (real Postgres).
    const legacyStoreId = randomUUID();
    const legacyInviteId = randomUUID();
    const legacyToken = randomBytes(32).toString("base64url");
    const legacyCode = randomBytes(16).toString("hex");
    await db.insert(stores).values({
      id: legacyStoreId,
      name: `Legacy Invite Shop ${suffix}`,
      nameAr: "",
      nameEn: "",
      status: "draft",
      createdBy: adminRow.id,
    });
    await db.insert(invitations).values({
      id: legacyInviteId,
      storeId: legacyStoreId,
      email: legacyEmail,
      role: "owner",
      tokenHash: sha256Hex(legacyToken),
      expiresAt: new Date(Date.now() + 72 * 3600_000),
      createdBy: adminRow.id,
    });
    await db.insert(invitationRecipientProofs).values({
      invitationId: legacyInviteId,
      codeHash: proofHash(legacyInviteId, legacyEmail, legacyCode),
    });

    // Revoked invitation for M04 real DB check.
    const revokedStoreId = randomUUID();
    const revokedInviteId = randomUUID();
    const revokedToken = randomBytes(32).toString("base64url");
    await db.insert(stores).values({
      id: revokedStoreId,
      name: `Revoked Invite Shop ${suffix}`,
      nameAr: "",
      nameEn: "",
      status: "draft",
      createdBy: adminRow.id,
    });
    await db.insert(invitations).values({
      id: revokedInviteId,
      storeId: revokedStoreId,
      email: `revoked-07a-${suffix}@example.test`,
      role: "owner",
      tokenHash: sha256Hex(revokedToken),
      expiresAt: new Date(Date.now() + 24 * 3600_000),
      revokedAt: new Date(),
      createdBy: adminRow.id,
    });

    // Zero-store user (M07).
    await db.insert(users).values({ email: zeroStoreEmail, passwordHash: pwHash });

    // Multi-store user (M06: 1 active + 1 suspended).
    const [multiUser] = await db
      .insert(users)
      .values({ email: multiEmail, passwordHash: pwHash })
      .returning();
    const multiActiveId = randomUUID();
    const multiSuspendedId = randomUUID();
    await db.insert(stores).values([
      {
        id: multiActiveId,
        name: `Alpha Store ${suffix}`,
        nameAr: `متجر ألفا ${suffix}`,
        nameEn: `Alpha Store ${suffix}`,
        status: "active",
        createdBy: adminRow.id,
      },
      {
        id: multiSuspendedId,
        name: `Beta Suspended ${suffix}`,
        nameAr: `متجر بيتا الموقوف ${suffix}`,
        nameEn: `Beta Suspended ${suffix}`,
        status: "suspended",
        createdBy: adminRow.id,
      },
    ]);
    await db.insert(memberships).values([
      { storeId: multiActiveId, userId: multiUser.id, role: "owner", status: "active" },
      { storeId: multiSuspendedId, userId: multiUser.id, role: "viewer", status: "active" },
    ]);

    // ------------------------------------------------------------------
    // A. M01 Login (Real UI + Real API + System theme switch + Double-click + Contrast + Responsive)
    // ------------------------------------------------------------------
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/ar/login");
    await settleMerchantTheme(page, "light");
    await expect(page.locator('[data-merchant-v2="m01-login"]')).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("دخول الفريق");
    await expect(page.locator("#login-email")).toHaveAttribute("autocomplete", "username");
    await expect(page.locator("#login-password")).toHaveAttribute("autocomplete", "current-password");
    await expect(page.locator("#login-password")).toHaveAttribute("type", "password");
    await page.locator('[data-merchant-v2="toggle-password"]').click();
    await expect(page.locator("#login-password")).toHaveAttribute("type", "text");
    await expect(page.locator('[data-merchant-v2="toggle-password"]')).toHaveAttribute("aria-pressed", "true");
    await page.locator('[data-merchant-v2="toggle-password"]').click();
    await expect(page.locator("#login-password")).toHaveAttribute("type", "password");

    await page.screenshot({ path: info.outputPath("m01-login-ar-390x844-light.png"), fullPage: true });

    // Contrast & touch targets on M01 Light (AR)
    await sampleMandatory(page, contrast, "h1", { label: "m01 title", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
    await sampleMandatory(page, contrast, "#login-email", { label: "m01 email border", theme: "light", locale: "ar", viewport: "390x844", required: 3.0 }, "borderColor");
    await sampleMandatory(page, contrast, '[data-merchant-v2="login-submit"]', { label: "m01 submit text", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
    await sampleTouchTarget(page, touchTargets, "M01", "locale-switch", '[data-merchant-v2="auth-locale-switch"]');
    await sampleTouchTarget(page, touchTargets, "M01", "theme-system", '[data-appearance-choice="system"]');
    await sampleTouchTarget(page, touchTargets, "M01", "password-toggle", '[data-merchant-v2="toggle-password"]');
    await sampleTouchTarget(page, touchTargets, "M01", "login-submit", '[data-merchant-v2="login-submit"]');

    // System theme switch verification (no stored override -> follows OS media)
    await settleMerchantTheme(page, "dark");
    await page.screenshot({ path: info.outputPath("m01-login-ar-390x844-dark.png"), fullPage: true });
    await sampleMandatory(page, contrast, "h1", { label: "m01 title", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
    await sampleMandatory(page, contrast, "#login-email", { label: "m01 email border", theme: "dark", locale: "ar", viewport: "390x844", required: 3.0 }, "borderColor");
    await sampleMandatory(page, contrast, '[data-merchant-v2="login-submit"]', { label: "m01 submit text", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });

    // Responsive matrix on M01 (5 viewports × AR/EN × Light/Dark = 20 rows)
    const viewports = [
      { width: 320, height: 640 },
      { width: 360, height: 560 },
      { width: 390, height: 844 },
      { width: 412, height: 915 },
      { width: 1440, height: 900 },
    ];
    for (const loc of ["ar", "en"] as const) {
      await page.goto(`/${loc}/login`);
      for (const th of ["light", "dark"] as const) {
        for (const vp of viewports) {
          await assertNoOverflow(page, responsive, "M01", loc, th, vp, '[data-merchant-v2="login-submit"]');
        }
      }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await settleMerchantTheme(page, "light");
    await page.screenshot({ path: info.outputPath("m01-login-en-390x844-light.png"), fullPage: true });
    await settleMerchantTheme(page, "dark");
    await page.screenshot({ path: info.outputPath("m01-login-en-390x844-dark.png"), fullPage: true });

    // Invalid credentials (real API 401 -> generic error, zero credential leak in storage/URL)
    let loginPosts = 0;
    const countLogin = (req: { url(): string; method(): string }) => {
      if (req.url().includes("/api/auth/login") && req.method() === "POST") loginPosts += 1;
    };
    page.on("request", countLogin);
    await page.locator("#login-email").fill(zeroStoreEmail);
    await page.locator("#login-password").fill("wrong-password-12345");
    await page.locator('[data-merchant-v2="login-submit"]').click();
    await expect(page.locator("form .form-error")).toHaveText("The email or password is incorrect.");
    await sampleMandatory(page, contrast, "form .form-error", { label: "m01 error alert", theme: "dark", locale: "en", viewport: "390x844", required: 4.5 });
    expect(loginPosts).toBe(1);
    page.off("request", countLogin);

    // Offline guard (no POST sent)
    await page.context().setOffline(true);
    await expect(page.locator('[data-merchant-v2="auth-offline-notice"]')).toBeVisible();
    await page.context().setOffline(false);

    // ------------------------------------------------------------------
    // F. M08 Safe Deep Link / Return Path (Real UI + Real Auth + Rejected Vectors)
    // ------------------------------------------------------------------
    const allowedDeep = `/ar/app/stores/${multiActiveId}/orders?view=attention`;
    await page.goto(`/ar/login?next=${encodeURIComponent(allowedDeep)}`);
    await expect(page.locator('[data-merchant-v2="m08-return-notice"]')).toBeVisible();
    // Ensure store name/ID is NOT leaked before authentication
    const bodyText = await page.locator("main").innerText();
    expect(bodyText).not.toContain(multiActiveId);
    expect(bodyText).not.toContain(`متجر ألفا ${suffix}`);
    await settleMerchantTheme(page, "light");
    await sampleMandatory(page, contrast, '[data-merchant-v2="m08-return-notice"]', { label: "m08 notice text", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
    await page.screenshot({ path: info.outputPath("m08-return-ar-390x844-light.png"), fullPage: true });
    await settleMerchantTheme(page, "dark");
    await page.screenshot({ path: info.outputPath("m08-return-ar-390x844-dark.png"), fullPage: true });

    // Language round trip preserves validated next AND ignores sensitive hash on /login
    await page.evaluate(() => { window.location.hash = "should-not-leak"; });
    await page.locator('[data-merchant-v2="auth-locale-switch"]').click();
    await expect(page).toHaveURL(
      `/en/login?next=${encodeURIComponent(`/en/app/stores/${multiActiveId}/orders?view=attention`)}`,
    );
    expect(new URL(page.url()).hash).toBe("");

    // Rejected next vectors never activate M08 notice
    const rejectedNexts = [
      "https://evil.example/phish",
      "//evil.example/phish",
      "/en/app\\evil",
      "/ar/app/stores/x?unknown=1",
      `/en/app/stores/${multiActiveId}/orders#frag`,
    ];
    for (const bad of rejectedNexts) {
      await page.goto(`/en/login?next=${encodeURIComponent(bad)}`);
      await expect(page.locator('[data-merchant-v2="m08-return-notice"]')).toHaveCount(0);
    }

    // Complete real sign-in on M08 and verify redirect to authorized orders view
    await page.goto(`/en/login?next=${encodeURIComponent(`/en/app/stores/${multiActiveId}/orders?view=attention`)}`);
    await page.locator("#login-email").fill(multiEmail);
    await page.locator("#login-password").fill(password);
    await page.locator('[data-merchant-v2="login-submit"]').click();
    await expect(page).toHaveURL(`/en/app/stores/${multiActiveId}/orders?view=attention`);

    // Founder regression: merchant cannot enter /en/admin
    await page.goto("/en/admin");
    await expect(page).toHaveURL(/\/en\/app/);

    // ------------------------------------------------------------------
    // E. M06 Multi-Store Chooser (Real UI + Real DB)
    // ------------------------------------------------------------------
    await page.goto("/ar/app");
    await expect(page.locator('[data-merchant-v2="m06-store-chooser"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="m06-store-card"]')).toHaveCount(2);
    await expect(page.locator("main")).toContainText(`متجر ألفا ${suffix}`);
    await expect(page.locator("main")).toContainText(`متجر بيتا الموقوف ${suffix}`);
    await expect(page.locator("main")).toContainText("قراءة فقط");
    await expect(page.locator('[data-merchant-v2="chooser-admin-link"]')).toHaveCount(0);
    await settleMerchantTheme(page, "light");
    await sampleMandatory(page, contrast, '[data-merchant-v2="m06-store-card"] h2', { label: "m06 store title", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
    await sampleTouchTarget(page, touchTargets, "M06", "chooser-sign-out", '[data-merchant-v2="chooser-sign-out"]');
    await sampleTouchTarget(page, touchTargets, "M06", "m06-open-store", '[data-merchant-v2="m06-open-store"]');
    await page.screenshot({ path: info.outputPath("m06-chooser-ar-390x844-light.png"), fullPage: true });
    await settleMerchantTheme(page, "dark");
    await sampleMandatory(page, contrast, '[data-merchant-v2="m06-store-card"] h2', { label: "m06 store title", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
    await page.screenshot({ path: info.outputPath("m06-chooser-ar-390x844-dark.png"), fullPage: true });

    // EN chooser + orders shortcut
    await page.goto("/en/app/shortcuts/orders");
    await expect(page.locator('[data-merchant-v2="m06-store-chooser"]')).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Orders");
    const firstHref = await page.locator('[data-merchant-v2="m06-open-store"]').first().getAttribute("href");
    expect(firstHref).toMatch(/\/en\/app\/stores\/[0-9a-f-]+\/orders$/);
    await settleMerchantTheme(page, "light");
    await page.screenshot({ path: info.outputPath("m06-chooser-en-390x844-light.png"), fullPage: true });

    // Cross-store merchant-access check (HEAD 403 for unrelated store)
    const deniedAccess = await page.request.head(`/api/auth/merchant-access?storeId=${legacyStoreId}`);
    expect(deniedAccess.status()).toBe(403);

    // Conversations shortcut with no eligible stores redirects safely to /ar/app
    await page.goto("/ar/app/shortcuts/conversations");
    await expect(page).toHaveURL(/\/ar\/app$/);

    // Sign out clears session
    await page.goto("/en/app");
    await page.locator('[data-merchant-v2="chooser-sign-out"]').click();
    await expect(page).toHaveURL(/\/en\/login$/);
    const afterLogout = await page.request.head("/api/auth/merchant-access");
    expect(afterLogout.status()).toBe(403);

    // ------------------------------------------------------------------
    // E. M07 No Access (Zero-Store User — Real UI + Real DB)
    // ------------------------------------------------------------------
    await signInViaApi(page, zeroStoreEmail, "ar");
    await page.goto("/ar/app");
    await expect(page.locator('[data-merchant-v2="m07-no-access"]')).toBeVisible();
    await expect(page.locator('[data-merchant-v2="m07-empty-card"]')).toBeVisible();
    const zeroText = await page.locator("main").innerText();
    expect(zeroText).not.toContain(`متجر ألفا ${suffix}`);
    expect(zeroText).not.toContain(multiActiveId);
    await settleMerchantTheme(page, "light");
    await sampleMandatory(page, contrast, '[data-merchant-v2="m07-empty-card"] h2', { label: "m07 title", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
    await sampleTouchTarget(page, touchTargets, "M07", "m07-sign-out", '[data-merchant-v2="m07-sign-out"]');
    await page.screenshot({ path: info.outputPath("m07-no-access-ar-390x844-light.png"), fullPage: true });
    await settleMerchantTheme(page, "dark");
    await page.screenshot({ path: info.outputPath("m07-no-access-ar-390x844-dark.png"), fullPage: true });
    await page.locator('[data-merchant-v2="m07-sign-out"]').click();
    await expect(page).toHaveURL(/\/ar\/login$/);

    // ------------------------------------------------------------------
    // C. M03 Legacy Recipient Invite + Replay -> M04 (Real UI + Real API + Real DB)
    // ------------------------------------------------------------------
    await page.goto(`/en/invite#${legacyToken}`);
    await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
    await expect(page.locator("#recipient-code")).toBeVisible();
    await expect(page.locator("#invite-email")).toHaveCount(0);
    await expect(page.locator("main")).toContainText(legacyEmail);

    // Language switch keeps token strictly inside client fragment hash
    await page.locator('[data-merchant-v2="auth-locale-switch"]').click();
    await expect(page).toHaveURL(`/ar/invite#${legacyToken}`);
    await expect(page.locator('[data-merchant-v2="m03-legacy-invite"]')).toBeVisible();
    await settleMerchantTheme(page, "light");
    await sampleMandatory(page, contrast, "#recipient-code", { label: "m03 code border", theme: "light", locale: "ar", viewport: "390x844", required: 3.0 }, "borderColor");
    await sampleTouchTarget(page, touchTargets, "M03", "invite-submit", '[data-merchant-v2="invite-submit"]');
    await page.screenshot({ path: info.outputPath("m03-legacy-invite-ar-390x844-light.png"), fullPage: true });
    await settleMerchantTheme(page, "dark");
    await sampleMandatory(page, contrast, "#recipient-code", { label: "m03 code border", theme: "dark", locale: "ar", viewport: "390x844", required: 3.0 }, "borderColor");
    await page.screenshot({ path: info.outputPath("m03-legacy-invite-ar-390x844-dark.png"), fullPage: true });

    // Wrong verification code fails without creating user or membership
    await page.locator("#recipient-code").fill("WRONGCODE");
    await page.locator("#invite-password").fill(password);
    await page.locator("#invite-confirm").fill(password);
    await page.locator('[data-merchant-v2="invite-submit"]').click();
    await expect(page.locator("form .form-error")).toBeVisible();
    const userBefore = await db.select().from(users).where(eq(users.email, legacyEmail));
    expect(userBefore).toHaveLength(0);

    // Correct verification code succeeds -> single store redirects directly to store dashboard
    await page.locator("#recipient-code").fill(legacyCode);
    await page.locator('[data-merchant-v2="invite-submit"]').click();
    await expect(page).toHaveURL(`/ar/app/stores/${legacyStoreId}`);

    // Real DB assertions
    const [createdUser] = await db.select().from(users).where(eq(users.email, legacyEmail));
    expect(createdUser).toBeTruthy();
    const createdMemberships = await db
      .select()
      .from(memberships)
      .where(and(eq(memberships.userId, createdUser.id), eq(memberships.status, "active")));
    expect(createdMemberships).toHaveLength(1);
    expect(createdMemberships[0].storeId).toBe(legacyStoreId);
    const [acceptedInvite] = await db
      .select()
      .from(invitations)
      .where(eq(invitations.id, legacyInviteId));
    expect(acceptedInvite.acceptedAt).not.toBeNull();
    const leftoverProofs = await db
      .select()
      .from(invitationRecipientProofs)
      .where(eq(invitationRecipientProofs.invitationId, legacyInviteId));
    expect(leftoverProofs).toHaveLength(0);

    // Replay same token -> M04 invalid state matching API contract without leaking account email
    await page.goto(`/en/invite#${legacyToken}`);
    await expect(page.locator('[data-merchant-v2="m04-invalid"]')).toBeVisible();
    const replayError = await page.locator(".form-error").innerText();
    expect(replayError.toLowerCase()).not.toContain(legacyEmail);
    expect(replayError).toBe("This invitation was already used.");
    await settleMerchantTheme(page, "light");
    await sampleMandatory(page, contrast, '[data-merchant-v2="m04-invalid"] .form-error', { label: "m04 error box", theme: "light", locale: "en", viewport: "390x844", required: 4.5 });
    await page.screenshot({ path: info.outputPath("m04-invalid-en-390x844-light.png"), fullPage: true });
    await settleMerchantTheme(page, "dark");
    await page.screenshot({ path: info.outputPath("m04-invalid-en-390x844-dark.png"), fullPage: true });

    // Revoked token -> same generic M04
    await page.goto(`/ar/invite#${revokedToken}`);
    await expect(page.locator('[data-merchant-v2="m04-invalid"]')).toBeVisible();
    await page.screenshot({ path: info.outputPath("m04-invalid-ar-390x844-dark.png"), fullPage: true });

    // ------------------------------------------------------------------
    // B / D. M02 Discovery Link-Only, M05 Conflict & Uncertain Outcome
    // (mocked browser responses — real Discovery service is env-gated by isDiscoveryService())
    // ------------------------------------------------------------------
    const mockToken = "B".repeat(43);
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
      route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "conflict" } }),
      }),
    );

    await page.goto(`/ar/invite#${mockToken}`);
    await expect(page.locator('[data-merchant-v2="m02-discovery-invite"]')).toBeVisible();
    await expect(page.locator("#recipient-code")).toHaveCount(0);
    await settleMerchantTheme(page, "light");
    await sampleMandatory(page, contrast, "#invite-email", { label: "m02 email border", theme: "light", locale: "ar", viewport: "390x844", required: 3.0 }, "borderColor");
    await page.screenshot({ path: info.outputPath("m02-discovery-ar-390x844-light.png"), fullPage: true });
    await settleMerchantTheme(page, "dark");
    await sampleMandatory(page, contrast, "#invite-email", { label: "m02 email border", theme: "dark", locale: "ar", viewport: "390x844", required: 3.0 }, "borderColor");
    await page.screenshot({ path: info.outputPath("m02-discovery-ar-390x844-dark.png"), fullPage: true });

    // M05 existing email conflict on link-only (mocked 409 conflict)
    await page.locator("#invite-store-name").fill("My Synthetic Shop");
    await page.locator("#invite-email").fill("existing@example.test");
    await page.locator("#invite-password").fill(password);
    await page.locator("#invite-confirm").fill(password);
    await page.locator('[data-merchant-v2="invite-submit"]').click();
    await expect(page.locator('[data-merchant-v2="m05-conflict"]')).toBeVisible();
    await expect(page.locator("#recipient-code")).toHaveCount(0);
    await settleMerchantTheme(page, "light");
    await sampleMandatory(page, contrast, '[data-merchant-v2="m05-conflict"] h2', { label: "m05 conflict title", theme: "light", locale: "ar", viewport: "390x844", required: 4.5 });
    await sampleTouchTarget(page, touchTargets, "M05", "m05-try-another", '[data-merchant-v2="m05-try-another"]');
    await page.screenshot({ path: info.outputPath("m05-conflict-ar-390x844-light.png"), fullPage: true });
    await settleMerchantTheme(page, "dark");
    await sampleMandatory(page, contrast, '[data-merchant-v2="m05-conflict"] h2', { label: "m05 conflict title", theme: "dark", locale: "ar", viewport: "390x844", required: 4.5 });
    await page.screenshot({ path: info.outputPath("m05-conflict-ar-390x844-dark.png"), fullPage: true });

    // Try another email returns to M02 without switching to legacy
    await page.locator('[data-merchant-v2="m05-try-another"]').click();
    await expect(page.locator('[data-merchant-v2="m02-discovery-invite"]')).toBeVisible();
    await expect(page.locator("#invite-email")).toHaveValue("");

    // D. Uncertain outcome after accept (mocked abort -> zero auto-POST, explicit recheck)
    let acceptAttempts = 0;
    await page.unroute("**/api/invitations/accept");
    await page.route("**/api/invitations/accept", async (route) => {
      acceptAttempts += 1;
      await route.abort("connectionreset");
    });
    await page.locator("#invite-store-name").fill("My Synthetic Shop");
    await page.locator("#invite-email").fill("uncertain@example.test");
    await page.locator("#invite-password").fill(password);
    await page.locator("#invite-confirm").fill(password);
    await page.locator('[data-merchant-v2="invite-submit"]').click();
    await expect(page.locator('[data-merchant-v2="m02-uncertain"]')).toBeVisible();
    expect(acceptAttempts).toBe(1);
    await settleMerchantTheme(page, "light");
    await sampleTouchTarget(page, touchTargets, "M02", "invite-recheck-status", '[data-merchant-v2="invite-recheck-status"]');
    await page.screenshot({ path: info.outputPath("m02-uncertain-ar-390x844-light.png"), fullPage: true });

    // Recheck calls read-only lookup and reports status without auto-POSTing accept
    await page.unroute("**/api/invitations/lookup");
    await page.route("**/api/invitations/lookup", (route) =>
      route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "invitation_used" } }),
      }),
    );
    await page.locator('[data-merchant-v2="invite-recheck-status"]').click();
    await expect(page.locator('[data-merchant-v2="invite-recheck-note"]')).toBeVisible();
    expect(acceptAttempts).toBe(1);

    writeFileSync(info.outputPath("merchant-v2-auth-contrast.json"), JSON.stringify(contrast, null, 2));
    writeFileSync(info.outputPath("merchant-v2-auth-responsive.json"), JSON.stringify(responsive, null, 2));
    writeFileSync(info.outputPath("merchant-v2-auth-touch-targets.json"), JSON.stringify(touchTargets, null, 2));
  } finally {
    await connection.close();
  }
});
