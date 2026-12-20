import { displayAuthoredText } from "@/shared/product-name-snapshot";
import { resolveStorefrontLabels, type ResolvedStorefrontLabels } from "@/shared/storefront-labels";
import { formatProductPrice } from "./copy";
import { productAvailability, productDescriptionPreview, productCartStatus } from "./render-telegram";
import type { ChannelProductView } from "./view-models";

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (character) => escapes[character]);
}

export function renderRichProduct(
  view: ChannelProductView,
  locale: "ar" | "en",
  media: { count: number; missing: boolean },
  labels: ResolvedStorefrontLabels = resolveStorefrontLabels(undefined, locale),
): string {
  const { product, cartQuantity } = view;
  const inStock = product.inStock && product.availableQuantity !== 0;
  const availability = productAvailability({ ...product, inStock }, locale);
  const cart = productCartStatus(cartQuantity, locale, labels);
  const preview = productDescriptionPreview(product.description);
  const image = media.count > 1
    ? `<tg-slideshow>${Array.from({ length: media.count }, (_, index) =>
        `<img src="tg://photo?id=gallery${index}"/>`).join("")}</tg-slideshow>`
    : media.count === 1 ? '<figure><img src="tg://photo?id=storefront"/></figure>' : "";
  const missing = media.missing
    ? `<p>${locale === "ar" ? "بعض الصور غير متاحة." : "Some images are unavailable."}</p>`
    : "";

  return [
    `<h1>${escapeHtml(displayAuthoredText(product.name, product.nameLocale, locale))}</h1>`,
    `<h2>${escapeHtml(formatProductPrice(product.priceMinor, locale))}</h2>`,
    `<p>${escapeHtml(availability)}</p>`,
    image,
    missing,
    preview ? `<p>${escapeHtml(displayAuthoredText(preview, product.descriptionLocale, locale))}</p>` : "",
    cart ? `<hr/><p>${escapeHtml(cart)}</p>` : "",
  ].join("");
}
