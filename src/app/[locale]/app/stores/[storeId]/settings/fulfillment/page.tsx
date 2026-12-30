import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { isLocale } from "@/i18n/locale";
import { merchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import { salesProcessCopy } from "@/i18n/sales-process";
import { shippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import { listMerchantProducts } from "@/modules/catalog";
import { AppError } from "@/modules/identity";
import { getSalesProcessSettings } from "@/modules/stores";
import { MerchantLinkButton } from "@/ui/merchant-v2";
import { SalesProcessV2, SettingsHeadingV2 } from "@/ui/merchant-v2/settings";
import settingsStyles from "@/ui/merchant-v2/settings/settings.module.css";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";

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
      review = await listMerchantProducts(db, principal, storeId, {
        limit: 20,
        cursor: stockReviewCursor,
      });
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
  const v2Copy = merchantV2SettingsCopy[locale];
  const stockCopy = sales.inventoryStockReview;
  const productStatuses = catalogCopy[locale].labels.productStatus;
  const numbers = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-EG");
  const fulfillment = shippingFulfillmentCopy[locale];
  const readOnly = settings.readOnly;
  const fulfillmentLabel =
    settings.fulfillmentMethod === "pickup" ? fulfillment.pickup : fulfillment.delivery;

  return (
    <div className={settingsStyles.workspace} data-merchant-v2="m50-sales-process-page">
      <SettingsHeadingV2 locale={locale} storeId={storeId} {...dashboard.pages.salesProcess} />
      <SalesProcessV2
        locale={locale}
        storeId={storeId}
        settings={settings}
        csrf={csrf}
        copy={
          readOnly && settings.storeStatus !== "suspended"
            ? { ...sales, readOnly: identity.app.viewerNotice }
            : sales
        }
        v2Copy={v2Copy}
        common={catalogCopy[locale].common}
        errors={identity.errors}
        disabled={readOnly}
        fulfillmentLabel={fulfillmentLabel}
        stockReview={
          review ? (
            <section
              key="inventory-review"
              id="inventory-review"
              tabIndex={-1}
              className={settingsStyles.field}
              aria-labelledby="inventory-review-title"
              data-merchant-v2="m50-stock-review"
            >
              <h3 id="inventory-review-title" className={settingsStyles.sectionTitle}>
                {stockCopy.title}
              </h3>
              <p className={settingsStyles.noteText}>{stockCopy.explanation}</p>
              {review.items.length > 0 ? (
                <dl className={settingsStyles.stockReviewList}>
                  {review.items.map((product) => (
                    <div key={product.id} className={settingsStyles.stockReviewRow}>
                      <dt className={settingsStyles.fieldLabel}>
                        <bdi className="entity-title">
                          {locale === "ar" ? product.nameAr : product.nameEn}
                        </bdi>
                      </dt>
                      <dd className={settingsStyles.noteText} style={{ margin: 0 }}>
                        {stockCopy.savedQuantity} <bdi>{numbers.format(product.onHand)}</bdi> ·{" "}
                        {productStatuses[product.status]}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className={settingsStyles.noteText}>{stockCopy.empty}</p>
              )}
              <div className={settingsStyles.actionRow}>
                {stockReviewCursor ? (
                  <MerchantLinkButton
                    href={reviewHref()}
                    variant="secondary"
                    compact
                    prefetch={false}
                  >
                    {stockCopy.firstPage}
                  </MerchantLinkButton>
                ) : null}
                {review.nextCursor ? (
                  <MerchantLinkButton
                    href={reviewHref(review.nextCursor)}
                    variant="secondary"
                    compact
                    prefetch={false}
                  >
                    {stockCopy.next}
                  </MerchantLinkButton>
                ) : null}
                <Link className={settingsStyles.backLink} prefetch={false} href={`${href}#inventory-title`}>
                  {stockCopy.close}
                </Link>
              </div>
            </section>
          ) : !settings.inventoryTrackingEnabled ? (
            <div key="inventory-review-link">
              <MerchantLinkButton
                href={reviewHref()}
                variant="secondary"
                compact
                prefetch={false}
              >
                {stockCopy.open}
              </MerchantLinkButton>
            </div>
          ) : null
        }
      />
    </div>
  );
}
