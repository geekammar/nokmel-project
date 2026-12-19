import { expect, type Page } from "@playwright/test";

/** Reveal a real optional form control via the visible native disclosure. */
export async function openProductDetails(page: Page, form: "new" | "edit" = "new") {
  const slug = form === "new" ? "#new-product-slug" : "#product-slug";
  const details = page.locator("details").filter({ has: page.locator(slug) });
  if (await details.getAttribute("open") === null) {
    await details.locator(":scope > summary").click();
  }
  await expect(page.locator(slug)).toBeVisible();
}
