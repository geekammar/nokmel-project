import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { isStoreRouteUnavailable } from "../../../_lib/store-route-unavailable";
import { canLaunchDiscoveryStore } from "@/modules/founder-store-control";
import { identityCopy } from "@/i18n/identity";
import { DiscoveryLaunchStore } from "@/ui/discovery-launch-store";
import { pageCsrfToken, requireUserPage } from "../../../_lib/page-session";
import { AttentionSection, DraftSetupSection, HomeQuickActions } from "./home-sections";
import { loadHomeViewModel } from "./home-view-model";
import { PageHeading } from "@/ui/dashboard-primitives";
import { StateMessage } from "@/ui/state-message";

export const dynamic = "force-dynamic";

export default async function StoreHomePage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();

  const { productCursor, return: returnSection } = await searchParams;

  // Legacy links from the pre-split store root: the bot sections moved to the
  // Telegram page and product pagination moved to the products page.
  if (returnSection === "storefront" || returnSection === "merchant") {
    redirect(`/${locale}/app/stores/${storeId}/settings/telegram?return=${returnSection}`);
  }
  if (
    typeof productCursor === "string" &&
    productCursor.length > 0 &&
    productCursor.length <= 512
  ) {
    redirect(`/${locale}/app/stores/${storeId}/products?productCursor=${encodeURIComponent(productCursor)}`);
  }

  const principal = await requireUserPage(locale, `/${locale}/app/stores/${storeId}`);

  let model;
  try {
    model = await loadHomeViewModel(database(), principal, storeId, locale);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const dashboard = dashboardCopy[locale];
  const readOnly = model.kind === "suspended";
  const selfLaunch = model.kind === "draft" && model.canWrite && await canLaunchDiscoveryStore(database(), principal, storeId);
  const csrf = selfLaunch && model.kind === "draft" && model.canWrite && model.allRequiredDone ? await pageCsrfToken(locale) : null;

  return (
    <div className="workspace-main home-main">
      <PageHeading
        className="section-heading workspace-heading store-heading"
        title={<bdi>{dashboard.home.title}</bdi>}
        status={(
          <>
            <span className={`badge badge-${model.kind}`}>
              {copy.labels.storeStatus[model.kind]}
            </span>
            {readOnly ? <span className="form-notice">{dashboard.home.readOnly}</span> : null}
          </>
        )}
      />

      {model.kind === "draft" && model.canWrite ? (
        <DraftSetupSection model={model} copy={dashboard} locale={locale} storeId={storeId} selfLaunch={selfLaunch} />
      ) : null}
      {csrf && <DiscoveryLaunchStore locale={locale} storeId={storeId} csrf={csrf} errors={identityCopy[locale].errors}/>}
      {model.kind === "active" ? (
        <>
          {model.orderIntakePaused ? (
            <StateMessage kind="warning">{dashboard.home.orderIntakePaused}</StateMessage>
          ) : null}
          <AttentionSection model={model} copy={dashboard} locale={locale} storeId={storeId} />
        </>
      ) : null}
      <HomeQuickActions
        locale={locale}
        storeId={storeId}
        copy={dashboard}
        canAddProduct={model.canWrite && (model.kind === "active" || (model.kind === "draft" && model.steps.catalogDone))}
        showPreview={!model.canWrite || model.kind !== "draft" || model.next.key !== "preview"}
        showHelp={readOnly}
      />
    </div>
  );
}
