import { describe, expect, test } from "vitest";
import type { BuyerCatalogItem } from "../../src/modules/catalog";
import { renderRichProduct } from "../../src/modules/channels/render-rich";
import { ordersLinkText, renderChannelView } from "../../src/modules/channels/render-telegram";

const product: BuyerCatalogItem = {
  id: "11111111-1111-4111-8111-111111111111",
  skuId: "44444444-4444-4444-8444-444444444444",
  slug: "tea",
  name: "Tea",
  description: "Fresh tea ".repeat(40),
  category: { id: "22222222-2222-4222-8222-222222222222", slug: "drinks", name: "Drinks" },
  priceMinor: 12_500,
  inStock: true,
  imageMediaId: "33333333-3333-4333-8333-333333333333",
};

const labels = {
  ar: {
    browse: "قائمة الطعام",
    categories: "أقسام المتجر",
    search: "ابحث عن طبق",
    offers: "عروض اليوم",
    productDetails: "بطاقة الصنف",
    fullDescription: "المزيد عن الصنف",
    cart: "صينية الطلب",
    addToCart: "أضف إلى الصينية",
    orders: "طلبات الطاولة",
    askSeller: "اسأل الشيف",
    checkoutStart: "ابدأ إتمام الطلب",
  },
  en: {
    browse: "Food menu",
    categories: "Menu sections",
    search: "Find a dish",
    offers: "Today's offers",
    productDetails: "Item details",
    fullDescription: "More about this item",
    cart: "Order tray",
    addToCart: "Add to order tray",
    orders: "Table orders",
    askSeller: "Ask the chef",
    checkoutStart: "Start checkout",
  },
} as const;

const base = { revision: 7, appOrigin: "https://nokmel.test" } as const;

function home(overrides?: typeof labels) {
  return renderChannelView({
    kind: "home",
    storeName: "Nokmel Cafe",
    greeting: "Welcome",
    coverMediaId: null,
    cartCount: 2,
    hiddenEntries: ["offers"],
    categories: [{ id: product.category.id, name: "Drinks" }],
    categoryLayout: "grouped",
    storefrontOrder: ["products", "cart", "offers", "categories", "contact", "search", "orders", "locale"],
  }, { ...base, locale: "ar", storefrontLabelOverrides: overrides });
}

