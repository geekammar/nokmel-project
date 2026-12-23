import { describe, expect, it } from "vitest";
import { previewAvailability } from "../../src/app/[locale]/app/stores/[storeId]/preview/availability";

describe("previewAvailability", () => {
  it("keeps an available product in stock", () => {
    expect(previewAvailability({ inStock: true, saleEnabled: true })).toBe("stock");
  });

  it("labels a sale-paused product as not for sale even with positive stock", () => {
    expect(previewAvailability({ inStock: false, saleEnabled: false })).toBe("notForSale");
  });

  it("labels a sale-enabled product without tracked stock as out of stock", () => {
    expect(previewAvailability({ inStock: false, saleEnabled: true })).toBe("outOfStock");
  });

  it("falls back to out of stock when the sale flag is absent", () => {
    expect(previewAvailability({ inStock: false })).toBe("outOfStock");
  });

  it("never reports not for sale for an in-stock item", () => {
    expect(previewAvailability({ inStock: true, saleEnabled: false })).toBe("stock");
  });
});
