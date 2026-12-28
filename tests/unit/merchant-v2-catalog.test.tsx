import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { merchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import {
  CategoryManagerView,
  ProductArchiveSheet,
  ProductCreateView,
  ProductEditView,
  ProductListView,
  ProductPreviewSheet,
  evaluatePublishEligibility,
  evaluateSavedBuyerFacts,
  productAvailabilityOf,
} from "@/ui/merchant-v2/catalog";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/ar/app/stores/store-1/products",
}));

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
    React.createElement("a", { href, ...props }, children),
}));

const sampleProduct = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "arabic-coffee",
  nameAr: "قهوة عربية",
  nameEn: "Arabic coffee",
  nameLocale: "ar" as const,
  status: "published" as const,
  categoryNameAr: "المشروبات",
  categoryNameEn: "Drinks",
  categoryEnabled: true,
  saleEnabled: true,
  priceMinor: 12500,
  onHand: 7,
  imageMediaId: null,
};

const sampleEditable = {
  id: sampleProduct.id,
  categoryId: "22222222-2222-4222-8222-222222222222",
  name: "قهوة عربية",
  description: "تحميص متوسط",
  nameLocale: "ar" as const,
  descriptionLocale: "ar" as const,
  nameAr: "قهوة عربية",
  nameEn: "Arabic coffee",
  slug: "arabic-coffee",
  descriptionAr: "تحميص متوسط",
  descriptionEn: "تحميص متوسط",
  priceMinor: 12500,
  onHand: 7,
  saleEnabled: true,
  featuredOffer: false,
  imageMediaId: null,
  imageMediaIds: [],
  status: "draft" as const,
  revision: 2,
};

const sampleCategories = [
  { id: "22222222-2222-4222-8222-222222222222", slug: "drinks", nameAr: "المشروبات", nameEn: "Drinks", enabled: true, revision: 0 },
  { id: "33333333-3333-4333-8333-333333333333", slug: "sweets", nameAr: "حلويات", nameEn: "Sweets", enabled: false, revision: 1 },
];

