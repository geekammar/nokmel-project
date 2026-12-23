import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { getMerchantProduct, listCategories } from "@/modules/catalog";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { mediaUploadsEnabled } from "@/modules/media";
import { isMerchantWriter } from "@/modules/identity";
import { getSalesProcessSettings, getStoreSettings } from "@/modules/stores";
import { ProductEditForm } from "@/ui/product-edit-form";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { catalogListLocation, parseCatalogListContext } from "../navigation";

export const dynamic = "force-dynamic";

export default async function ProductEditPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/products/[productId]">) {
  const { locale, storeId, productId } = await params;
  if (!isLocale(locale)) notFound();
  const productsHref = `/${locale}/app/stores/${storeId}/products`;
  const listContext = parseCatalogListContext(await searchParams);
  const principal = await requireUserPage(
    locale,
    catalogListLocation(`${productsHref}/${productId}`, listContext),
  );
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let product;
  let access;
  let categories;
  let settings;
  let salesProcess;
  try {
    const [productResult, categoryRows, storeSettings, sales] = await Promise.all([
      getMerchantProduct(db, principal, storeId, productId),
      listCategories(db, principal, storeId),
      getStoreSettings(db, principal, storeId),
      getSalesProcessSettings(db, principal, storeId),
    ]);
    product = productResult.product;
    access = productResult.access;
    categories = categoryRows;
    settings = storeSettings.settings;
    salesProcess = sales;
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];

  return (
    <div className="workspace-main">
      <div className="section-heading store-heading">
        <Link
          className="text-link workspace-back"
          href={catalogListLocation(productsHref, listContext)}
        >
          {copy.products.backToProducts}
        </Link>
        <h1><bdi lang={product.nameLocale ?? undefined} dir="auto">{locale === "ar" ? product.nameAr : product.nameEn}</bdi></h1>
      </div>
      <ProductEditForm
        key={product.id}
        mediaAvailable={mediaUploadsEnabled(storeId)}
        trackingEnabled={salesProcess.inventoryTrackingEnabled}
        primaryLocale={settings.defaultLocale}
        storeId={storeId}
        locale={locale}
        product={product}
        categories={categories}
        csrf={csrf}
        currency={settings.currency}
        copy={copy.product}
        common={copy.common}
        categoryCopy={copy.categories}
        categoryAction={copy.products}
        labels={copy.labels}
        errors={identity.errors}
        disabled={access.storeStatus === "suspended" || !isMerchantWriter(access.role)}
      />
    </div>
  );
}
