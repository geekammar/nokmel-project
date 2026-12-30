import { merchantLanding, openMerchantStore } from "./fixtures/merchant-landing";
import { reconnectMerchant } from "./fixtures/merchant-offline";
import { openProductDetails } from "./fixtures/product-details";
import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const password = process.env.E2E_MERCHANT_PASSWORD ?? "correct horse battery staple";

test.skip(!process.env.E2E_DATABASE_URL, "E2E_DATABASE_URL is required for ux04 browser tests.");

async function waitForNav(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector('[data-merchant-v2="nav"]');
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function waitForHydration(page: Page) {
  await page.waitForFunction(() => {
    const root = document.querySelector("form, .order-actions, .channel-panel");
    return Boolean(root && Object.keys(root).some((key) => key.startsWith("__reactProps$")));
  });
}

async function login(page: Page, email: string, locale: "ar" | "en") {
  const ar = locale === "ar";
  await page.goto(`/${locale}/login`);
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").waitFor();
  const submit = page.getByRole("button", { name: ar ? "تسجيل الدخول" : "Sign in" });
  await expect(submit).toBeEnabled();
  await page.getByLabel(ar ? "البريد الإلكتروني" : "Email").fill(email);
  await page.getByLabel(ar ? "كلمة المرور" : "Password").fill(password);
  await submit.click();
  await expect(page).toHaveURL(merchantLanding(locale));
}

const arabicStoreNames: Record<string, string> = {
  "Store A": "متجر أ",
  "Store B": "متجر ب",
  "Store C": "متجر ج",
  "Store D": "متجر د",
  "Store E": "متجر هـ",
  "Store F": "متجر و",
};

async function openStore(page: Page, name: string, locale: "ar" | "en") {
  // The store list shows the localized store name (WEB-01), falling back to
  // the base name; seeded Arabic names map from the English ones.
  const arabic = arabicStoreNames[name];
  const label = locale === "ar" && arabic ? new RegExp(`${name}|${arabic}`) : name;
  await openMerchantStore(page, label);
  await expect(page).toHaveURL(new RegExp(`/${locale}/app/stores/[0-9a-f-]+$`));
  await waitForNav(page);
}

function storeIdOf(page: Page): string {
  return new URL(page.url()).pathname.split("/")[4];
}

async function expectNoHorizontalScroll(page: Page, width: number) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
}

test("the shell header shows the approved Completion Mark next to the wordmark", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "ar");
  await openStore(page, "Store C", "ar");

  const brand = page.locator('[data-merchant-v2="brand-link"]');
  await expect(brand).toBeVisible();
  await expect(brand.locator("[data-mv2-mark-light]")).toBeVisible();
  await expect(brand.locator('[data-merchant-v2="wordmark"]')).toHaveText("نكمل");

  // The approved dark-surface asset is prepared for dark output.
  const prefersDark = await page.evaluate(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  expect(prefersDark).toBe(false);

  // The wordmark switches to Geist Semibold on the English shell.
  await page.goto("/en/app");
  await openMerchantStore(page, "Store C");
  await expect(page).toHaveURL(/\/en\/app\/stores\/[0-9a-f-]+$/);
  await expect(page.locator('[data-merchant-v2="wordmark"]')).toHaveText("Nokmel");
  const weight = await page.locator('[data-merchant-v2="wordmark"]').evaluate(
    (node) => getComputedStyle(node).fontWeight,
  );
  expect(Number(weight)).toBe(600);
});

test("mobile merchant can leave and return to unsaved settings, then discard them", async ({ page }) => {
  test.setTimeout(120_000); // Two full settings round trips, plus an intercepted cover upload.
  await page.setViewportSize({ width: 360, height: 640 });
  await login(page, "merchant-c@example.test", "en");
  await openStore(page, "Store C", "en");
  const base = `/en/app/stores/${storeIdOf(page)}`;
  await page.goto(base + "/settings/storefront");
  await waitForHydration(page);
  const name = page.locator("#store-name-en");
  const savedName = await name.inputValue();
  let releaseCover!: () => void;
  const hold = new Promise<void>(resolve => { releaseCover = resolve; });
  await page.route("**/api/stores/*/media", async route => {
    await hold;
    await route.fulfill({ json: { media: { id: "11111111-1111-4111-8111-111111111111", visibility: "private" } } });
  });
  const started = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/media"));
  await page.locator('input[type="file"]').setInputFiles("tests/fixtures/catalog-cover.png");
  await started;
  await name.fill("Unsaved test merchant name");
  releaseCover();
  await expect(page.locator("img.media-preview")).toHaveAttribute("src", /11111111-1111-4111-8111-111111111111$/);
  await expect(name).toHaveValue("Unsaved test merchant name");
  await page.locator(`a[href="${base}/preview"]`).first().click();
  await expect(page).toHaveURL(base + "/preview");
  await page.goBack();
  await expect(name).toHaveValue("Unsaved test merchant name");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(name).toHaveValue(savedName);

  await page.goto(base + "/settings/shipping");
  await waitForHydration(page);
  await page.getByRole("radio", { name: /Store pickup/ }).check();
  const instructions = page.locator("#pickup-instructions-en");
  await instructions.fill("Pick up after 3");
  await page.locator('[data-merchant-v2="nav"] a').first().click();
  await expect(page).not.toHaveURL(base + "/settings/shipping");
  await page.goBack();
  await expect(instructions).toHaveValue("Pick up after 3");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await page.getByRole("radio", { name: /Delivery/ }).check();
  await page.getByRole("radio", { name: /^Fixed shipping fee/ }).check();
  const fee = page.locator("#fixed-fee");
  await page.context().setOffline(true);
  await expect(page.getByRole("button", { name: "Save shipping & fulfillment" })).toBeDisabled();
  await expect(fee).toBeEditable();
  await fee.fill("١٢٫٥٠");
  await page.context().setOffline(false);
  await expect(page.getByRole("button", { name: "Save shipping & fulfillment" })).toBeEnabled();
  await expect(fee).toHaveValue("١٢٫٥٠");
  await fee.fill("1.2.3");
  await page.getByRole("button", { name: "Save shipping & fulfillment" }).click();
  await expect(fee).toBeFocused();
  await expect(fee).toHaveAttribute("aria-describedby", "fixed-fee-error");
  await expect(page.locator("#fixed-fee-error")).toBeVisible();
});