describe("storefront label rendering contract", () => {
  test("uses custom home menu labels without changing callback identities", () => {
    const baseline = home();
    const custom = home(labels);
    if (baseline.kind !== "text" || custom.kind !== "text") throw new Error("Expected text home.");
    expect(custom.keyboard.flat().map(({ callbackData }) => callbackData))
      .toEqual(baseline.keyboard.flat().map(({ callbackData }) => callbackData));
    const texts = custom.keyboard.flat().map(({ text }) => text);
    expect(texts).toContain("🛍️ قائمة الطعام");
    expect(texts).toContain("🛒 صينية الطلب (2)");
    expect(texts).toContain("🗂️ أقسام المتجر");
    expect(texts).toContain("🔍 ابحث عن طبق");
    expect(texts).toContain("📦 طلبات الطاولة");
    expect(texts).not.toContain("🏷️ عروض اليوم");
    expect(custom.keyboard.flat().some(({ callbackData }) => callbackData === "g:7")).toBe(true);
  });

  test("uses product labels and keeps callbacks and prices unchanged", () => {
    const view = { kind: "product" as const, product, cartQuantity: 0, cartCount: 0 };
    const baseline = renderChannelView(view, { ...base, locale: "en" });
    const custom = renderChannelView(view, { ...base, locale: "en", storefrontLabelOverrides: labels });
    if (baseline.kind !== "photo" || custom.kind !== "photo") throw new Error("Expected photo product.");
    expect(custom.keyboard.flat().map(({ callbackData }) => callbackData))
      .toEqual(baseline.keyboard.flat().map(({ callbackData }) => callbackData));
    expect(custom.caption).toContain("125 EGP");
    expect(custom.keyboard.flat().map(({ text }) => text)).toEqual(expect.arrayContaining([
      "🛒 Add to order tray",
      "🛒 View Order tray (0)",
      "More about this item",
      "💬 Ask the chef",
    ]));
    const details = renderChannelView(view, {
      ...base, locale: "en", productDetails: true, storefrontLabelOverrides: labels,
    });
    if (details.kind !== "text") throw new Error("Expected text product details.");
    expect(details.text).toContain("Item details");
  });

  test("applies the cart term to the cart title, editor and checkout start only", () => {
    const view = {
      kind: "cart" as const,
      items: [{
        skuId: product.skuId, productId: product.id, name: "Tea", unitPriceMinor: 12_500,
        quantity: 2, lineTotalMinor: 25_000, availableQuantity: null,
      }],
      subtotalMinor: 25_000,
      currency: "EGP" as const,
    };
    const baseline = renderChannelView(view, { ...base, locale: "ar" });
    const custom = renderChannelView(view, { ...base, locale: "ar", storefrontLabelOverrides: labels });
    if (baseline.kind !== "text" || custom.kind !== "text") throw new Error("Expected text cart.");
    expect(custom.text).toContain("صينية الطلب (2)");
    expect(custom.keyboard.flat().map(({ callbackData }) => callbackData))
      .toEqual(baseline.keyboard.flat().map(({ callbackData }) => callbackData));
    expect(custom.keyboard.flat().some(({ text }) => text.includes("ابدأ إتمام الطلب"))).toBe(true);
    expect(custom.keyboard.flat().map(({ text }) => text)).toContain("تعديل صينية الطلب");
    expect(ordersLinkText("ar", labels)).toBe("عرض طلبات الطاولة");

    const baselineEdited = renderChannelView({ ...view, editor: { skuId: product.skuId } }, {
      ...base, locale: "ar",
    });
    const edited = renderChannelView({ ...view, editor: { skuId: product.skuId } }, {
      ...base, locale: "ar", storefrontLabelOverrides: labels,
    });
    if (baselineEdited.kind !== "text" || edited.kind !== "text") {
      throw new Error("Expected text cart editor.");
    }
    expect(edited.text).toContain("تعديل صينية الطلب");
    expect(edited.keyboard.flat().map(({ callbackData }) => callbackData))
      .toEqual(baselineEdited.keyboard.flat().map(({ callbackData }) => callbackData));
  });

  test("keeps orders and receipt links consistent when the merchant renames them", () => {
    const view = {
      kind: "orders" as const,
      items: [],
      hasPrevious: false,
      hasNext: false,
    };
    const custom = renderChannelView(view, { ...base, locale: "en", storefrontLabelOverrides: labels });
    if (custom.kind !== "text") throw new Error("Expected text orders.");
    expect(custom.text).toContain("Table orders");
    expect(ordersLinkText("en", labels)).toBe("View Table orders");
  });

  test("escapes markup in the smart rich card and does not affect amounts", () => {
    const html = renderRichProduct(
      { kind: "product", product, cartQuantity: 1, cartCount: 1 },
      "en",
      { count: 1, missing: false, cartLabel: "<b>Basket</b>" },
    );
    expect(html).toContain("&lt;b&gt;Basket&lt;/b&gt;");
    expect(html).not.toContain("<b>Basket</b>");
    expect(html).toContain("125 EGP");
  });

  test("keeps Telegram buttons inside their limit without leaking direction controls", () => {
    const longLabel = "A".repeat(39);
    const custom = renderChannelView({
      kind: "home", storeName: "Store", greeting: "", coverMediaId: null, cartCount: 0,
      hiddenEntries: [], categories: [], storefrontOrder: ["products", "cart", "offers", "categories", "contact", "search", "orders", "locale"],
    }, { ...base, locale: "ar", storefrontLabelOverrides: { ar: { browse: longLabel } } });
    if (custom.kind !== "text") throw new Error("Expected text home.");
    for (const button of custom.keyboard.flat()) {
      expect(button.text.length).toBeLessThanOrEqual(40);
      expect(button.text).not.toMatch(/[\u2066\u2067\u2068]/u);
    }
  });

  test("isolates an opposite-script label in Telegram buttons", () => {
    const custom = renderChannelView({
      kind: "home", storeName: "Store", greeting: "", coverMediaId: null, cartCount: 0,
      hiddenEntries: [], categories: [], storefrontOrder: ["products", "cart", "offers", "categories", "contact", "search", "orders", "locale"],
    }, { ...base, locale: "ar", storefrontLabelOverrides: { ar: { browse: "Food menu" } } });
    if (custom.kind !== "text") throw new Error("Expected text home.");
    expect(custom.keyboard.flat().some(({ text }) => text.includes("\u2066Food menu\u2069"))).toBe(true);
  });
});
