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

describe("Merchant v2 Catalog M17–M26 views", () => {
  test("M17: renders separate publish & availability badges and tracks stock only when enabled", () => {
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
    expect(trackedHtml).toContain(catalogCopy.ar.products.availability.available);
    expect(trackedHtml).toContain(catalogCopy.ar.products.availability.notPublished);
    expect(trackedHtml).toContain(catalogCopy.ar.products.quantityOnHand);
    expect(trackedHtml).toContain("rel=\"next\"");
    expect(trackedHtml).toContain("data-merchant-v2=\"add-product-cta\"");

    const untrackedHtml = renderToStaticMarkup(
      <ProductListView
        locale="en"
        productsHref="/en/app/stores/s1/products"
        createHref="/en/app/stores/s1/products?new=1"
        categoriesHref="/en/app/stores/s1/products/categories"
        categoriesLabel={catalogCopy.en.categories.title}
        nextLabel={catalogCopy.en.common.next}
        listContext={{ search: "" }}
        products={[sampleProduct]}
        nextCursor={null}
        copy={catalogCopy.en.products}
        v2Copy={merchantV2CatalogCopy.en}
        labels={catalogCopy.en.labels}
        currency="EGP"
        trackingEnabled={false}
        readOnly
        suspended
      />,
    );
    expect(untrackedHtml).toContain(catalogCopy.en.products.stockNotTracked);
    expect(untrackedHtml).toContain(merchantV2CatalogCopy.en.suspendedNotice);
    expect(untrackedHtml).not.toContain("data-merchant-v2=\"add-product-cta\"");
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
    expect(emptyCatalog).toContain("data-merchant-v2=\"m18-empty-catalog\"");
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

  test("M19: quick product form uses single canonical name and hides stock when tracking is off", () => {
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
        mediaAvailable={false}
        trackingEnabled={false}
        primaryLocale="ar"
      />,
    );
    expect(html).toContain("data-merchant-v2=\"m19-product-create\"");
    expect(html).toContain("id=\"new-product-name\"");
    expect(html).toContain("id=\"new-product-name-locale\"");
    expect(html).not.toContain("id=\"new-product-stock\"");
    expect(html).toContain(merchantV2CatalogCopy.en.defaultCategoryHint);
    expect(html).toContain("data-merchant-v2=\"open-m22-category\"");
    expect(html).toContain(identityCopy.en.errors.upload_disabled);
  });

  test("M20: edit view separates publish from availability and never renders a per-product tracking toggle", () => {
    const html = renderToStaticMarkup(
      <ProductEditView
        storeId="s1"
        storeStatus="paused"
        locale="ar"
        product={sampleEditable}
        categories={sampleCategories}
        csrf="csrf-1"
        currency="EGP"
        copy={catalogCopy.ar.product}
        v2Copy={merchantV2CatalogCopy.ar}
        common={catalogCopy.ar.common}
        categoryCopy={catalogCopy.ar.categories}
        categoryAction={catalogCopy.ar.products}
        labels={catalogCopy.ar.labels}
        errors={identityCopy.ar.errors}
        disabled={false}
        mediaAvailable
        trackingEnabled={false}
        primaryLocale="ar"
      />,
    );
    expect(html).toContain("data-merchant-v2=\"m20-product-edit\"");
    expect(html).not.toContain("id=\"product-stock\"");
    expect(html).toContain(merchantV2CatalogCopy.ar.preview.stockNotTracked);
    expect(html).toContain("data-merchant-v2=\"open-m25-preview\"");
    expect(html).toContain("data-merchant-v2=\"open-m26-archive\"");
    expect(html).toContain("badge-draft");
  });

  test("M23: categories view shows disable impact and hides write controls when read-only", () => {
    const writable = renderToStaticMarkup(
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
    expect(writable).toContain("data-merchant-v2=\"m23-categories\"");
    expect(writable).toContain(merchantV2CatalogCopy.ar.categoryDisableImpact);
    expect(writable).toContain(catalogCopy.ar.categories.arrange);
    expect(writable).toContain("entity-list");
    expect(writable).not.toContain("حذف نهائي");

    const readonly = renderToStaticMarkup(
      <CategoryManagerView
        storeId="s1"
        categories={sampleCategories}
        csrf="csrf-1"
        copy={catalogCopy.en.categories}
        v2Copy={merchantV2CatalogCopy.en}
        common={catalogCopy.en.common}
        labels={catalogCopy.en.labels}
        errors={identityCopy.en.errors}
        disabled
      />,
    );
    expect(readonly).toContain(merchantV2CatalogCopy.en.readOnlyNotice);
    expect(readonly).not.toContain(catalogCopy.en.categories.arrange);
    expect(readonly).not.toContain("data-merchant-v2=\"m22-category-create-form\"");
  });

  test("M25 & M26: preview never marks draft live and archive explains non-deletion + order history", () => {
    expect(productAvailabilityOf({ status: "draft", categoryEnabled: true, saleEnabled: true, onHand: 5 }, true)).toBe("notPublished");
    expect(productAvailabilityOf({ status: "published", categoryEnabled: false, saleEnabled: true, onHand: 5 }, true)).toBe("categoryDisabled");
    expect(productAvailabilityOf({ status: "published", categoryEnabled: true, saleEnabled: false, onHand: 5 }, true)).toBe("notForSale");
    expect(productAvailabilityOf({ status: "published", categoryEnabled: true, saleEnabled: true, onHand: 0 }, true)).toBe("outOfStock");
    expect(productAvailabilityOf({ status: "published", categoryEnabled: true, saleEnabled: true, onHand: 0 }, false)).toBe("available");

    const previewDraft = renderToStaticMarkup(
      <ProductPreviewSheet
        open={false}
        onClose={() => {}}
        locale="en"
        storeId="s1"
        storeStatus="active"
        productName="White Musk"
        description="Clean scent"
        priceInput="125.00"
        priceMinorFallback={12500}
        currency="EGP"
        category={sampleCategories[0]}
        stockInput="5"
        trackingEnabled
        saleEnabled
        status="draft"
        primaryImageMediaId={null}
        dirty
        canPublish
        publishing={false}
        publishLabel="Publish"
        onPublish={() => {}}
        labels={catalogCopy.en.labels}
        copy={merchantV2CatalogCopy.en.preview}
      />,
    );
    expect(previewDraft).toContain(merchantV2CatalogCopy.en.preview.draftNotLive);
    expect(previewDraft).toContain(merchantV2CatalogCopy.en.preview.dirtyHint);
    expect(previewDraft).toContain(merchantV2CatalogCopy.en.preview.buyerNotAvailable);

    const archiveSheet = renderToStaticMarkup(
      <ProductArchiveSheet
        open={false}
        onClose={() => {}}
        onConfirm={() => {}}
        productName="White Musk"
        imageMediaId={null}
        pending={false}
        disabled={false}
        copy={merchantV2CatalogCopy.en.archive}
      />,
    );
    expect(archiveSheet).toContain(merchantV2CatalogCopy.en.archive.impactNotDeleted);
    expect(archiveSheet).toContain(merchantV2CatalogCopy.en.archive.impactCatalog);
    expect(archiveSheet).toContain(merchantV2CatalogCopy.en.archive.impactOrders);
  });
});