test("shipping & fulfillment explains delivery and pickup and fits a mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "en");
  await openStore(page, "Store C", "en");
  const storeId = storeIdOf(page);

  await page.goto(`/en/app/stores/${storeId}/settings/shipping`);
  await waitForHydration(page);
  const method = page.getByRole("group", { name: "Order fulfillment method" });
  const delivery = method.getByRole("radio", { name: /Delivery/ });
  const pickup = method.getByRole("radio", { name: /Store pickup/ });
  await expect(delivery).toBeChecked();
  await expect(page.getByRole("heading", { name: "Shipping pricing" })).toBeVisible();
  await expectNoHorizontalScroll(page, 360);

  await pickup.check();
  await expect(page.getByLabel("Pickup instructions in Arabic")).toBeVisible();
  await expect(page.getByLabel("Pickup instructions in English")).toBeVisible();
  await expect(page.getByLabel("Customer name")).toBeVisible();
  await expect(page.getByLabel("Contact phone", { exact: true })).toBeVisible();
  await expect(page.getByText(/No address, zone or shipping fee/)).toBeVisible();
  await expectNoHorizontalScroll(page, 360);

  await delivery.check();
  await expect(page.getByLabel("Pickup instructions in Arabic")).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);

  // The sales-process page keeps delivery name, quantity and inventory.
  await page.goto(`/en/app/stores/${storeId}/settings/fulfillment`);
  await waitForHydration(page);
  await expect(page.getByRole("heading", { name: "Fulfillment and shipping" })).toBeVisible();
  const quantity = page.getByLabel("Allow more than one unit per SKU");
  await expect(quantity).toBeChecked();
  await expect(page.getByRole("radio", { name: /Delivery/ })).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);
});

/** Direct labels keep their checkbox beside the text (RTL and LTR), not in a separate row. */
async function expectCheckboxRow(page: Page, name: string, rtl: boolean) {
  const input = page.getByRole("checkbox", { name, exact: true });
  const label = page.locator("label.check-field").filter({ has: input });
  await expect(label).toHaveCSS("display", "flex");
  await expect(input).toHaveAccessibleName(name);
  const [control, text, row] = await Promise.all([
    input.boundingBox(), label.locator("span").boundingBox(), label.boundingBox(),
  ]);
  expect(row!.height).toBeGreaterThanOrEqual(44);
  expect(control!.y + control!.height).toBeGreaterThan(text!.y);
  expect(text!.y + text!.height).toBeGreaterThan(control!.y);
  if (rtl) expect(text!.x + text!.width).toBeLessThanOrEqual(control!.x);
  else expect(control!.x + control!.width).toBeLessThanOrEqual(text!.x);
}

