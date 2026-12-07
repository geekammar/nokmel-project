import { expect, test } from "vitest";
import type { BuyerCatalogItem } from "../../src/modules/catalog";
import {
  isMisleadingCheckoutStartLabel,
  normalizeStorefrontLabelOverrides,
  resolveStorefrontLabels,
  StorefrontLabelValidationError,
  storefrontLabelRegistry,
} from "../../src/shared/storefront-labels";
import { renderChannelView } from "../../src/modules/channels/render-telegram";
import { renderRichProduct } from "../../src/modules/channels/render-rich";
import { renderQuantityWidget } from "../../src/modules/channels/quantity-widget";
import { conversationPrompt } from "../../src/modules/channels/conversations/relay-copy";

const product: BuyerCatalogItem = {
  id: "11111111-1111-4111-8111-111111111111",
  skuId: "44444444-4444-4444-8444-444444444444",
  slug: "tea",
  name: "Tea",
  description: "Fresh tea",
  category: { id: "22222222-2222-4222-8222-222222222222", slug: "drinks", name: "Drinks" },
  priceMinor: 12_500,
  inStock: true,
  imageMediaId: null,
};

test("resolves each store and language independently and falls back for blanks", () => {
  const first = {
    ar: { cart: "الحقيبة", checkoutStart: "ابدأ الطلب" },
    en: { cart: "Bag" },
  };
  expect(resolveStorefrontLabels(first, "ar")).toMatchObject({
    cart: "الحقيبة",
    checkoutStart: "ابدأ الطلب",
    addToCart: "أضف إلى السلة",
  });
  expect(resolveStorefrontLabels(first, "en")).toMatchObject({
    cart: "Bag",
    checkoutStart: storefrontLabelRegistry.checkoutStart.en,
    addToCart: storefrontLabelRegistry.addToCart.en,
  });
  expect(resolveStorefrontLabels({ ar: { cart: "   " }, en: { cart: "" } }, "ar").cart)
    .toBe(storefrontLabelRegistry.cart.ar);
  expect(resolveStorefrontLabels({ ar: { cart: "  سلة  الهدايا " } }, "ar").cart)
    .toBe("سلة الهدايا");
  expect(resolveStorefrontLabels({ ar: { cart: "س".repeat(41) } }, "ar").cart)
    .toBe(storefrontLabelRegistry.cart.ar);
  expect(resolveStorefrontLabels({ ar: { checkoutStart: "تم الدفع" } }, "ar").checkoutStart)
    .toBe(storefrontLabelRegistry.checkoutStart.ar);
  expect(resolveStorefrontLabels({ ar: { cart: "سلة Tea 2026" } }, "ar").cart)
    .toBe("سلة Tea 2026");
  const longest = "B".repeat(40);
  const home = renderChannelView({
    kind: "home",
    storeName: "Store",
    greeting: "",
    coverMediaId: null,
    cartCount: 12,
    hiddenEntries: [],
    categories: [],
    hasOffers: false,
    hasMoreCategories: false,
    categoryLayout: "grouped",
    contactUsername: null,
    storefrontOrder: ["products", "cart", "offers", "categories", "contact", "search", "orders", "locale"],
  }, {
    locale: "en",
    revision: 2,
    appOrigin: "https://nokmel.test",
    labels: resolveStorefrontLabels({ en: { cart: longest } }, "en"),
  });
  const cartButton = home.keyboard.flat().find(({ callbackData }) => callbackData === "g:2");
  expect(cartButton?.text.length).toBeLessThanOrEqual(40);
  expect(cartButton?.callbackData).toBe("g:2");
});

test("normalizes only approved overrides and treats markup as plain text", () => {
  expect(normalizeStorefrontLabelOverrides({
    ar: { cart: "  الحقيبة ", offers: "العروض", addToCart: "<b>أضف</b>" },
    en: { orders: "Orders" },
  })).toEqual({
    ar: { cart: "الحقيبة", addToCart: "<b>أضف</b>" },
    en: { orders: "Orders" },
  });
  expect(normalizeStorefrontLabelOverrides({ ar: { cart: "   " } })).toEqual({});
  expect(() => normalizeStorefrontLabelOverrides({ ar: { home: "الرئيسية" } }))
    .toThrow(StorefrontLabelValidationError);
  expect(() => normalizeStorefrontLabelOverrides({ fr: { cart: "Panier" } }))
    .toThrow(StorefrontLabelValidationError);
  expect(() => normalizeStorefrontLabelOverrides({ ar: { cart: 3 } }))
    .toThrow(StorefrontLabelValidationError);
  expect(() => normalizeStorefrontLabelOverrides({ ar: { cart: "Cart\u202Eevil" } }))
    .toThrow(StorefrontLabelValidationError);
  expect(() => normalizeStorefrontLabelOverrides({ en: { checkoutStart: "Payment complete" } }))
    .toThrow(StorefrontLabelValidationError);
  expect(isMisleadingCheckoutStartLabel("Free order")).toBe(true);
  expect(isMisleadingCheckoutStartLabel("Continue securely")).toBe(false);
});

