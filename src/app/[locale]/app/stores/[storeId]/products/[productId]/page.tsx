import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { catalogLanguage } from "@/ui/merchant-v2/catalog/course-copy";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { getMerchantProduct, listCategories, getProductDelivery } from "@/modules/catalog";
import { loadSalesSettings } from "@/modules/checkout";
import { isMerchantWriter } from "@/modules/identity";
import { sumActiveReservations } from "@/modules/inventory";
import { mediaUploadsEnabled } from "@/modules/media";
import { getSalesProcessSettings, getStoreSettings } from "@/modules/stores";
import { MerchantIcon, MerchantPageHeading } from "@/ui/merchant-v2";
import { ProductEditView } from "@/ui/merchant-v2/catalog";
import { ProductDeliveryForm } from "@/ui/merchant-v2/catalog/product-delivery-form";
import catalogStyles from "@/ui/merchant-v2/catalog/catalog.module.css";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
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
  let salesStatus;
  try {
    const [productResult, categoryRows, storeSettings, sales, checkoutSales] = await Promise.all([
      getMerchantProduct(db, principal, storeId, productId),
      listCategories(db, principal, storeId),
      getStoreSettings(db, principal, storeId),
      getSalesProcessSettings(db, principal, storeId),
      loadSalesSettings(db, storeId),
    ]);
    product = productResult.product;
    access = productResult.access;
    categories = categoryRows;
    settings = storeSettings.settings;
    salesProcess = sales;
    salesStatus = checkoutSales;
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const delivery = isMerchantWriter(access.role)
    ? await getProductDelivery(db, principal, storeId, productId) : null;
  const query = await searchParams;
  const completing = query.delivery === "complete" && delivery?.enabled && product.status === "draft";
  const { copy, v2Copy } = catalogLanguage(locale, settings, Boolean(delivery?.enabled));
  const identity = identityCopy[locale];
  const storeStatus: "draft" | "active" | "paused" | "suspended" =
    access.storeStatus === "active" && !salesStatus.orderIntakeEnabled
      ? "paused"
      : access.storeStatus;

  // Reuse the exact domain reservation helper used by getBuyerProduct (authorized above).
  let reservedQuantity: number | null = null;
  let availableQuantity: number | null = null;
  if (salesProcess.inventoryTrackingEnabled) {
    const reservedMap = await sumActiveReservations(db, access.storeId, [product.skuId]);
    reservedQuantity = reservedMap.get(product.skuId) ?? 0;
    availableQuantity = Math.max(0, product.onHand - reservedQuantity);
  }

  return (
    <div className={catalogStyles.stack}>
      <Link className={`${catalogStyles.backLink} workspace-back`} href={query.guided === "launch" ? `/${locale}/app/stores/${storeId}?setup=guide` : catalogListLocation(productsHref, listContext)}>
        <MerchantIcon name={locale === "ar" ? "chevronEnd" : "chevronStart"} size={18} />
        <span>{query.guided === "launch" ? (locale === "ar" ? "العودة لخطوات التجهيز" : "Back to setup") : copy.products.backToProducts}</span>
      </Link>

      <MerchantPageHeading
        title={
          <bdi lang={product.nameLocale ?? undefined} dir="auto">
            {locale === "ar" ? product.nameAr : product.nameEn}
          </bdi>
        }
        description={copy.product.description}
      />

      <ProductEditView
        key={product.id}
        mediaAvailable={mediaUploadsEnabled(storeId)}
        trackingEnabled={salesProcess.inventoryTrackingEnabled}
        reservedQuantity={reservedQuantity}
        availableQuantity={availableQuantity}
        primaryLocale={settings.defaultLocale}
        storeId={storeId}
        storeStatus={storeStatus}
        locale={locale}
        product={product}
        categories={categories}
        csrf={csrf}
        currency={settings.currency}
        copy={copy.product}
        v2Copy={v2Copy}
        common={copy.common}
        categoryCopy={copy.categories}
        categoryAction={copy.products}
        labels={copy.labels}
        errors={identity.errors}
        disabled={access.storeStatus === "suspended" || !isMerchantWriter(access.role)}
      />
      {delivery && <ProductDeliveryForm draft={product.status === "draft"} completing={completing} initial={delivery} storeId={storeId} productId={productId} locale={locale} csrf={csrf}
        disabled={access.storeStatus === "suspended" || product.status === "archived"} />}
    </div>
  );
}