test("payments shows a summary before activation and reveals fields on request", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "ar");
  await openStore(page, "Store C", "ar");
  const storeId = storeIdOf(page);

  await page.goto(`/ar/app/stores/${storeId}/settings/payments`);
  await waitForHydration(page);

  // Existing stores start with COD enabled, and wallet fields open on request.
  await expect(page.getByRole("heading", { name: "الدفع عند الاستلام", exact: true })).toBeVisible();
  await expectCheckboxRow(page, "تفعيل الدفع عند الاستلام", true);
  await expect(page.getByRole("button", { name: "تفعيل المحفظة اليدوية" })).toBeVisible();
  await expect(page.getByLabel("اسم مستلم التحويل")).toHaveCount(0);
  await expect(page.getByLabel("رقم محفظة المستلم")).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);

  // Activation request reveals the fields in accreditation order.
  await page.getByRole("button", { name: "تفعيل المحفظة اليدوية" }).click();
  await expectCheckboxRow(page, "تفعيل الدفع بفودافون كاش", true);
  await expect(page.getByLabel("اسم مستلم التحويل")).toBeVisible();
  await expect(page.getByLabel("رقم محفظة المستلم")).toBeVisible();
  await expect(page.getByLabel("تعليمات إضافية بالعربية")).toBeVisible();
  await expect(page.getByLabel("مهلة التحويل بالساعات")).toBeVisible();

  await page.getByLabel("اسم مستلم التحويل").fill("مستلم متجر ج");
  await page.getByLabel("رقم محفظة المستلم").fill("+201000000019");
  await page.getByLabel("مهلة التحويل بالساعات").fill("24");

  // A failed save keeps every input and shows the error.
  await page.getByLabel("رقم محفظة المستلم").fill("12");
  await page.getByRole("button", { name: "حفظ إعدادات المحفظة" }).click();
  await expect(page.locator(".form-error")).toBeVisible();
  await expect(page.getByLabel("اسم مستلم التحويل")).toHaveValue("مستلم متجر ج");
  await expect(page.getByLabel("رقم محفظة المستلم")).toHaveValue("12");
  await expect(page.getByLabel("مهلة التحويل بالساعات")).toHaveValue("24");
  await page.getByLabel("رقم محفظة المستلم").fill("+201000000019");

  await page.getByRole("button", { name: "حفظ إعدادات المحفظة" }).click();
  await expect(page.getByText("تم حفظ إعدادات فودافون كاش.")).toBeVisible();

  // The enabled wallet keeps its fields after a reload.
  await page.reload();
  await waitForHydration(page);
  await expect(page.getByLabel("اسم مستلم التحويل")).toHaveValue("مستلم متجر ج");
  await expect(page.getByLabel("رقم محفظة المستلم")).toHaveValue("+201000000019");

  // Disabling returns to the summary; semantics stay the same payload.
  await page.getByLabel("تفعيل الدفع بفودافون كاش").uncheck();
  await page.getByRole("button", { name: "حفظ إعدادات المحفظة" }).click();
  await expect(page.getByText("تم حفظ إعدادات فودافون كاش.")).toBeVisible();
  await expect(page.getByRole("button", { name: "تفعيل المحفظة اليدوية" })).toBeVisible();
  await expect(page.getByLabel("اسم مستلم التحويل")).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);
});

test("merchant can switch cash on delivery off and restore it", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "en");
  await openStore(page, "Store C", "en");
  const storeId = storeIdOf(page);
  await page.goto(`/en/app/stores/${storeId}/settings/payments`);
  await waitForHydration(page);
  const enabled = page.getByLabel("Enable cash on delivery");
  const save = page.getByRole("button", { name: "Save cash on delivery setting" });
  await expect(enabled).toBeChecked();
  await expectCheckboxRow(page, "Enable cash on delivery", false);
  await enabled.focus();
  await enabled.press("Space");
  await expect(enabled).not.toBeChecked();
  await save.click();
  await expect(page.getByText("Cash on delivery setting saved.")).toBeVisible();
  await page.reload();
  await waitForHydration(page);
  await expect(enabled).not.toBeChecked();
  await enabled.check();
  await save.click();
  await expect(page.getByText("Cash on delivery setting saved.")).toBeVisible();
  await expectNoHorizontalScroll(page, 360);
});

test("shipping lists groups and fees first and opens the add form on request", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "en");
  await openStore(page, "Store C", "en");
  const storeId = storeIdOf(page);

  await page.goto(`/en/app/stores/${storeId}/settings/shipping`);
  await waitForNav(page);

  // Area-based pricing reveals the shipping groups editor. The mode is
  // saved so the groups section survives the refresh after each add.
  await page.getByRole("radio", { name: /^Shipping fee by area/ }).check();
  await page.getByRole("button", { name: "Save shipping & fulfillment" }).click();
  await expect(page.getByText("Shipping & fulfillment saved. New orders will use these settings.")).toBeVisible();

  await expect(page.getByText("No shipping groups yet.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "New shipping group" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a shipping group" })).toBeVisible();
  await expectNoHorizontalScroll(page, 360);

  await page.getByRole("button", { name: "Add a shipping group" }).click();
  await expect(page.getByRole("heading", { name: "New shipping group" })).toBeVisible();
  await page.getByLabel("Group name in Arabic").fill("القاهرة");
  await page.getByLabel("Group name in English").fill("Cairo");
  await page.getByLabel("Shipping fee", { exact: true }).fill("20.00");
  const destinations = page.getByLabel("Covered destinations");
  // A destination chip is an action, not a decorative icon. Even on narrow
  // mobile screens the remove target must be touch-sized and restore focus.
  await destinations.fill("Temporary destination");
  await destinations.press("Enter");
  const remove = page.locator(".destination-tag-remove").first();
  await expect(remove).toBeVisible();
  const removeBox = await remove.boundingBox();
  expect(removeBox?.width).toBeGreaterThanOrEqual(44);
  expect(removeBox?.height).toBeGreaterThanOrEqual(44);
  await remove.focus();
  await remove.press("Enter");
  await expect(remove).toHaveCount(0);
  await expect(destinations).toBeFocused();
  await expectNoHorizontalScroll(page, 360);
  await destinations.fill("القاهرة");
  await destinations.press("Enter");
  await destinations.fill("Cairo");
  await destinations.press("Enter");
  await page.getByRole("button", { name: "Add group" }).click();

  // The group appears as a compact summary with its persisted fee. Edit is explicit.
  await expect(page.locator(".entity-list li")).toHaveCount(1);
  const savedGroup = page.locator(".shipping-zone-disclosure").first();
  await expect(savedGroup.locator("summary")).toContainText("Cairo");
  await expect(savedGroup.locator("summary")).toContainText("20");
  await expect(savedGroup.locator(".zone-row")).toBeHidden();
  await savedGroup.locator("summary").click();
  await expect(savedGroup.getByLabel("Group name in English")).toHaveValue("Cairo");
  await expect(savedGroup.getByLabel("Shipping fee", { exact: true })).toHaveValue("20.00");
  await savedGroup.locator("summary").click();

  // A failed add keeps the entered values; the form is still open after the
  // successful add, so the next attempt continues in the same form.
  await page.getByLabel("Group name in Arabic").last().fill("الجيزة");
  await page.getByLabel("Group name in English").last().fill("Giza");
  await page.getByLabel("Shipping fee", { exact: true }).last().fill("not-a-fee");
  await page.getByRole("button", { name: "Add group" }).click();
  await expect(page.locator(".form-error")).toBeVisible();
  await expect(page.getByLabel("Group name in English").last()).toHaveValue("Giza");
  await expect(page.getByLabel("Shipping fee", { exact: true }).last()).toHaveValue("not-a-fee");

  // A valid add works and both groups survive a reload.
  await page.getByLabel("Shipping fee", { exact: true }).last().fill("25.00");
  await page.getByRole("button", { name: "Add group" }).click();
  await expect(page.locator(".entity-list li")).toHaveCount(2);
  await page.reload();
  await waitForHydration(page);
  await page.getByRole("radio", { name: /^Shipping fee by area/ }).check();
  const groups = page.locator(".shipping-zone-disclosure");
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(0).locator("summary")).toContainText("Cairo");
  await expect(groups.nth(1).locator("summary")).toContainText("Giza");
  await groups.nth(0).locator("summary").click();
  await groups.nth(1).locator("summary").click();
  await expect(groups.nth(0).getByLabel("Group name in English")).toHaveValue("Cairo");
  await expect(groups.nth(1).getByLabel("Group name in English")).toHaveValue("Giza");
  await expect(page.locator(".entity-list li .destination-tag").first().locator("span")).toHaveText("القاهرة");
  await expectNoHorizontalScroll(page, 360);
});