test("uses resolved labels on home, product, cart and orders without changing callbacks", () => {
  const labels = resolveStorefrontLabels({
    ar: {
      browse: "تصفح الكورسات",
      categories: "المسارات",
      search: "ابحث عن كورس",
      offers: "عروض الأسبوع",
      cart: "الحقيبة",
      addToCart: "ضع في الحقيبة",
      productDetails: "اقرأ الوصف كاملًا",
      orders: "مشترياتي",
      askSeller: "راسل البائع",
      checkoutStart: "ابدأ الشراء",
    },
  }, "ar");
  const input = { locale: "ar" as const, revision: 7, appOrigin: "https://nokmel.test", labels };

  const home = renderChannelView({
    kind: "home",
    storeName: "متجر",
    greeting: "أهلًا",
    coverMediaId: null,
    cartCount: 2,
    hiddenEntries: [],
    categories: [],
    hasOffers: true,
    hasMoreCategories: false,
    categoryLayout: "grouped",
    contactUsername: null,
    storefrontOrder: ["products", "cart", "offers", "categories", "contact", "search", "orders", "locale"],
  }, input);
  const homeTexts = home.keyboard.flat().map(({ text }) => text);
  expect(homeTexts).toEqual(expect.arrayContaining([
    "🛍️ تصفح الكورسات",
    "🛒 الحقيبة (2)",
    "🏷️ عروض الأسبوع",
    "📦 مشترياتي",
    "🔍 ابحث عن كورس",
    "🌐 اللغات",
  ]));
  expect(home.keyboard.flat().find(({ text }) => text.includes("تصفح"))?.callbackData).toBe("b:7");

  const productView = renderChannelView({
    kind: "product",
    product: { ...product, description: "وصف طويل ".repeat(40) },
    cartQuantity: 0,
    cartCount: 0,
    imageMediaIds: [],
  }, input);
  const productTexts = productView.keyboard.flat().map(({ text }) => text);
  expect(productTexts).toEqual(expect.arrayContaining([
    "🛒 ضع في الحقيبة",
    "🛒 عرض الحقيبة (0)",
    "اقرأ الوصف كاملًا",
    "💬 راسل البائع",
  ]));
  expect(productView.keyboard.flat().find(({ text }) => text.includes("راسل"))?.callbackData).toBe("a:7");
  expect(productView.keyboard.flat().find(({ text }) => text.includes("ضع في"))?.style).toBe("success");

  const cart = renderChannelView({
    kind: "cart",
    items: [{
      skuId: product.skuId,
      productId: product.id,
      name: "Tea",
      unitPriceMinor: 12_500,
      quantity: 1,
      lineTotalMinor: 12_500,
      availableQuantity: null,
    }],
    subtotalMinor: 12_500,
    shippingFeeMinor: 0,
    currency: "EGP",
  }, input);
  expect(cart.kind).toBe("text");
  if (cart.kind === "text") expect(cart.text).toContain("【 🛒 الحقيبة (1) 】");
  expect(cart.keyboard.flat()).toEqual(expect.arrayContaining([
    { text: "✅ ابدأ الشراء", callbackData: "o:7", style: "success" },
    { text: "تعديل الحقيبة", callbackData: "ge:7" },
  ]));

  const orders = renderChannelView({
    kind: "orders",
    items: [],
    hasPrevious: false,
    hasNext: false,
  }, input);
  expect(orders.kind).toBe("text");
  if (orders.kind === "text") expect(orders.text).toContain("【 📦 مشترياتي 】");
  expect(orders.keyboard.flat()).toContainEqual({ text: "🏠 الرئيسية", callbackData: "h:7" });
});

test("hiding optional home entries keeps products and the cart purchase path visible", () => {
  const labels = resolveStorefrontLabels({ en: { cart: "Bag" } }, "en");
  const home = renderChannelView({
    kind: "home",
    storeName: "Store",
    greeting: "",
    coverMediaId: null,
    cartCount: 1,
    hiddenEntries: ["offers", "categories", "contact", "search"],
    categories: [],
    hasOffers: true,
    hasMoreCategories: false,
    categoryLayout: "grouped",
    contactUsername: "ExampleOwner",
    storefrontOrder: ["products", "cart", "offers", "categories", "contact", "search", "orders", "locale"],
  }, { locale: "en", revision: 3, appOrigin: "https://nokmel.test", labels });
  const texts = home.keyboard.flat().map(({ text }) => text);
  expect(texts).toEqual(expect.arrayContaining(["🛍️ All products", "🛒 Bag (1)", "📦 My orders", "🌐 Languages"]));
  expect(texts).not.toEqual(expect.arrayContaining(["🏷️ Offers", "🗂️ Categories", "💬 Contact us", "🔍 Search"]));
  expect(home.keyboard.flat().find(({ text }) => text.includes("Bag"))?.callbackData).toBe("g:3");
});

test("escapes custom labels in Rich HTML, widgets and inquiry prompts", () => {
  const labels = resolveStorefrontLabels({ en: { cart: "<b>Bag</b>", addToCart: "Put <script>alert(1)</script>" } }, "en");
  const html = renderRichProduct({
    kind: "product", product, cartQuantity: 2, cartCount: 2,
  }, "en", { count: 0, missing: false }, labels);
  expect(html).toContain("✅ In &lt;b&gt;Bag&lt;/b&gt;: 2");
  expect(html).not.toContain("<b>Bag</b>");

  const widget = renderQuantityWidget(product, "en", 3, 0, labels);
  expect(widget).toContain("Put &lt;script&gt;alert(1)&lt;/script&gt;");
  expect(widget).not.toContain("<script>alert(1)</script>");

  const prompt = conversationPrompt("en", "buyer", "product", "Tea", false, "<b>Ask</b>");
  expect(prompt.text).toContain("【 💬 <b>Ask</b> 】");
  expect(prompt.entities).toEqual([{ type: "bold", offset: 0, length: 17 }]);
  expect(prompt.keyboard.flat()[0]).toEqual({ text: "↩ Cancel and return to product", callbackData: "cv:c" });
});

test("rejects controls before collapsing whitespace", () => {
  expect(() => normalizeStorefrontLabelOverrides({ en: { cart: "Gift\nBag" } }))
    .toThrow(StorefrontLabelValidationError);
  expect(resolveStorefrontLabels({ en: { cart: "Gift\nBag" } }, "en").cart).toBe("Cart");
});
