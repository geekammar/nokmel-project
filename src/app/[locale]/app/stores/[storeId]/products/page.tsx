import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { listCategories, listMerchantProducts } from "@/modules/catalog";
import { AppError } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { ProductCreateForm } from "@/ui/product-create-form";
import { ProductList } from "@/ui/product-list";
import { pageCsrfToken, requireUserPage } from "../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantProductsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/products">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale);
  const csrf = await pageCsrfToken(locale);
  const { productCursor } = await searchParams;
  const db = database();

  let storeStatus: "draft" | "active" | "suspended";
  let categories;
  let products;
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    storeStatus = settings.access.storeStatus;
    [categories, products] = await Promise.all([
      listCategories(db, principal, storeId),
      listMerchantProducts(db, principal, storeId, { limit: 20, cursor: productCursor }),
    ]);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const readOnly = storeStatus === "suspended";

  return (
    <div className="workspace-stack">
      <div className="section-heading store-heading">
        <h1>{copy.products.title}</h1>
        <p className="muted">{copy.products.description}</p>
        <p>
          <Link className="text-link" href={`/${locale}/app/stores/${storeId}/products/categories`}>
            {copy.categories.title}
          </Link>
        </p>
      </div>

      <section className="panel" aria-labelledby="products-title">
        <div className="section-heading-inline">
          <div>
            <h2 id="products-title">{copy.products.title}</h2>
            <p className="muted">{copy.products.description}</p>
          </div>
        </div>
        <ProductList
          locale={locale}
          storeId={storeId}
          products={products.items}
          copy={copy.products}
          labels={copy.labels}
        />
        {products.nextCursor ? (
          <Link
            className="text-link"
            href={`/${locale}/app/stores/${storeId}/products?productCursor=${encodeURIComponent(products.nextCursor)}`}
          >
            {copy.common.next}
          </Link>
        ) : null}
      </section>

      <ProductCreateForm
        key={storeId}
        storeId={storeId}
        locale={locale}
        categories={categories}
        csrf={csrf}
        copy={copy.products}
        common={copy.common}
        errors={identity.errors}
        disabled={readOnly}
      />
    </div>
  );
}