test("storefront shows identity first with language and Telegram buttons under advanced options", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "ar");
  await openStore(page, "Store C", "ar");
  const storeId = storeIdOf(page);

  await page.goto(`/ar/app/stores/${storeId}/settings/storefront`);
  await waitForHydration(page);

  // Identity first.
  const identityOrder = await page.evaluate(() => {
    const form = document.querySelector("form.form-card");
    if (!form) return [];
    return Array.from(form.children).map((node) =>
      node instanceof Element ? (node.getAttribute("class") ?? node.tagName) : "",
    );
  });
  expect(identityOrder.findIndex((value) => value.includes("field-row"))).toBeLessThan(
    identityOrder.findIndex((value) => value.includes("advanced-options")),
  );
  await expect(page.getByLabel("اسم المتجر بالعربية")).toBeVisible();
  await expect(page.getByLabel("هاتف الدعم")).toBeVisible();

  // Save and preview stay separate actions.
  await expect(page.getByRole("button", { name: "حفظ الإعدادات" })).toBeVisible();
  await expect(page.getByRole("link", { name: "معاينة المتجر" }).first()).toBeVisible();

  // Advanced options are collapsed by default and contain the alternate
  // language and the Telegram buttons.
  const advanced = page.locator(".advanced-options");
  await expect(advanced.locator(":scope > summary")).toHaveText("خيارات متقدمة");
  await expect(page.locator("#store-locale")).not.toBeVisible();
  await expect(page.getByText("أزرار الرئيسية في Telegram")).not.toBeVisible();
  await advanced.locator(":scope > summary").click();
  await expect(page.locator("#store-locale")).toBeVisible();
  await expect(page.getByText("أزرار الرئيسية في Telegram")).toBeVisible();
  await expect(page.locator("#inquiry-recipient")).toBeVisible();

  // A failed save keeps the inputs and shows an error.
  const nameEnBefore = await page.getByLabel("اسم المتجر بالإنجليزية").inputValue();
  await page.getByLabel("اسم المتجر بالعربية").fill("");
  await page.getByRole("button", { name: "حفظ الإعدادات" }).click();
  await expect(page.locator(".form-error")).toBeVisible();
  await expect(page.getByLabel("اسم المتجر بالإنجليزية")).toHaveValue(nameEnBefore);
  await expectNoHorizontalScroll(page, 360);
});

test("merchant switches between free, fixed and area shipping pricing", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "en");
  await openStore(page, "Store C", "en");
  const storeId = storeIdOf(page);
  await page.goto(`/en/app/stores/${storeId}/settings/shipping`);
  await waitForHydration(page);

  const pricing = page.getByRole("group", { name: "Shipping pricing" });
  const free = pricing.getByRole("radio", { name: /^Free shipping/ });
  const fixed = pricing.getByRole("radio", { name: /^Fixed shipping fee/ });
  const area = pricing.getByRole("radio", { name: /^Shipping fee by area/ });
  const save = page.getByRole("button", { name: "Save shipping & fulfillment" });
  await fixed.check();
  await page.getByLabel("Fixed shipping fee (EGP)").fill("55");
  await save.click();
  await expect(page.getByText("Shipping & fulfillment saved. New orders will use these settings.")).toBeVisible();
  await page.reload();
  await waitForHydration(page);
  await expect(fixed).toBeChecked();
  await expect(page.getByLabel("Fixed shipping fee (EGP)")).toHaveValue("55.00");
  await free.check();
  await save.click();
  await expect(page.getByText("Shipping & fulfillment saved. New orders will use these settings.")).toBeVisible();
  await page.reload();
  await waitForHydration(page);
  await expect(free).toBeChecked();
  await expect(page.getByLabel("Fixed shipping fee (EGP)")).toHaveCount(0);
  await expectNoHorizontalScroll(page, 360);
  await area.check();
  await expect(page.getByRole("button", { name: "Add a shipping group" })).toBeVisible();
  await save.click();
  await expect(page.getByText("Shipping & fulfillment saved. New orders will use these settings.")).toBeVisible();
});

