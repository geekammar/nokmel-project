import { channelBotCopy, formatChannelPrice } from "./copy";
import { productAvailability } from "./render-telegram";
import type { ChannelProductView } from "./view-models";

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (character) => escapes[character]);
}

export function renderRichProduct(
  view: ChannelProductView,
  locale: "ar" | "en",
  media: { count: number; missing: boolean },
): string {
  const { product, cartQuantity } = view;
  const copy = channelBotCopy[locale];
  const inStock = product.inStock && product.availableQuantity !== 0;
  const availability = productAvailability({ ...product, inStock }, locale);
  const status = cartQuantity > 0 ? [availability, copy.inCart(cartQuantity)] : [availability];
  const description = product.description.trim().split(/\n\s*\n/)
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replaceAll("\n", "<br>")}</p>`)
    .join("");
  const image = media.count > 1
    ? `<tg-slideshow>${Array.from({ length: media.count }, (_, index) =>
        `<img src="tg://photo?id=gallery${index}"/>`).join("")}</tg-slideshow>`
    : media.count === 1 ? '<figure><img src="tg://photo?id=storefront"/></figure>' : "";
  const missing = media.missing
    ? `<p>${locale === "ar" ? "بعض الصور غير متاحة." : "Some images are unavailable."}</p>`
    : "";

  return [
    `<h1>${escapeHtml(product.name)}</h1>`,
    `<h2>${escapeHtml(formatChannelPrice(product.priceMinor, locale))}</h2>`,
    `<p>${status.map(escapeHtml).join("<br>")}</p>`,
    image,
    missing,
    description,
  ].join("");
}
