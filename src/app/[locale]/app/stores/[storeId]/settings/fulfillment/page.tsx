import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { catalogCopy } from "@/i18n/catalog";
import { isLocale } from "@/i18n/locale";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { salesProcessCopy } from "@/i18n/sales-process";
import { shippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { listMerchantProducts } from "@/modules/catalog";
import { AppError } from "@/modules/identity";
import { getSalesProcessSettings } from "@/modules/stores";
import { SalesProcessForm } from "@/ui/sales-process-form";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { SettingsHeading } from "../settings-heading";

export const dynamic = "force-dynamic";

export default async function MerchantSalesProcessSettingsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/fulfillment">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const href = `/${locale}/app/stores/${storeId}/settings/fulfillment`;
  const principal = await requireUserPage(locale, href);
  const { stockReview, stockReviewCursor } = await searchParams;
  const reviewHref = (cursor?: string) =>
    `${href}?stockReview=1${cursor ? `&stockReviewCursor=${encodeURIComponent(cursor)}` : ""}#inventory-review`;
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let settings;
  let review: Awaited<ReturnType<typeof listMerchantProducts>> | null = null;
  try {
    settings = await getSalesProcessSettings(db, principal, storeId);
    if (!settings.inventoryTrackingEnabled && stockReview === "1") {
      review = await listMerchantProducts(db, principal, storeId, { limit: 20, cursor: stockReviewCursor });
    }
  } catch (error) {
    if (error instanceof AppError && error.code === "invalid_input" && error.field === "cursor") {
      redirect(reviewHref());
    }
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const identity = identityCopy[locale];
  const dashboard = dashboardCopy[locale];
  const sales = salesProcessCopy[locale];
  const stockCopy = sales.inventoryStockReview;
  const productStatuses = catalogCopy[locale].labels.productStatus;
  const numbers = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-EG");
  const fulfillment = shippingFulfillmentCopy[locale];
  const readOnly = settings.readOnly;
  const fulfillmentLabel =
    settings.fulfillmentMethod === "pickup" ? fulfillment.pickup : fulfillment.delivery;

  return (
    <div className="workspace-stack">
      <SettingsHeading locale={locale} storeId={storeId} {...dashboard.pages.salesProcess} />
      <SalesProcessForm
        locale={locale}
        storeId={storeId}
        settings={settings}
        csrf={csrf}
        copy={readOnly && settings.storeStatus !== "suspended" ? { ...sales, readOnly: identity.app.viewerNotice } : sales}
        common={catalogCopy[locale].common}
        errors={identity.errors}
        disabled={readOnly}
        fulfillmentLabel={fulfillmentLabel}
        stockReview={review ? (
          <section key="inventory-review" id="inventory-review" tabIndex={-1} className="sales-process-section" aria-labelledby="inventory-review-title">
            <h3 id="inventory-review-title">{stockCopy.title}</h3>
            <p className="form-note">{stockCopy.explanation}</p>
            {review.items.length > 0 ? (
              <dl className="detail-list">
                {review.items.map((product) => (
                  <div key={product.id}>
                    <dt><bdi className="entity-title">{locale === "ar" ? product.nameAr : product.nameEn}</bdi></dt>
                    <dd>{stockCopy.savedQuantity} <bdi>{numbers.format(product.onHand)}</bdi> · {productStatuses[product.status]}</dd>
                  </div>
                ))}
              </dl>
            ) : <p className="muted">{stockCopy.empty}</p>}
            <div className="top-actions">
              {stockReviewCursor ? <Link className="button button-secondary" prefetch={false} href={reviewHref()}>{stockCopy.firstPage}</Link> : null}
              {review.nextCursor ? (
                <Link className="button button-secondary" prefetch={false} href={reviewHref(review.nextCursor)}>{stockCopy.next}</Link>
              ) : null}
              <Link className="button button-secondary" prefetch={false} href={`${href}#inventory-title`}>{stockCopy.close}</Link>
            </div>
          </section>
        ) : !settings.inventoryTrackingEnabled ? (
          <div key="inventory-review-link"><Link className="button button-secondary" prefetch={false} href={reviewHref()}>{stockCopy.open}</Link></div>
        ) : null}
      />
    </div>
  );
}