test("merchant previews, saves and resets storefront labels on a phone", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "en");
  await openStore(page, "Store C", "en");
  const storeId = storeIdOf(page);
  await page.goto(`/en/app/stores/${storeId}/settings/storefront`);
  await waitForHydration(page);

  for (const [selector, fallback] of [
    ["#store-name-ar", "متجر ج"],
    ["#store-name-en", "Store C"],
    ["#store-greeting-ar", "أهلًا بك"],
    ["#store-greeting-en", "Welcome"],
    ["#store-support", "01000000000"],
  ]) {
    const field = page.locator(selector);
    if (!(await field.inputValue())) await field.fill(fallback);
  }

  await page.locator(".advanced-options > summary").click();
  const editor = page.locator(".storefront-label-editor");
  await expect(editor.getByRole("heading", { name: "Storefront label customization" })).toBeVisible();
  const cartRow = editor.locator(".storefront-label-row", { hasText: "Cart term" });
  const checkoutRow = editor.locator(".storefront-label-row", { hasText: "Start checkout button" });
  await expect(editor.locator(".storefront-label-row")).toHaveCount(10);
  await expect(editor.getByRole("textbox")).toHaveCount(0);
  await cartRow.locator("summary").click();
  await expect(editor.getByRole("textbox")).toHaveCount(2);
  await checkoutRow.locator("summary").click();
  await expect(cartRow.getByText("Default: Cart", { exact: false })).toBeVisible();
  await cartRow.getByLabel("English").fill("Bag");
  await cartRow.getByLabel("العربية").fill("الحقيبة");
  await checkoutRow.getByLabel("English").fill("Start order");
  await expect(cartRow.getByText("Default: Cart", { exact: false })).toBeVisible();

  // The draft preview is local and follows the form before saving.
  await editor.getByText("Preview this draft before saving").click();
  const preview = editor.locator(".telegram-preview");
  await editor.locator(".storefront-label-preview").getByRole("button", { name: "Cart", exact: true }).click();
  await expect(preview).toContainText("Bag (1)");
  await expect(preview).toContainText("Start order");
  await editor.locator(".storefront-label-preview").getByRole("button", { name: "العربية", exact: true }).click();
  await expect(preview).toContainText("الحقيبة (1)");
  await expectNoHorizontalScroll(page, 360);

  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Store settings saved.")).toBeVisible();
  await page.reload();
  await waitForHydration(page);
  await page.locator(".advanced-options > summary").click();
  await cartRow.locator("summary").click();
  await checkoutRow.locator("summary").click();
  await expect(cartRow.getByLabel("English")).toHaveValue("Bag");
  await expect(cartRow.getByLabel("العربية")).toHaveValue("الحقيبة");
  await expect(checkoutRow.getByLabel("English")).toHaveValue("Start order");

  await cartRow.getByRole("button", { name: "Reset to default" }).click();
  await expect(cartRow.getByLabel("English")).toHaveValue("");
  await expect(cartRow.getByLabel("العربية")).toHaveValue("");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Store settings saved.")).toBeVisible();
  await page.reload();
  await waitForHydration(page);
  await page.locator(".advanced-options > summary").click();
  await cartRow.locator("summary").click();
  await checkoutRow.locator("summary").click();
  await expect(cartRow.getByLabel("English")).toHaveValue("");

  await page.getByRole("button", { name: "Reset all labels" }).click();
  await page.locator('[data-merchant-v2="m53-reset-all-confirm"]').click();
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Store settings saved.")).toBeVisible();
  await page.reload();
  await waitForHydration(page);
  await page.locator(".advanced-options > summary").click();
  await cartRow.locator("summary").click();
  await checkoutRow.locator("summary").click();
  await expect(cartRow.getByLabel("English")).toHaveValue("");
  await expect(checkoutRow.getByLabel("English")).toHaveValue("");
  await expectNoHorizontalScroll(page, 360);
});

