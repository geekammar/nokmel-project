import { expect, test } from "vitest";
import type { BuyerCatalogItem } from "../../src/modules/catalog";
import {
  decodeQuantityRequest,
  quantityWidgetCaption,
  renderQuantityWidget,
} from "../../src/modules/channels/quantity-widget";

const product: BuyerCatalogItem = {
  id: "11111111-1111-4111-8111-111111111111",
  skuId: "44444444-4444-4444-8444-444444444444",
  slug: "tea",
  name: "Tea <b>",
  description: "Fresh tea",
  category: {
    id: "22222222-2222-4222-8222-222222222222",
    slug: "drinks",
    name: "Drinks",
  },
  priceMinor: 12_500,
  inStock: true,
  imageMediaId: null,
};

test("decodes only bounded absolute quantity requests", () => {
  expect(decodeQuantityRequest("set:12:12500:3")).toEqual({
    revision: 12,
    priceMinor: 12_500,
    quantity: 3,
  });
  expect(decodeQuantityRequest("set:12:12500:0")).toBeNull();
  expect(decodeQuantityRequest("set:12:12500:100")).toBeNull();
  expect(decodeQuantityRequest("set:12:12500:3:extra")).toBeNull();
  expect(decodeQuantityRequest("inc:12:12500:3")).toBeNull();
});

test("renders a widget-safe quantity stepper without form controls", () => {
  const html = renderQuantityWidget(product, "en", 7, 2);

  expect(html).toContain('<html lang="en" dir="ltr">');
  expect(html).toContain("Tea &lt;b&gt;");
  expect(html).toContain('id="minus"');
  expect(html).toContain('id="plus"');
  expect(html).toContain('id="quantity" aria-live="polite">2</span>');
  expect(html).toContain("125.00");
  expect(html).toContain("set:7:12500:");
  expect(html).not.toMatch(/<(input|select|textarea)\b/i);
  expect(html).toContain("var(--tg-theme-button-color");
  expect(html).not.toContain("#123d78");
  expect(Buffer.byteLength(html, "utf8")).toBeLessThan(32_768);
});

test("renders Arabic direction and a fallback caption with the live price", () => {
  const html = renderQuantityWidget(product, "ar", 3, 0);
  expect(html).toContain('<html lang="ar" dir="rtl">');
  expect(html).toContain("سعر القطعة");
  expect(html).toContain("أضف للسلة");
  expect(quantityWidgetCaption(product, "ar")).toBe("Tea <b> — 125.00 ج.م");
  expect(quantityWidgetCaption(product, "en")).toBe("Tea <b> — 125.00 EGP");
});
