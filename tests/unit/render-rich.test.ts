import { quantityWidgetCaption } from "../../src/modules/channels/quantity-widget";
import { expect, it } from "vitest";
import { renderRichProduct } from "../../src/modules/channels/render-rich";
import { renderChannelView } from "../../src/modules/channels/render-telegram";
import type { ChannelProductView } from "../../src/modules/channels/view-models";

const product: ChannelProductView = {
  kind: "product",
  product: {
    id: "11111111-1111-4111-8111-111111111111",
    skuId: "44444444-4444-4444-8444-444444444444",
    slug: "tea",
    name: "Tea <b>",
    description: "Fresh & strong\nServe warm\n\nSecond paragraph.",
    category: { id: "22222222-2222-4222-8222-222222222222", slug: "drinks", name: "Drinks" },
    priceMinor: 12_500,
    inStock: true,
    imageMediaId: null,
  },
  cartQuantity: 2,
  cartCount: 5,
};

it("renders product, formatted price and stock before the escaped summary", () => {
  const html = renderRichProduct(product, "en", { count: 0, missing: false });
  expect(html).toBe(
    "<h1>Tea &lt;b&gt;</h1><h2>🏷️ \u2066125 EGP\u2069</h2><p>In stock</p>" +
    "<p>Fresh &amp; strong Serve warm Second paragraph.</p><hr/><p>✅ In your cart: 2</p>",
  );
});

it("summarizes long Arabic copy and offers the full description in Classic", () => {
  const description = `السطر الأول\n${"وصف ".repeat(230)}آخر سطر`;
  const arabic = { ...product, product: { ...product.product, name: "شاي", description, availableQuantity: 0 } };
  const html = renderRichProduct(arabic, "ar", { count: 1, missing: true });
  expect(html).toContain("<h1>شاي</h1><h2>🏷️ \u2066125 ج.م\u2069</h2><p>غير متوفر");
  expect(html).toContain('<figure><img src="tg://photo?id=storefront"/></figure>');
  expect(html).toContain("بعض الصور غير متاحة.");
  expect(html).not.toContain("آخر سطر");
  expect(html).toContain("…</p>");

  const input = { locale: "ar", revision: 5, appOrigin: "https://nokmel.test" } as const;
  const { keyboard } = renderChannelView(arabic, input);
  expect(keyboard.flat()).toContainEqual(expect.objectContaining({ callbackData: "g:5" }));
  expect(keyboard.flat()).toContainEqual(expect.objectContaining({ callbackData: "pd:5" }));
  expect(keyboard.flat().map(({ text }) => text)).not.toContain("أضف قطعة +");
  expect(renderChannelView(arabic, { ...input, productDetails: true })).toMatchObject({
    kind: "text",
    text: expect.stringContaining(description),
  });
});

it("keeps untracked products in stock while enforcing one unit in Classic and Smart", () => {
  const untracked: ChannelProductView = {
    ...product,
    product: {
      ...product.product,
      inStock: true,
      availableQuantity: 99,
      saleEnabled: true,
    },
    cartQuantity: 1,
    maxUnitsPerSku: 1,
  };
  const smart = renderRichProduct(untracked, "en", { count: 0, missing: false });
  expect(smart).toContain("<p>In stock</p>");
  expect(smart).not.toContain("Out of stock");

  const { keyboard } = renderChannelView(untracked, {
    locale: "en",
    revision: 8,
    appOrigin: "https://nokmel.test",
  });
  const labels = keyboard.flat().map(({ text }) => text);
  expect(labels).not.toContain("Add one +");
  expect(labels.some((label) => label.includes("Remove from cart"))).toBe(true);
});

it("references each gallery attachment in order and keeps a text-only empty fallback", () => {
  const html = renderRichProduct(product, "en", { count: 2, missing: false });
  expect(html).toContain('<tg-slideshow><img src="tg://photo?id=gallery0"/><img src="tg://photo?id=gallery1"/></tg-slideshow>');
  const missing = renderRichProduct(product, "en", { count: 0, missing: true });
  expect(missing).toContain("Some images are unavailable.");
  expect(missing).not.toContain("<img");
});

it("marks original-language product text, without changing HTML escaping or multilingual legacy titles", () => {
  const original = { ...product, product: { ...product.product, name: "شاي <", nameLocale: "ar" as const,
    description: "Fresh tea", descriptionLocale: "en" as const } };
  expect(renderRichProduct(original, "en", { count: 0, missing: false })).toContain("<h1>شاي &lt; (Arabic)</h1>");
  expect(renderRichProduct(original, "ar", { count: 0, missing: false })).toContain("Fresh tea (بالإنجليزية)");
  expect(quantityWidgetCaption(original.product, "en")).toContain("شاي < (Arabic)");
  const shown = renderChannelView(original, { locale: "en", revision: 1, appOrigin: "https://nokmel.test" });
  expect(shown).toMatchObject({ kind: "text", text: expect.stringContaining("شاي < (Arabic)") });
});
