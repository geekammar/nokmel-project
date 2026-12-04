import { expect, it } from "vitest";
import { renderChannelView } from "../../src/modules/channels/render-telegram";
import { renderRichView } from "../../src/modules/channels/render-rich";

it("escapes merchant text and photo URLs in the Rich product card", () => {
  const rich = renderRichView({
    kind: "photo",
    photoUrl: "https://nokmel.test/image?a=1&b=2",
    caption: "Tea <b>\n\nA & B",
    keyboard: [],
  }, "en");
  expect(rich).toContain('src="https://nokmel.test/image?a=1&amp;b=2"');
  expect(rich).toContain("<h1>Tea &lt;b&gt;</h1><p>A &amp; B</p>");
});

it("keeps the Native product price and availability in the Rich product card", () => {
  const native = renderChannelView(
    {
      kind: "product",
      product: {
        id: "11111111-1111-4111-8111-111111111111",
        skuId: "44444444-4444-4444-8444-444444444444",
        slug: "tea",
        name: "Tea",
        description: "Fresh tea",
        category: {
          id: "22222222-2222-4222-8222-222222222222",
          slug: "drinks",
          name: "Drinks",
        },
        priceMinor: 12_500,
        inStock: true,
        imageMediaId: null,
      },
      cartQuantity: 2,
      cartCount: 2,
    },
    { locale: "en", revision: 4, appOrigin: "https://nokmel.test" },
  );
  expect(native.kind).toBe("text");
  if (native.kind !== "text") throw new Error("Expected a text product card.");

  const rich = renderRichView(native, "en");
  expect(rich).toContain("<h1>Tea</h1>");
  expect(rich).toContain("125.00 EGP");
  expect(rich).toContain("In stock");
  expect(rich).toContain("In cart (2)");
  expect(rich).not.toContain("undefined");
});

it("keeps the Native review totals, payment state and customer lines in Rich", () => {
  const native = renderChannelView(
    {
      kind: "checkout",
      step: "review",
      items: [],
      subtotalMinor: 25_000,
      shippingFeeMinor: 2_500,
      totalMinor: 27_500,
      currency: "EGP",
      customerName: "Buyer",
      customerPhone: "01000000000",
      addressText: "Cairo",
      zoneId: "33333333-3333-4333-8333-333333333333",
      zoneName: "Cairo",
      paymentMethod: "cod",
      paymentMethods: ["cod"],
      zones: [],
      quote: {
        id: "44444444-4444-4444-8444-444444444444",
        version: 2,
        checkoutKey: "A".repeat(24),
        paymentMethod: "cod",
        paymentRecipientName: null,
        paymentRecipientPhone: null,
        paymentInstructions: null,
        paymentExpiresAt: null,
        customerName: "Buyer",
        customerPhone: "01000000000",
        addressText: "Cairo",
        zoneName: "Cairo",
        shippingFeeMinor: 2_500,
        subtotalMinor: 25_000,
        totalMinor: 27_500,
        currency: "EGP",
        lines: [
          {
            skuId: "55555555-5555-4555-8555-555555555555",
            name: "Tea",
            unitPriceMinor: 12_500,
            quantity: 2,
            lineTotalMinor: 25_000,
          },
        ],
      },
    },
    { locale: "en", revision: 5, appOrigin: "https://nokmel.test" },
  );
  expect(native.kind).toBe("text");
  if (native.kind !== "text") throw new Error("Expected a text review.");

  const rich = renderRichView(native, "en");
  expect(rich).toContain("<h1>Review your order before confirming</h1>");
  expect(rich).toContain("Tea × 2 — 250.00 EGP");
  expect(rich).toContain("Subtotal: 250.00 EGP");
  expect(rich).toContain("Shipping: 25.00 EGP");
  expect(rich).toContain("Total: 275.00 EGP");
  expect(rich).toContain("Cash on delivery — pending");
  expect(rich).toContain("Name: Buyer");
  expect(rich).toContain("Phone: 01000000000");
});
