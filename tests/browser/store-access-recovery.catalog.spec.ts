import { expect, test } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createDatabase } from "../../src/db/create-database";
import { memberships } from "../../src/db/schema";
import { dashboardCopy } from "../../src/i18n/dashboard";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { createOrderStore } from "./fixtures/merchant-order-store";

test.skip(!process.env.E2E_DATABASE_URL, "Requires isolated catalog fixtures.");

for (const locale of ["en", "ar"] as const) {
  test(`${locale}: a revoked workspace recovers to the authorized store list`, async ({ page }) => {
    test.setTimeout(90_000);
    // Both stores are fresh, owned by the synthetic catalog merchant. Only
    // this test's disposable membership changes, never a shared seed.
    const retained = await createOrderStore("active", []);
    const removed = await createOrderStore("active", []);
    const base = `/${locale}/app`;
    const workspace = `${base}/stores/${removed}`;

    await page.goto(`/${locale}/login`);
    const token = (await page.context().cookies()).find((cookie) => cookie.name === PREAUTH_COOKIE)?.value;
    if (!token) throw new Error("Missing pre-authentication cookie.");
    expect((await page.request.post("/api/auth/login", {
      headers: { origin: new URL(page.url()).origin, [CSRF_HEADER]: token },
      data: { email: "merchant-d@example.test", password: process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple", locale },
    })).status()).toBe(200);
    await page.goto(workspace);
    await expect(page.locator('[data-merchant-v2="nav"]')).toBeVisible();

    const url = process.env.E2E_DATABASE_URL;
    if (!url) throw new Error("E2E_DATABASE_URL is required.");
    const { db, close } = createDatabase(url);
    try {
      await db.update(memberships).set({ status: "revoked", revokedAt: new Date() })
        .where(eq(memberships.storeId, removed));
    } finally {
      await close();
    }
    // Fresh document load verifies the shell + a deeply linked child; no test
    // ever asks the application to read a non-fixture store identifier.
    await page.goto(`${workspace}/orders`);
    const copy = dashboardCopy[locale].notFound;
    await expect(page.getByRole("heading", { level: 1, name: copy.title })).toBeVisible();
    await expect(page.getByText(copy.body, { exact: true })).toBeVisible();
    await expect(page.locator('[data-merchant-v2="nav"]')).toHaveCount(0);
    const back = page.getByRole("link", { name: copy.back });
    await expect(back).toHaveAttribute("href", base);
    await back.click();
    await expect(page.locator(`a[href="${workspace}"]`)).toHaveCount(0);
    const allowed = page.locator(`a[href="${base}/stores/${retained}"]`);
    await expect(allowed).toBeVisible();
    await allowed.click();
    await expect(page.locator('[data-merchant-v2="nav"]')).toBeVisible();
  });
}
