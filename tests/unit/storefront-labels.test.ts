import { describe, expect, test } from "vitest";
import {
  hasStorefrontLabelOverride,
  isolateStorefrontLabel,
  normalizeStorefrontLabelOverrides,
  resolveStorefrontLabels,
  storefrontLabelMaxLength,
  storefrontLabelRegistry,
  StorefrontLabelValidationError,
} from "../../src/shared/storefront-labels";

describe("storefront semantic label registry", () => {
  test("resolves each language independently and falls back to Nokmel defaults", () => {
    const overrides = {
      ar: { browse: "قائمة الطعام", cart: "صينية الطلبات" },
      en: { browse: "Food menu" },
    } as const;
    const ar = resolveStorefrontLabels(overrides, "ar");
    const en = resolveStorefrontLabels(overrides, "en");
    expect(ar.browse).toBe("قائمة الطعام");
    expect(ar.cart).toBe("صينية الطلبات");
    expect(en.browse).toBe("Food menu");
    expect(en.cart).toBe("Cart");
    expect(ar.search).toBe(storefrontLabelRegistry.search.ar);
    expect(en.search).toBe(storefrontLabelRegistry.search.en);
  });

  test("blank, whitespace-only and default values do not create overrides", () => {
    const normalized = normalizeStorefrontLabelOverrides({
      ar: { browse: "   ", categories: "   ", search: storefrontLabelRegistry.search.ar },
      en: { browse: " Food menu ", cart: "" },
    });
    expect(normalized).toEqual({ en: { browse: "Food menu" } });
    const labels = resolveStorefrontLabels({ ar: { browse: "  " }, en: { cart: " " } }, "ar");
    expect(labels.browse).toBe(storefrontLabelRegistry.browse.ar);
    expect(labels.cart).toBe(storefrontLabelRegistry.cart.ar);
  });

  test("detects only effective overrides", () => {
    expect(hasStorefrontLabelOverride({ ar: { browse: "قائمة الطعام" } }, "ar", "browse")).toBe(true);
    expect(hasStorefrontLabelOverride({ ar: { browse: "  " } }, "ar", "browse")).toBe(false);
    expect(hasStorefrontLabelOverride({ ar: { browse: storefrontLabelRegistry.browse.ar } }, "ar", "browse")).toBe(false);
  });

  test("rejects unknown languages, unknown keys and unsafe shapes", () => {
    for (const value of [
      { fr: { browse: "Menus" } },
      { ar: { newestProducts: "Newest" } },
      { ar: ["Food menu"] },
      null,
      "Food menu",
    ]) {
      expect(() => normalizeStorefrontLabelOverrides(value)).toThrow(StorefrontLabelValidationError);
    }
  });

  test("rejects overlong, control, bidi and misleading purchase-start text", () => {
    const cases: Array<[unknown, string]> = [
      [{ ar: { browse: "x".repeat(storefrontLabelMaxLength + 1) } }, "text"],
      [{ en: { browse: "Food\u202Emenu" } }, "text"],
      [{ en: { browse: "Food\nmenu" } }, "text"],
      [{ en: { checkoutStart: "Free checkout" } }, "financial"],
      [{ ar: { checkoutStart: "الدفع عند الاستلام" } }, "financial"],
      [{ en: { addToCart: "Add free item" } }, "financial"],
    ];
    for (const [value, reason] of cases) {
      expect(() => normalizeStorefrontLabelOverrides(value)).toThrow(expect.objectContaining({ reason }));
    }
  });

  test("accepts mixed Arabic, Latin, Unicode, emoji and markup as plain text", () => {
    const normalized = normalizeStorefrontLabelOverrides({
      ar: { browse: "قائمة الطعام 🍽️ <b>Food</b>" },
      en: { askSeller: "اسأل البائع · Ask seller" },
    });
    expect(normalized).toEqual({
      ar: { browse: "قائمة الطعام 🍽️ <b>Food</b>" },
      en: { askSeller: "اسأل البائع · Ask seller" },
    });
    expect(resolveStorefrontLabels(normalized, "ar").browse).toContain("<b>Food</b>");
  });

  test("isolates the opposite script without changing pure defaults", () => {
    expect(isolateStorefrontLabel("Food menu", "ar")).toBe("\u2066Food menu\u2069");
    expect(isolateStorefrontLabel("قائمة الطعام", "en")).toBe("\u2067قائمة الطعام\u2069");
    expect(isolateStorefrontLabel("Food menu", "en")).toBe("Food menu");
    expect(isolateStorefrontLabel("قائمة الطعام", "ar")).toBe("قائمة الطعام");
    expect(isolateStorefrontLabel("Food قائمة", "ar")).toBe("\u2068Food قائمة\u2069");
  });

  test("ignores corrupt stored values instead of trusting JSONB contents", () => {
    const labels = resolveStorefrontLabels({
      ar: {
        browse: "x".repeat(100),
        cart: "Food\u202Ecart",
        orders: "طلباتي",
      },
    } as never, "ar");
    expect(labels.browse).toBe(storefrontLabelRegistry.browse.ar);
    expect(labels.cart).toBe(storefrontLabelRegistry.cart.ar);
    expect(labels.orders).toBe(storefrontLabelRegistry.orders.ar);
  });
});
