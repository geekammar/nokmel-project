import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { merchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import {
  listCategories,
  listMerchantProducts,
  type MerchantProductListItem,
} from "@/modules/catalog";
import { isMerchantWriter } from "@/modules/identity";
import { mediaUploadsEnabled } from "@/modules/media";
import { getSalesProcessSettings, getStoreSettings } from "@/modules/stores";
import { MerchantIcon, MerchantPageHeading } from "@/ui/merchant-v2";
import { ProductCreateView, ProductListView } from "@/ui/merchant-v2/catalog";
import catalogStyles from "@/ui/merchant-v2/catalog/catalog.module.css";
import { pageCsrfToken, requireUserPage } from "../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../_lib/store-route-unavailable";
import { catalogListLocation, parseCatalogListContext } from "./navigation";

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
  const query = await searchParams;
  const listContext = parseCatalogListContext(query);
  const { search, status: productStatus, cursor } = listContext;
  const creating = query.new === "1";
  const productsHref = `/${locale}/app/stores/${storeId}/products`;
  const listHref = catalogListLocation(productsHref, listContext);
  const createHref = catalogListLocation(productsHref, listContext, "create");
  const principal = await requireUserPage(locale, creating ? createHref : listHref);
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
            cursor,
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
  const v2Copy = merchantV2CatalogCopy[locale];
  const identity = identityCopy[locale];
  const viewer = !isMerchantWriter(settings.access.role);
  if (creating && viewer) redirect(productsHref);
  const suspended = settings.access.storeStatus === "suspended";
  const readOnly = suspended || viewer;
  const categoriesHref = catalogListLocation(`${productsHref}/categories`, listContext);

  return (
    <div className={catalogStyles.stack}>
      {creating ? (
        <Link className={`${catalogStyles.backLink} workspace-back`} href={query.guided === "launch" ? `/${locale}/app/stores/${storeId}?setup=guide` : listHref}>
          <MerchantIcon name={locale === "ar" ? "chevronEnd" : "chevronStart"} size={18} />
          <span>{copy.products.backToProducts}</span>
        </Link>
      ) : null}

      <MerchantPageHeading
        title={creating ? copy.products.createTitle : copy.products.title}
        description={creating ? copy.products.createDescription : undefined}
      />

      {creating ? (
        <ProductCreateView
          guided={query.guided === "launch"}
          key={`${principal.userId}:${storeId}`}
          listContext={listContext}
          userId={principal.userId}
          mediaAvailable={mediaUploadsEnabled(storeId)}
          trackingEnabled={salesProcess.inventoryTrackingEnabled}
          primaryLocale={settings.settings.defaultLocale}
          storeId={storeId}
          locale={locale}
          categories={categories}
          csrf={csrf}
          currency={settings.settings.currency}
          copy={copy.products}
          v2Copy={v2Copy}
          visibilityCopy={copy.product}
          common={copy.common}
          categoryCopy={copy.categories}
          labels={copy.labels}
          errors={identity.errors}
          disabled={readOnly}
        />
      ) : (
        <ProductListView
          locale={locale}
          productsHref={productsHref}
          createHref={createHref}
          categoriesHref={categoriesHref}
          categoriesLabel={copy.categories.title}
          nextLabel={copy.common.next}
          listContext={listContext}
          products={products.items}
          nextCursor={products.nextCursor}
          copy={copy.products}
          v2Copy={v2Copy}
          labels={copy.labels}
          currency={settings.settings.currency}
          trackingEnabled={salesProcess.inventoryTrackingEnabled}
          readOnly={readOnly}
          suspended={suspended}
        />
      )}
    </div>
  );
}
