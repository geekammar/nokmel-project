import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { CSRF_COOKIE, CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";
import { createOrderStore, SETTINGS_FIXTURE_OWNER_EMAIL } from "./fixtures/merchant-order-store";

test.skip(!process.env.E2E_DATABASE_URL, "Isolated catalog database required.");
for (const method of ["wallet", "cash-on-delivery"] as const) {
  for (const concurrent of [false, true]) {
    test(`R05 payment setup: ${method} lost response with ${concurrent ? "newer" : "same"} settings`, async ({ page }) => {
      const storeId = await createOrderStore("active", [], SETTINGS_FIXTURE_OWNER_EMAIL);
      const endpoint = `/api/stores/${storeId}/${method}`;
      const origin = new URL((await page.goto("/en/login"))!.url()).origin;
      const preauth = (await page.context().cookies()).find(c => c.name === PREAUTH_COOKIE)?.value;
      expect(preauth).toBeTruthy();
      expect((await page.request.post("/api/auth/login", {
        headers: { origin, [CSRF_HEADER]: preauth! },
        data: { email: SETTINGS_FIXTURE_OWNER_EMAIL, password: process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple", locale: "en" },
      })).status()).toBe(200);
      const csrf = (await page.context().cookies()).find(c => c.name === CSRF_COOKIE)!.value;
      const headers = { origin, [CSRF_HEADER]: csrf };
      // In dev-mode CI, let the scoped route compile before measuring an uncertain
      // mutation. This GET checks the real authenticated endpoint; it cannot write.
      expect((await page.request.get(endpoint)).status()).toBe(200);
      await page.goto(`/en/app/stores/${storeId}/settings/payments`);
      const wallet = method === "wallet";
      const form = page.locator("form").filter({ has: page.getByRole("heading", { name: wallet ? /Vodafone Cash/i : /Cash on delivery/i }) });
      await form.evaluate(el => new Promise<void>(resolve => {
        function hydrated() { if (Object.keys(el).some(k => k.startsWith("__reactProps$"))) resolve(); else requestAnimationFrame(hydrated); }
        hydrated();
      }));
      if (wallet) {
        await form.getByRole("button", { name: "Activate the manual wallet" }).click();
        await form.locator("#wallet-recipient-name").fill("Fixture wallet");
        await form.locator("#wallet-recipient-phone").fill("01000000000");
      } else {
        await form.getByRole("checkbox").uncheck();
      }

      const calls: string[] = [];
      const bodies: Record<string, unknown>[] = [];
      let revision = -1;
      await page.route(`**${endpoint}`, async route => {
        const verb = route.request().method();
        calls.push(verb);
        if (verb === "POST") bodies.push(route.request().postDataJSON());
        const r = await route.fetch({ maxRetries: 0 });
        if (verb === "POST" && bodies.length === 1) {
          expect(r.status()).toBe(200);
          revision = (await r.json()).settings.revision;
          await route.abort("failed");
        } else {
          if (verb === "GET") {
            expect(r.headers()["cache-control"]).toBe("no-store");
            expect(await r.json()).toEqual({ settings: { id: storeId, storeId, revision } });
          } else expect(r.status()).toBe(concurrent ? 409 : 200);
          await route.fulfill({ response: r });
        }
      });
      const savedMessage = wallet ? "Vodafone Cash settings saved." : "Cash on delivery setting saved.";
      await form.getByRole("button", { name: wallet ? "Save wallet settings" : "Save cash on delivery setting" }).click();
      await expect(form.getByRole("button", { name: "Check saved version" })).toBeVisible();
      await expect(form.getByRole("checkbox")).toBeDisabled();
      // Connectivity changes cannot dispatch a write. The explicit next step is only a read.
      await page.context().setOffline(true);
      await page.context().setOffline(false);
      await form.getByRole("button", { name: "Check saved version" }).click();
      const retry = form.getByRole("button", { name: "Retry save" });
      await expect(retry).toBeEnabled();
      expect(calls).toEqual(["POST", "GET"]);
      expect(bodies[0].operationKey).toBeTruthy();
      // Even at the same revision, a mistaken caller cannot reuse the key for an edited intent.
      const altered = wallet ? { recipientName: "Different fixture" } : { enabled: true };
      expect((await page.request.post(endpoint, { headers, data: { ...bodies[0], ...altered } })).status()).toBe(409);
      if (concurrent) {
        expect((await page.request.post(endpoint, { headers, data: { ...bodies[0], ...altered,
          expectedRevision: revision, operationKey: randomUUID() } })).status()).toBe(200);
      }
      await retry.click();
      if (concurrent) {
        await expect(form.getByText("Review the latest saved version", { exact: false })).toBeVisible();
        await expect(form.getByText(savedMessage, { exact: true })).toHaveCount(0);
      } else {
        await expect(form.getByText(savedMessage, { exact: true })).toBeVisible();
        if (wallet) {
          await form.locator("#wallet-recipient-name").fill("Unsaved fixture draft");
          await expect(form.getByText(savedMessage, { exact: true })).toHaveCount(0);
        }
      }
      expect(bodies[1]).toEqual(bodies[0]);
      expect(calls).toEqual(["POST", "GET", "POST"]);
      expect((await (await page.request.get(endpoint)).json()).settings.revision).toBe(revision + Number(concurrent));
    });
  }
}
