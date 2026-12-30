import { expect, test } from "@playwright/test";

test("the TG-01 direct-creation spike stays closed without its flag", async ({ page }) => {
  const response = await page.goto(
    "/en/app/stores/00000000-0000-4000-8000-000000000001/settings/telegram/direct?purpose=storefront",
  );
  expect(response?.status()).toBe(404);
});


test("sign-in keeps a validated merchant deep link across a language round trip", async ({ page }) => {
  const route = "/app/stores/00000000-0000-4000-8000-000000000001/orders?view=attention";
  const login = (locale: string) => `/${locale}/login?next=${encodeURIComponent(`/${locale}${route}`)}`;

  await page.goto(login("ar"));
  await page.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(login("en"));
  await page.getByRole("link", { name: "العربية" }).click();
  await expect(page).toHaveURL(login("ar"));

  await page.goto("/ar/login?next=" + encodeURIComponent("/ar/app/stores/sample?unknown=1"));
  await expect(page.getByRole("link", { name: "English" })).toHaveAttribute("href", "/en/login");
});

for (const width of [360, 1280]) {
  test(`login is invitation-only and phone safe at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/ar/login");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("مرحبًا بك في نكمل");
    await expect(page.getByLabel("البريد الإلكتروني")).toBeVisible();
    await expect(page.getByLabel("كلمة المرور")).toBeVisible();
    await expect(page.getByText("ليس لديك حساب؟ اطلب دعوة من إدارة نكمل.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /إنشاء حساب|التسجيل/ })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);

    await page.getByRole("link", { name: "English" }).click();
    await expect(page).toHaveURL(/\/en\/login$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome to Nokmel");
    await expect(page.getByText("Don’t have an account? Request an invitation from Nokmel.", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: /sign up|create account|register/i })).toHaveCount(0);
  });

  test(`login failure is explained without credentials in the URL at ${width}px`, async ({ page }) => {
    const email = "synthetic-login@example.test";
    const password = "synthetic-password-0001";
    const methods: string[] = [];
    const urls: string[] = [];
    page.on("request", (request) => urls.push(decodeURIComponent(request.url())));
    let status = 401;
    await page.route("**/api/auth/login", async (route) => {
      methods.push(route.request().method());
      const code = status === 401 ? "invalid_credentials" : "internal";
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code } }) });
    });

    await page.setViewportSize({ width, height: 800 });
    await page.goto("/ar/login");
    const submit = page.getByRole("button", { name: "تسجيل الدخول" });
    await expect(submit).toBeEnabled();
    await page.getByLabel("البريد الإلكتروني").fill(email);
    await page.getByLabel("كلمة المرور").fill(password);
    await submit.click();
    const error = page.locator("form .form-error");
    await expect(error).toHaveText("البريد الإلكتروني أو كلمة المرور غير صحيحة.");

    status = 500;
    await submit.click();
    await expect(error).toHaveText("حدث خطأ غير متوقع. أعد المحاولة لاحقًا.");

    expect(methods).toEqual(["POST", "POST"]);
    await expect(page).toHaveURL(/\/ar\/login$/);
    expect(urls.some((url) => url.includes(email) || url.includes(password))).toBe(false);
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

test.describe("before hydration", () => {
  test.use({ javaScriptEnabled: false });

  test("the login form cannot submit credentials natively", async ({ page }) => {
    const navigations: string[] = [];
    page.on("request", (request) => {
      if (request.isNavigationRequest()) navigations.push(`${request.method()} ${request.url()}`);
    });
    await page.goto("/ar/login");
    await expect(page.locator("form")).toHaveAttribute("method", "post");
    await expect(page.getByRole("button", { name: "تسجيل الدخول" })).toBeDisabled();

    await page.getByLabel("البريد الإلكتروني").fill("synthetic-login@example.test");
    await page.getByLabel("كلمة المرور").fill("synthetic-password-0001");
    await page.getByLabel("كلمة المرور").press("Enter");

    await expect(page).toHaveURL(/\/ar\/login$/);
    expect(navigations).toHaveLength(1);
  });
});

test("link-only invite asks for a merchant email and never for a recipient code", async ({ page }) => {
  const token = "A".repeat(43);
  let payload: Record<string, unknown> | undefined;
  await page.route("**/api/invitations/lookup", route => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ storeName: "New store", email: "", role: "owner", expiresAt: "2099-01-01T00:00:00.000Z", accountExists: false, selfSetup: true, linkOnly: true }),
  }));
  await page.route("**/api/invitations/accept", route => {
    payload = route.request().postDataJSON();
    return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "invalid_input" } }) });
  });
  await page.goto("/en/invite#" + token);
  await expect(page.locator("#invite-email")).toBeVisible();
  await expect(page.locator("#recipient-code")).toHaveCount(0);
  await page.locator("#invite-store-name").fill("New shop");
  await page.locator("#invite-email").fill("chosen@example.test");
  await page.locator("#invite-password").fill("synthetic-password-0001");
  await page.locator("#invite-confirm").fill("synthetic-password-0001");
  await page.locator("form button[type=submit]").click();
  await expect.poll(() => payload?.email).toBe("chosen@example.test");
  expect(payload).not.toHaveProperty("verificationCode");
});
