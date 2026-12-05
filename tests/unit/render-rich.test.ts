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
    "<p>Fresh &amp; strong Serve warm Second paragraph.</p><hr/><p>✅ In your cart: 2<br>Product total: \u2066250 EGP\u2069</p><hr/>",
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
  expect(keyboard.flat().map(({ text }) => text)).not.toContain("زيادة إلى 3");
  expect(renderChannelView(arabic, { ...input, productDetails: true })).toMatchObject({
    kind: "text",
    text: expect.stringContaining(description),
  });
});

it("references each gallery attachment in order and keeps a text-only empty fallback", () => {
  const html = renderRichProduct(product, "en", { count: 2, missing: false });
  expect(html).toContain('<tg-slideshow><img src="tg://photo?id=gallery0"/><img src="tg://photo?id=gallery1"/></tg-slideshow>');
  const missing = renderRichProduct(product, "en", { count: 0, missing: true });
  expect(missing).toContain("Some images are unavailable.");
  expect(missing).not.toContain("<img");
});
