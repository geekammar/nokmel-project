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
import { isStoreRouteUnavailable } from "../../../../_lib/store-route-unavailable";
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
  const { productCursor, new: newProduct, q, status } = await searchParams;
  const search = typeof q === "string" ? q.trim().slice(0, 80) : "";
  const productStatus = status === "draft" || status === "published" || status === "archived"
    ? status
    : undefined;
  const filtered = Boolean(search || productStatus);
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
      creating ? listCategories(db, principal, storeId) : [],
      creating
        ? Promise.resolve(emptyProductPage)
        : listMerchantProducts(db, principal, storeId, {
            limit: 20,
            cursor: productCursor,
            search,
            status: productStatus,
          }),
    ]);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const readOnly = settings.access.storeStatus === "suspended";
  const categoriesHref = `${productsHref}/categories`;
  const nextPage = new URLSearchParams();
  if (search) nextPage.set("q", search);
  if (productStatus) nextPage.set("status", productStatus);
  if (products.nextCursor) nextPage.set("productCursor", products.nextCursor);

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
          {!creating && (
            <Link className="text-link" href={categoriesHref}>
              {copy.categories.title}
            </Link>
          )}
        </div>
      </div>

      {creating ? null : (
        <section className="panel" aria-labelledby="products-title">
          <form key={JSON.stringify([search, productStatus ?? ""])} action={productsHref} method="get" role="search" aria-label={copy.products.catalogSearch.label}>
            <div className="field-row">
              <div className="field">
                <label htmlFor="catalog-product-search">{copy.products.catalogSearch.label}</label>
                <input id="catalog-product-search" type="search" name="q" dir="auto" maxLength={80} defaultValue={search} />
              </div>
              <div className="field">
                <label htmlFor="catalog-product-status">{copy.products.catalogSearch.status}</label>
                <select id="catalog-product-status" name="status" defaultValue={productStatus ?? ""}>
                  <option value="">{copy.products.catalogSearch.all}</option>
                  <option value="draft">{copy.labels.productStatus.draft}</option>
                  <option value="published">{copy.labels.productStatus.published}</option>
                  <option value="archived">{copy.labels.productStatus.archived}</option>
                </select>
              </div>
            </div>
            <div className="button-row">
              <button className="button button-secondary button-small" type="submit">{copy.products.catalogSearch.apply}</button>
              {filtered ? <Link className="text-link" href={productsHref}>{copy.products.catalogSearch.reset}</Link> : null}
            </div>
          </form>
          {filtered && products.items.length === 0 ? (
            <p className="muted">{copy.products.catalogSearch.empty}</p>
          ) : (
            <ProductList
              locale={locale}
              storeId={storeId}
              products={products.items}
              copy={copy.products}
              labels={copy.labels}
              currency={settings.settings.currency}
              trackingEnabled={salesProcess.inventoryTrackingEnabled}
            />
          )}
          {products.nextCursor ? (
            <div className="pagination-row">
              <Link
                className="text-link"
                rel="next"
                href={`${productsHref}?${nextPage.toString()}`}
              >
                {copy.common.next}
              </Link>
            </div>
          ) : null}
        </section>
      )}

      {creating && (
        <ProductCreateForm
          key={`${principal.userId}:${storeId}`}
          userId={principal.userId}
          mediaAvailable={mediaUploadsEnabled()}
          trackingEnabled={salesProcess.inventoryTrackingEnabled}
          primaryLocale={settings.settings.defaultLocale}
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
      )}
    </div>
  );
}
