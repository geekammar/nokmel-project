import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import {
  listCategories,
  listMerchantProducts,
  type MerchantProductListItem,
} from "@/modules/catalog";
import { AppError } from "@/modules/identity";
import { mediaUploadsEnabled } from "@/modules/media";
import { getSalesProcessSettings, getStoreSettings } from "@/modules/stores";
import { ProductCreateForm } from "@/ui/product-create-form";
import { ProductList } from "@/ui/product-list";
import { pageCsrfToken, requireUserPage } from "../../../../_lib/page-session";

export const dynamic = "force-dynamic";

const emptyProductPage: {
  items: MerchantProductListItem[];
  nextCursor: string | null;
} = { items: [], nextCursor: null };

export default async function MerchantProductsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/products">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const { productCursor, new: newProduct } = await searchParams;
  const creating = newProduct === "1";
  const productsHref = `/${locale}/app/stores/${storeId}/products`;
  const principal = await requireUserPage(locale, creating ? `${productsHref}?new=1` : productsHref);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let settings;
  let salesProcess;
  let categories;
  let products;
  try {
    [settings, salesProcess, categories, products] = await Promise.all([
      getStoreSettings(db, principal, storeId),
      getSalesProcessSettings(db, principal, storeId),
      listCategories(db, principal, storeId),
      creating
        ? Promise.resolve(emptyProductPage)
        : listMerchantProducts(db, principal, storeId, { limit: 20, cursor: productCursor }),
    ]);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const readOnly = settings.access.storeStatus === "suspended";
  const categoriesHref = `${productsHref}/categories`;

  return (
    <div className="workspace-stack">
      <div className="section-heading section-heading-inline store-heading">
        <div>
          <h1 id="products-title">
            {creating ? copy.products.createTitle : copy.products.title}
          </h1>
          <p className="muted">
            {creating ? copy.products.createDescription : copy.products.description}
          </p>
        </div>
        <div className="top-actions">
          {creating ? (
            <Link className="text-link workspace-back" href={productsHref}>
              {copy.products.backToProducts}
            </Link>
          ) : readOnly ? null : (
            <Link className="button" href={`${productsHref}?new=1`}>
              {copy.products.createTitle}
            </Link>
          )}
          <Link className="text-link" href={categoriesHref}>
            {copy.categories.title}
          </Link>
        </div>
      </div>

      {creating ? null : (
        <section className="panel" aria-labelledby="products-title">
          <ProductList
            locale={locale}
            storeId={storeId}
            products={products.items}
            copy={copy.products}
            labels={copy.labels}
            currency={settings.settings.currency}
            trackingEnabled={salesProcess.inventoryTrackingEnabled}
          />
          {products.nextCursor ? (
            <div className="pagination-row">
              <Link
                className="text-link"
                rel="next"
                href={`${productsHref}?productCursor=${encodeURIComponent(products.nextCursor)}`}
              >
                {copy.common.next}
              </Link>
            </div>
          ) : null}
        </section>
      )}

      <ProductCreateForm
        key={storeId}
        mediaAvailable={mediaUploadsEnabled()}
        trackingEnabled={salesProcess.inventoryTrackingEnabled}
        primaryLocale={settings.settings.defaultLocale}
        showHeading={!creating}
        storeId={storeId}
        locale={locale}
        categories={categories}
        csrf={csrf}
        copy={copy.products}
        common={copy.common}
        categoryCopy={copy.categories}
        labels={copy.labels}
        errors={identity.errors}
        disabled={readOnly}
      />
    </div>
  );
}