describe("Merchant v2 Catalog CSS & token hygiene", () => {
  test("uses only --mv2-* semantic tokens with zero CDN or Stitch sample references", () => {
    const css = readFileSync(resolve(process.cwd(), "src/ui/merchant-v2/catalog/catalog.module.css"), "utf8");
    expect(css).toContain("--mv2-surface");
    expect(css).toContain("--mv2-focus");
    expect(css).toContain("--mv2-touch-min");
    expect(css).not.toMatch(/https?:\/\//i);
    expect(css).not.toMatch(/fonts\.googleapis|tailwind|cdn\./i);
    expect(css).not.toContain("روح وريحان");
  });
});

describe("Merchant v2 Catalog availability & reservation matrix", () => {
  test("separates onHand, active reservations, availableQuantity, saleEnabled, category, publish and store intake", () => {
    // Stock without reservations
    expect(
      evaluateSavedBuyerFacts({
        status: "published", categoryEnabled: true, saleEnabled: true, storeStatus: "active",
        trackingEnabled: true, onHand: 5, reservedQuantity: 0, availableQuantity: 5,
      }),
    ).toEqual({ visibleInCatalog: true, orderReadiness: "ready", availability: "available" });

    // Partially reserved
    expect(
      evaluateSavedBuyerFacts({
        status: "published", categoryEnabled: true, saleEnabled: true, storeStatus: "active",
        trackingEnabled: true, onHand: 5, reservedQuantity: 2, availableQuantity: 3,
      }),
    ).toEqual({ visibleInCatalog: true, orderReadiness: "ready", availability: "available" });

    // Fully reserved (onHand=5, reserved=5, available=0) — MUST NOT be ready!
    expect(
      evaluateSavedBuyerFacts({
        status: "published", categoryEnabled: true, saleEnabled: true, storeStatus: "active",
        trackingEnabled: true, onHand: 5, reservedQuantity: 5, availableQuantity: 0,
      }),
    ).toEqual({ visibleInCatalog: true, orderReadiness: "not_ready", availability: "fullyReserved" });

    // Out of stock (onHand=0)
    expect(
      evaluateSavedBuyerFacts({
        status: "published", categoryEnabled: true, saleEnabled: true, storeStatus: "active",
        trackingEnabled: true, onHand: 0, reservedQuantity: 0, availableQuantity: 0,
      }),
    ).toEqual({ visibleInCatalog: true, orderReadiness: "not_ready", availability: "outOfStock" });

    // Reservations unknown (e.g. M17 list view) — NEVER claim ready from onHand alone!
    expect(
      evaluateSavedBuyerFacts({
        status: "published", categoryEnabled: true, saleEnabled: true, storeStatus: "active",
        trackingEnabled: true, onHand: 5, reservedQuantity: null, availableQuantity: null,
      }),
    ).toEqual({ visibleInCatalog: true, orderReadiness: "unverified", availability: "listed" });

    // Inventory tracking disabled
    expect(
      evaluateSavedBuyerFacts({
        status: "published", categoryEnabled: true, saleEnabled: true, storeStatus: "active",
        trackingEnabled: false, onHand: 0, reservedQuantity: null, availableQuantity: null,
      }),
    ).toEqual({ visibleInCatalog: true, orderReadiness: "ready", availability: "available" });

    // Draft / Archived / Category disabled / Sale disabled
    expect(
      evaluateSavedBuyerFacts({
        status: "draft", categoryEnabled: true, saleEnabled: true, storeStatus: "active",
        trackingEnabled: true, onHand: 5, availableQuantity: 5,
      }).visibleInCatalog,
    ).toBe(false);
    expect(
      evaluateSavedBuyerFacts({
        status: "archived", categoryEnabled: true, saleEnabled: true, storeStatus: "active",
        trackingEnabled: true, onHand: 5, availableQuantity: 5,
      }).visibleInCatalog,
    ).toBe(false);
    expect(
      evaluateSavedBuyerFacts({
        status: "published", categoryEnabled: false, saleEnabled: true, storeStatus: "active",
        trackingEnabled: true, onHand: 5, availableQuantity: 5,
      }),
    ).toEqual({ visibleInCatalog: false, orderReadiness: "not_ready", availability: "categoryDisabled" });
    expect(
      evaluateSavedBuyerFacts({
        status: "published", categoryEnabled: true, saleEnabled: false, storeStatus: "active",
        trackingEnabled: true, onHand: 5, availableQuantity: 5,
      }),
    ).toEqual({ visibleInCatalog: true, orderReadiness: "not_ready", availability: "notForSale" });

    // Store active / paused / suspended / draft
    for (const storeStatus of ["paused", "suspended", "draft"] as const) {
      expect(
        evaluateSavedBuyerFacts({
          status: "published", categoryEnabled: true, saleEnabled: true, storeStatus,
          trackingEnabled: true, onHand: 5, availableQuantity: 5,
        }).orderReadiness,
      ).toBe("not_ready");
    }

    // Legacy classifier helper without reservation count
    expect(productAvailabilityOf({ status: "published", categoryEnabled: true, saleEnabled: true, onHand: 5 }, true)).toBe("listed");
    expect(productAvailabilityOf({ status: "published", categoryEnabled: true, saleEnabled: true, onHand: 5, availableQuantity: 0 }, true)).toBe("fullyReserved");
    expect(productAvailabilityOf({ status: "published", categoryEnabled: true, saleEnabled: true, onHand: 0 }, true)).toBe("outOfStock");
    expect(productAvailabilityOf({ status: "published", categoryEnabled: true, saleEnabled: true, onHand: 0 }, false)).toBe("available");
  });

  test("unifies M20 & M25 publish eligibility including republish from archived and all disabled reasons", () => {
    const base = {
      status: "draft" as const,
      readOnly: false,
      online: true,
      pending: false,
      hasRecovery: false,
      dirty: false,
      galleryBlocked: false,
      categoryEnabled: true,
    };
    expect(evaluatePublishEligibility(base)).toEqual({ canShow: true, disabled: false, reason: null, isRepublish: false });
    expect(evaluatePublishEligibility({ ...base, status: "archived" })).toEqual({ canShow: true, disabled: false, reason: null, isRepublish: true });
    expect(evaluatePublishEligibility({ ...base, status: "published" }).canShow).toBe(false);
    expect(evaluatePublishEligibility({ ...base, readOnly: true })).toMatchObject({ canShow: false, reason: "readOnly" });
    expect(evaluatePublishEligibility({ ...base, pending: true })).toMatchObject({ disabled: true, reason: "pending" });
    expect(evaluatePublishEligibility({ ...base, hasRecovery: true })).toMatchObject({ disabled: true, reason: "recovery" });
    expect(evaluatePublishEligibility({ ...base, online: false })).toMatchObject({ disabled: true, reason: "offline" });
    expect(evaluatePublishEligibility({ ...base, dirty: true })).toMatchObject({ disabled: true, reason: "dirty" });
    expect(evaluatePublishEligibility({ ...base, galleryBlocked: true })).toMatchObject({ disabled: true, reason: "galleryBlocked" });
    expect(evaluatePublishEligibility({ ...base, categoryEnabled: false })).toMatchObject({ disabled: true, reason: "categoryDisabled" });
  });
});

describe("Merchant v2 Catalog M17–M26 views", () => {
  test("M17: labels total onHand honestly and avoids asserting live availability without reservations", () => {
    const trackedHtml = renderToStaticMarkup(
      <ProductListView
        locale="ar"
        productsHref="/ar/app/stores/s1/products"
        createHref="/ar/app/stores/s1/products?new=1"
        categoriesHref="/ar/app/stores/s1/products/categories"
        categoriesLabel={catalogCopy.ar.categories.title}
        nextLabel={catalogCopy.ar.common.next}
        listContext={{ search: "" }}
        products={[sampleProduct, { ...sampleProduct, id: "p2", status: "draft", onHand: 0 }]}
        nextCursor="cursor-abc"
        copy={catalogCopy.ar.products}
        v2Copy={merchantV2CatalogCopy.ar}
        labels={catalogCopy.ar.labels}
        currency="EGP"
        trackingEnabled
        readOnly={false}
        suspended={false}
      />,
    );
    expect(trackedHtml).toContain("data-merchant-v2=\"m17-products-list\"");
    expect(trackedHtml).toContain("badge-published");
    expect(trackedHtml).toContain("badge-draft");
    expect(trackedHtml).toContain(merchantV2CatalogCopy.ar.listedForSaleHint);
    expect(trackedHtml).toContain(merchantV2CatalogCopy.ar.totalOnHandLabel);
    expect(trackedHtml).not.toContain(catalogCopy.ar.products.availability.available);
    expect(trackedHtml).toContain("rel=\"next\"");
  });

  test("M18: distinguishes empty catalog from empty search/filter results", () => {
    const emptyCatalog = renderToStaticMarkup(
      <ProductListView
        locale="ar"
        productsHref="/ar/app/stores/s1/products"
        createHref="/ar/app/stores/s1/products?new=1"
        categoriesHref="/ar/app/stores/s1/products/categories"
        categoriesLabel={catalogCopy.ar.categories.title}
        nextLabel={catalogCopy.ar.common.next}
        listContext={{ search: "" }}
        products={[]}
        nextCursor={null}
        copy={catalogCopy.ar.products}
        v2Copy={merchantV2CatalogCopy.ar}
        labels={catalogCopy.ar.labels}
        currency="EGP"
        trackingEnabled
        readOnly={false}
        suspended={false}
      />,
    );
    expect(emptyCatalog).toContain(merchantV2CatalogCopy.ar.emptyCatalogTitle);
    expect(emptyCatalog).toContain(merchantV2CatalogCopy.ar.emptyCatalogCta);
    expect(emptyCatalog).not.toContain(merchantV2CatalogCopy.ar.emptySearchTitle);

    const emptySearch = renderToStaticMarkup(
      <ProductListView
        locale="en"
        productsHref="/en/app/stores/s1/products"
        createHref="/en/app/stores/s1/products?new=1"
        categoriesHref="/en/app/stores/s1/products/categories"
        categoriesLabel={catalogCopy.en.categories.title}
        nextLabel={catalogCopy.en.common.next}
        listContext={{ search: "missing" }}
        products={[]}
        nextCursor={null}
        copy={catalogCopy.en.products}
        v2Copy={merchantV2CatalogCopy.en}
        labels={catalogCopy.en.labels}
        currency="EGP"
        trackingEnabled
        readOnly={false}
        suspended={false}
      />,
    );
    expect(emptySearch).toContain(merchantV2CatalogCopy.en.emptySearchTitle);
    expect(emptySearch).toContain(merchantV2CatalogCopy.en.clearFilters.replace("&", "&amp;"));
    expect(emptySearch).not.toContain(merchantV2CatalogCopy.en.emptyCatalogCta);
  });

  test("M19: quick product form uses single canonical name, optional image hint, and hides stock when tracking is off", () => {
    const html = renderToStaticMarkup(
      <ProductCreateView
        listContext={{ search: "" }}
        storeId="s1"
        userId="u1"
        locale="en"
        categories={sampleCategories}
        csrf="csrf-1"
        currency="EGP"
        copy={catalogCopy.en.products}
        v2Copy={merchantV2CatalogCopy.en}
        visibilityCopy={catalogCopy.en.product}
        common={catalogCopy.en.common}
        categoryCopy={catalogCopy.en.categories}
        labels={catalogCopy.en.labels}
        errors={identityCopy.en.errors}
        disabled={false}
        mediaAvailable
        trackingEnabled={false}
        primaryLocale="ar"
      />,
    );
    expect(html).toContain("id=\"new-product-name\"");
    expect(html).not.toContain("id=\"new-product-stock\"");
    expect(html).toContain("File &amp; dimension limits");
    expect(html).toContain("Images are optional");
  });

  test("M20 & M25: dirty preview keeps saved server state separate and never falls back to stale price", () => {
    const html = renderToStaticMarkup(
      <ProductEditView
        storeId="s1"
        storeStatus="active"
        locale="en"
        product={{ ...sampleEditable, status: "published", onHand: 5 }}
        categories={sampleCategories}
        csrf="csrf-1"
        currency="EGP"
        copy={catalogCopy.en.product}
        v2Copy={merchantV2CatalogCopy.en}
        common={catalogCopy.en.common}
        categoryCopy={catalogCopy.en.categories}
        categoryAction={catalogCopy.en.products}
        labels={catalogCopy.en.labels}
        errors={identityCopy.en.errors}
        disabled={false}
        mediaAvailable
        trackingEnabled
        reservedQuantity={5}
        availableQuantity={0}
        primaryLocale="ar"
      />,
    );
    expect(html).toContain("m20-stock-breakdown");
    expect(html).toContain(merchantV2CatalogCopy.en.preview.fullyReserved);
    expect(html).not.toContain(merchantV2CatalogCopy.en.preview.buyerAvailable);

    const dirtyPreview = renderToStaticMarkup(
      <ProductPreviewSheet
        open={false}
        onClose={() => {}}
        locale="en"
        storeId="s1"
        storeStatus="active"
        preview={{
          name: "Unsaved rename",
          description: "Unsaved desc",
          priceInput: "not-a-number",
          currency: "EGP",
          category: sampleCategories[1],
          primaryImageMediaId: null,
        }}
        saved={{
          status: "published",
          saleEnabled: true,
          categoryEnabled: true,
          onHand: 5,
          reservedQuantity: 5,
          availableQuantity: 0,
        }}
        trackingEnabled
        dirty
        publishState={{ canShow: false, disabled: true, reason: null, isRepublish: false }}
        publishing={false}
        publishLabel="Publish"
        onPublish={() => {}}
        error="Network error"
        recovery={{ kind: "unknown", title: "Confirm previous request" }}
        onRetry={() => {}}
        reviewHref="/en/app/stores/s1/products/p1"
        retryLabel="Retry same request"
        reviewLabel="Review product"
        labels={catalogCopy.en.labels}
        copy={merchantV2CatalogCopy.en.preview}
      />,
    );
    expect(dirtyPreview).toContain(merchantV2CatalogCopy.en.preview.dirtyBannerTitle);
    expect(dirtyPreview).toContain(merchantV2CatalogCopy.en.preview.invalidPriceLabel);
    expect(dirtyPreview).not.toContain("125.00");
    expect(dirtyPreview).toContain(merchantV2CatalogCopy.en.preview.fullyReserved);
    expect(dirtyPreview).toContain(merchantV2CatalogCopy.en.preview.buyerNotAvailable);
    expect(dirtyPreview).toContain("preview-retry-button");
    expect(dirtyPreview).toContain("Network error");
  });

  test("M23 & M26: categories show disable impact and archive sheet renders inline error/recovery", () => {
    const categories = renderToStaticMarkup(
      <CategoryManagerView
        storeId="s1"
        categories={sampleCategories}
        csrf="csrf-1"
        copy={catalogCopy.ar.categories}
        v2Copy={merchantV2CatalogCopy.ar}
        common={catalogCopy.ar.common}
        labels={catalogCopy.ar.labels}
        errors={identityCopy.ar.errors}
        disabled={false}
      />,
    );
    expect(categories).toContain(merchantV2CatalogCopy.ar.categoryDisableImpact);

    const archiveSheet = renderToStaticMarkup(
      <ProductArchiveSheet
        open={false}
        onClose={() => {}}
        onConfirm={() => {}}
        productName="White Musk"
        imageMediaId={null}
        pending={false}
        disabled={false}
        dirty
        error="Conflict"
        recovery={{ kind: "unknown", title: "Unknown outcome" }}
        onRetry={() => {}}
        reviewHref="/en/app/stores/s1/products/p1"
        retryLabel="Retry archive"
        reviewLabel="Review"
        copy={merchantV2CatalogCopy.en.archive}
      />,
    );
    expect(archiveSheet).toContain(merchantV2CatalogCopy.en.archive.impactNotDeleted);
    expect(archiveSheet).toContain(merchantV2CatalogCopy.en.archive.dirtyHint);
    expect(archiveSheet).toContain("Conflict");
    expect(archiveSheet).toContain("archive-retry-button");
  });
});
