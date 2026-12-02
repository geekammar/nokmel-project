import { expect, test } from "@playwright/test";

test("the TG-01 direct-creation spike stays closed without its flag", async ({ page }) => {
  const response = await page.goto(
    "/en/app/stores/00000000-0000-4000-8000-000000000001/settings/telegram/direct?purpose=storefront",
  );
  expect(response?.status()).toBe(404);
});

for (const width of [360, 1280]) {
  test(`login is invitation-only and phone safe at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/ar/login");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("دخول الفريق");
    await expect(page.getByLabel("البريد الإلكتروني")).toBeVisible();
    await expect(page.getByLabel("كلمة المرور")).toBeVisible();
    await expect(page.getByText("لا يوجد تسجيل عام")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

    await page.getByRole("link", { name: "English" }).click();
    await expect(page).toHaveURL(/\/en\/login$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Team sign in");
    await expect(page.getByText("Public signup is closed")).toBeVisible();
  });

  test(`invite without a token fails closed at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/en/invite");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Accept invitation");
    await expect(page.locator(".form-error")).toHaveText(
      "The invitation link is incomplete. Ask the platform admin for a new link.",
    );
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}
