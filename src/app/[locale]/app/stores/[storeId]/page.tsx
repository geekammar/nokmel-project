import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { buildMerchantHomeCopy } from "@/i18n/merchant-v2-home";
import { isStoreRouteUnavailable } from "../../../_lib/store-route-unavailable";
import { canLaunchDiscoveryStore } from "@/modules/founder-store-control";
import { MerchantHomeView } from "@/ui/merchant-v2";
import { pageCsrfToken, requireUserPage } from "../../../_lib/page-session";
import { LaunchGuide } from "./launch-guide";
import { loadHomeViewModel } from "./home-view-model";

export const dynamic = "force-dynamic";

export default async function StoreHomePage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();

  const { setup, productCursor, return: returnSection } = await searchParams;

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
    redirect(
      `/${locale}/app/stores/${storeId}/products?productCursor=${encodeURIComponent(productCursor)}`,
    );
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

  const launch = { locale, storeId, principal, model } as const;
  if (model.canWrite && model.kind !== "suspended" && typeof setup === "string" && setup) {
    return <LaunchGuide {...launch} step={setup} />;
  }

  const selfLaunch =
    model.kind === "draft" &&
    model.canWrite &&
    (await canLaunchDiscoveryStore(database(), principal, storeId));
  const csrf =
    selfLaunch && model.kind === "draft" && model.canWrite && model.allRequiredDone
      ? await pageCsrfToken(locale)
      : null;

  const assistantState = model.kind === "draft" ? model.assistantState : "unconfigured";
  const copy = buildMerchantHomeCopy(locale, assistantState);

  const guideFirst = model.kind === "active" && !model.needsAttention && !model.orderIntakePaused && model.ordersState === "none";
  return (
    <>
      {guideFirst && <LaunchGuide {...launch} />}
      <MerchantHomeView
        model={model}
        copy={copy}
        locale={locale}
        storeId={storeId}
        selfLaunch={selfLaunch}
        csrf={csrf}
        errors={identityCopy[locale].errors}
      />
      {!guideFirst && <LaunchGuide {...launch} />}
    </>
  );
}