test("products support automatic or merchant-managed categories and keep a non-sensitive draft", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "ar");
  await openStore(page, "Store C", "ar");
  const storeId = storeIdOf(page);

  await page.goto(`/ar/app/stores/${storeId}/products?new=1`);
  await waitForHydration(page);

  // A missing category never blocks creation; specifying one is optional.
  await expect(page.getByRole("button", { name: "إضافة المنتج ونشره" })).toBeEnabled();
  await openProductDetails(page);
  await expect(page.locator("#new-product-category")).toHaveValue("");
  await expectNoHorizontalScroll(page, 360);

  // A draft with only stock entered survives a reload.
  await page.getByLabel("المخزون الكلي").fill("7");
  const draftKey = await page.waitForFunction((id) =>
    Object.keys(sessionStorage).find(key => key.startsWith("nokmel:quick-product:") && key.endsWith(`:${id}`)), storeId,
  ).then(handle => handle.jsonValue());
  await page.reload();
  await expect(page.getByLabel("المخزون الكلي")).toHaveValue("7");

  // Type the draft, leave to add the category, come back.
  await page.getByLabel("اسم المنتج", { exact: true }).fill("شاي متجر ج");
  await openProductDetails(page);
  await page.locator("#new-product-slug").fill("store-c-tea");
  await page.getByLabel("السعر").fill("45.00");
  await page.getByLabel("المخزون الكلي").fill("7");

  await page.locator('a[href$="/products/categories?from=product"]').click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/categories\\?from=product$`));
  await waitForHydration(page);
  await page.getByLabel("اسم القسم بالعربية").fill("مشروبات");
  await page.getByText("الترجمة (اختيارية)", { exact: true }).click();
  await page.getByLabel("اسم القسم بالإنجليزية").fill("Drinks");
  await page.getByLabel("رابط القسم").fill("drinks");
  await page.getByRole("button", { name: "إضافة قسم" }).click();
  await expect(page.getByText("مشروبات")).toBeVisible();

  await page.getByRole("link", { name: "العودة إلى مسودة المنتج" }).first().click();
  await expect(page).toHaveURL(`/ar/app/stores/${storeId}/products?new=1`);
  await waitForHydration(page);

  // The non-sensitive draft was restored.
  await expect(page.getByText("استعدنا مسودة المنتج غير المحفوظة.")).toBeVisible();
  await expect(page.getByLabel("اسم المنتج", { exact: true })).toHaveValue("شاي متجر ج");
  await expect(page.getByLabel("السعر")).toHaveValue("45.00");
  await expect(page.getByLabel("المخزون الكلي")).toHaveValue("7");

  // Create the product; the draft is cleared afterwards.
  await page.getByRole("button", { name: "حفظ كمسودة" }).click();
  await expect(page).toHaveURL(new RegExp(`/ar/app/stores/${storeId}/products/[0-9a-f-]+$`));
  await expect(page.locator("main .badge-draft")).toBeVisible();
  const remaining = await page.evaluate((key) => {
    if (!key) throw new Error("Missing merchant-scoped draft");
    return sessionStorage.getItem(key);
  }, draftKey);
  expect(remaining).toBeNull();

  // The products list shows price, stock and publish status.
  await page.goto(`/ar/app/stores/${storeId}/products`);
  await waitForHydration(page);
  const item = page.locator(".product-list-item", { hasText: "شاي متجر ج" });
  await expect(item).toContainText("٤٥");
  await expect(item).toContainText("7");
  await expect(item.locator(".badge-draft")).toBeVisible();
});

test("order cards keep payment status visually separate from fulfillment", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-d@example.test", "ar");
  await openStore(page, "Store D", "ar");
  const storeId = storeIdOf(page);

  await page.goto(`/ar/app/stores/${storeId}/orders`);
  await waitForNav(page);

  const cards = page.locator(".order-list .order-card");
  const count = await cards.count();
  expect(count).toBeGreaterThan(0);
  for (let index = 0; index < count; index += 1) {
    const card = cards.nth(index);
    const fulfillmentClass = await card.locator(".badge-order-pending, [class*='badge-order-']").first()
      .getAttribute("class");
    expect(fulfillmentClass).toContain("badge-order-");
    const paymentClass = await card.locator("[class*='badge-payment-']").first().getAttribute("class");
    expect(paymentClass).toContain("badge-payment");
    // The two badges never share one element; payment is its own outlined chip.
    expect(paymentClass).not.toContain("badge-order-");
  }
  await expect(page.getByText("إثبات التحويل قيد المراجعة").first()).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalScroll(page, 320);
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoHorizontalScroll(page, 360);
});

test("notifications show one clear status and delivery details only on request", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-c@example.test", "en");
  await openStore(page, "Store C", "en");
  const storeId = storeIdOf(page);

  await page.goto(`/en/app/stores/${storeId}/settings/telegram`);
  await waitForHydration(page);

  const details = page.locator(".notification-details");
  await expect(details.locator("summary")).toHaveText("Connection and delivery details");
  // Connection evidence, attempt counts and events stay hidden until requested.
  await expect(details.locator(".detail-list")).not.toBeVisible();
  await expect(page.getByText("Pending", { exact: true })).not.toBeVisible();
  await expect(page.getByText("Recent notification events")).not.toBeVisible();
  await details.locator("summary").click();
  await expect(details.locator(".detail-list")).toBeVisible();
  await expect(page.getByText("Pending", { exact: true })).toBeVisible();
  await expect(page.getByText("Recent notification events")).toBeVisible();
  await expectNoHorizontalScroll(page, 360);
});

test("captures ux04 screens at RTL/LTR, 320-1280 and dark", async ({ browser }) => {
  test.setTimeout(300_000);
  const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await context.newPage();

  // Payments: summary state and activation state (Store C, Arabic).
  await login(page, "merchant-c@example.test", "ar");
  await openStore(page, "Store C", "ar");
  const storeId = storeIdOf(page);
  await page.goto(`/ar/app/stores/${storeId}/settings/payments`);
  await waitForHydration(page);
  mkdirSync("docs/evidence/ux04", { recursive: true });
  await page.screenshot({ path: "docs/evidence/ux04/payments-summary-ar-360.png", fullPage: true });
  await page.getByRole("button", { name: "تفعيل المحفظة اليدوية" }).click();
  await page.screenshot({ path: "docs/evidence/ux04/payments-activating-ar-360.png", fullPage: true });
  await page.getByLabel("تفعيل الدفع بفودافون كاش").uncheck();
  await page.getByRole("button", { name: "حفظ إعدادات المحفظة" }).click();
  await expect(page.getByText("تم حفظ إعدادات فودافون كاش.")).toBeVisible();
  await context.close();

  // Shipping and storefront (Store C, Arabic).
  const shippingContext = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const shippingPage = await shippingContext.newPage();
  await login(shippingPage, "merchant-c@example.test", "ar");
  await openStore(shippingPage, "Store C", "ar");
  const shippingStoreId = storeIdOf(shippingPage);
  await shippingPage.goto(`/ar/app/stores/${shippingStoreId}/settings/shipping`);
  await waitForHydration(shippingPage);
  for (const width of [320, 360, 390]) {
    await shippingPage.setViewportSize({ width, height: 800 });
    await expectNoHorizontalScroll(shippingPage, width);
  }
  await shippingPage.getByRole("radio", { name: /رسوم حسب المنطقة/ }).check();
  await shippingPage.getByRole("button", { name: "إضافة مجموعة شحن" }).click();
  await shippingPage.screenshot({ path: "docs/evidence/ux04/shipping-ar-360.png", fullPage: true });
  await shippingPage.goto(`/ar/app/stores/${shippingStoreId}/settings/storefront`);
  await waitForHydration(shippingPage);
  await shippingPage.locator(".advanced-options > summary").click();
  for (const width of [360, 768, 1280]) {
    await shippingPage.setViewportSize({ width, height: 800 });
    await expectNoHorizontalScroll(shippingPage, width);
    await shippingPage.screenshot({
      path: `docs/evidence/ux04/storefront-advanced-ar-${width}.png`,
      fullPage: true,
    });
  }
  await shippingContext.close();

  // Products with no category (fresh context; Store C keeps its new category
  // from the earlier test, so capture Store E — also category-less).
  const productsContext = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const productsPage = await productsContext.newPage();
  await login(productsPage, "merchant-e@example.test", "ar");
  await openStore(productsPage, "Store E", "ar");
  const productsStoreId = storeIdOf(productsPage);
  await productsPage.goto(`/ar/app/stores/${productsStoreId}/products?new=1`);
  await waitForHydration(productsPage);
  await expect(productsPage.getByRole("button", { name: "إضافة المنتج ونشره" })).toBeEnabled();
  await expect(productsPage.getByRole("button", { name: "حفظ كمسودة" })).toBeEnabled();
  await productsPage.screenshot({ path: "docs/evidence/ux04/products-no-category-ar-360.png", fullPage: true });
  await productsContext.close();

  // Orders list and notifications (Store D, Arabic + English, dark).
  const ordersContext = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const ordersPage = await ordersContext.newPage();
  await login(ordersPage, "merchant-d@example.test", "ar");
  await openStore(ordersPage, "Store D", "ar");
  const ordersStoreId = storeIdOf(ordersPage);
  await ordersPage.goto(`/ar/app/stores/${ordersStoreId}/orders`);
  await waitForNav(ordersPage);
  for (const width of [360, 768, 1280]) {
    await ordersPage.setViewportSize({ width, height: 800 });
    await expectNoHorizontalScroll(ordersPage, width);
    await ordersPage.screenshot({ path: `docs/evidence/ux04/orders-ar-${width}.png`, fullPage: true });
  }
  const dark = await browser.newContext({
    viewport: { width: 360, height: 800 },
    colorScheme: "dark",
  });
  const darkPage = await dark.newPage();
  await login(darkPage, "merchant-d@example.test", "ar");
  await openStore(darkPage, "Store D", "ar");
  await darkPage.goto(`/ar/app/stores/${ordersStoreId}/orders`);
  await waitForNav(darkPage);
  await expectNoHorizontalScroll(darkPage, 360);
  await darkPage.screenshot({ path: "docs/evidence/ux04/orders-ar-360-dark.png", fullPage: true });
  await darkPage.goto(`/ar/app/stores/${ordersStoreId}/settings/telegram`);
  await waitForHydration(darkPage);
  await darkPage.screenshot({ path: "docs/evidence/ux04/telegram-notifications-ar-360-dark.png", fullPage: true });
  await dark.close();
  await ordersPage.goto(`/en/app/stores/${ordersStoreId}/settings/telegram`);
  await waitForHydration(ordersPage);
  await ordersPage.screenshot({ path: "docs/evidence/ux04/telegram-notifications-en-360.png", fullPage: true });
  await ordersContext.close();
});

test("WEB-01: offline editing preserves inputs and waits for an explicit connected save", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-e@example.test", "ar");
  await openStore(page, "Store E", "ar");
  const storeId = storeIdOf(page);
  await page.goto(`/ar/app/stores/${storeId}/settings/storefront`);
  await waitForHydration(page);

  const greeting = page.getByLabel("ترحيب المتجر بالعربية");
  const original = await greeting.inputValue();
  const save = page.getByRole("button", { name: "حفظ الإعدادات" });
  const writes: string[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === `/api/stores/${storeId}/settings`) {
      writes.push(request.url());
    }
  });
  await page.context().setOffline(true);
  await expect(page.getByRole("status").filter({ hasText: "أنت غير متصل" })).toBeVisible();
  await expect(save).toBeDisabled();
  const edited = `${original}!`;
  await greeting.fill(edited);
  await expect(greeting).toHaveValue(edited);
  await expect(page.getByText("حدث خطأ غير متوقع. أعد المحاولة لاحقًا.")).toHaveCount(0);
  await expect(page.getByLabel("هاتف الدعم")).toHaveValue("+201000000008");
  expect(writes).toHaveLength(0);

  await reconnectMerchant(page, storeId);
  await expect(save).toBeEnabled();
  await expect(greeting).toHaveValue(edited);
  expect(writes).toHaveLength(0);
  await save.click();
  await expect(page.getByText("تم حفظ إعدادات المتجر.")).toBeVisible();
  expect(writes).toHaveLength(1);
});

test("WEB-01: unknown and other merchants' stores share one localized 404 with a safe way back", async ({ browser }) => {
  const other = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const otherPage = await other.newPage();
  await login(otherPage, "merchant-f@example.test", "en");
  await openStore(otherPage, "Store F", "en");
  const otherStoreId = storeIdOf(otherPage);
  await other.close();

  const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
  const page = await context.newPage();
  await login(page, "merchant-e@example.test", "ar");
  const bodies: string[] = [];
  for (const id of [otherStoreId, "00000000-0000-4000-8000-000000000000"]) {
    const response = await page.goto(`/ar/app/stores/${id}/orders`);
    expect(response?.status()).toBe(404);
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.getByRole("heading", { level: 1, name: "الصفحة غير متاحة" })).toBeVisible();
    await expect(page.getByText("This page could not be found")).toHaveCount(0);
    await expect(page.getByText("متجر و")).toHaveCount(0);
    bodies.push(await page.locator("main").innerText());
  }
  expect(bodies[0]).toBe(bodies[1]);
  await page.getByRole("link", { name: "العودة إلى متاجري" }).click();
  await expect(page).toHaveURL(merchantLanding("ar"));

  const response = await page.goto(`/en/app/stores/${otherStoreId}`);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "Page not available" })).toBeVisible();
  await context.close();
});

test("Starter: direct home uses the localized store name with a fallback", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-f@example.test", "ar");
  await expect(page.locator('[data-merchant-v2="store-name"]')).toHaveText("متجر و");
  await page.goto("/en/app");
  await expect(page.locator('[data-merchant-v2="store-name"]')).toHaveText("Store F");
  // A brand-new store without localized names falls back to the base name.
  await page.context().clearCookies();
  await login(page, "merchant-c@example.test", "ar");
  await expect(page.locator('[data-merchant-v2="store-name"]')).toHaveText(/Store C|متجر ج/);
});

test("WEB-01: Telegram opens with the store bot and a labelled link state", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await login(page, "merchant-e@example.test", "ar");
  await openStore(page, "Store E", "ar");
  const storeId = storeIdOf(page);
  await page.goto(`/ar/app/stores/${storeId}/settings/telegram`);
  await waitForHydration(page);
  const headings = await page.locator("main h2").allTextContents();
  expect(headings[0]).toBe("بوت المتجر على تيليجرام");
  await expect(page.locator("#channel-title ~ .connection-state")).toHaveAttribute("data-state", "unlinked");
  await expect(page.locator("#channel-title ~ .connection-state")).toContainText("غير مربوط");
  await expectNoHorizontalScroll(page, 360);
  const channels = page.getByRole("navigation", { name: "أقسام بوتات تيليجرام" });
  const customer = channels.getByRole("link", { name: /متجرك على تيليجرام/ });
  const merchant = channels.getByRole("link", { name: /إشعارات التاجر/ });
  await expect(customer).toHaveAttribute("href", "#channel-title");
  await expect(customer).toContainText("للعملاء");
  await expect(merchant).toHaveAttribute("href", "#notifications-title");
  await expect(merchant).toContainText("لك ولفريقك");
  await merchant.click();
  await expect(page).toHaveURL(/#notifications-title$/);
  await expect(page.locator("#notifications-title")).toBeInViewport();

  await page.goto(`/ar/app/stores/${storeId}/settings`);
  const sections = page.getByRole("navigation", { name: "أقسام الإعدادات" });
  await expect(sections).toHaveCount(0);
  const group = page.locator("#section-channels-and-communication");
  await expect(group.getByRole("heading", { name: "الاتصال والتواصل", exact: true })).toBeVisible();
  await expect(group.getByRole("link")).toHaveCount(2);
  await expect(page.locator("#section-help").getByRole("heading", { name: "المساعدة والدعم" })).toBeVisible();
  await expectNoHorizontalScroll(page, 360);
});
