import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { AppError } from "@/modules/identity";
import { requireUserPage } from "../../../_lib/page-session";
import { AttentionSection, DraftSetupSection } from "./home-sections";
import { loadHomeViewModel } from "./home-view-model";
import { PageHeading } from "@/ui/dashboard-primitives";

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
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const dashboard = dashboardCopy[locale];
  const readOnly = model.kind === "suspended";

  return (
    <div className="workspace-main home-main">
      <PageHeading
        className="section-heading workspace-heading store-heading"
        title={<bdi>{dashboard.home.title}</bdi>}
        description={dashboard.home.description}
        status={(
          <>
            <span className={`badge badge-${model.kind}`}>
              {copy.labels.storeStatus[model.kind]}
            </span>
            {readOnly ? <span className="form-notice">{dashboard.home.readOnly}</span> : null}
          </>
        )}
      />

      {model.kind === "draft" ? (
        <DraftSetupSection model={model} copy={dashboard} locale={locale} storeId={storeId} />
      ) : null}
      {model.kind === "active" ? (
        <AttentionSection model={model} copy={dashboard} locale={locale} storeId={storeId} />
      ) : null}
      {model.kind !== "draft" || model.next.key !== "preview" ? (
        <div className="top-actions">
          <Link className="button button-secondary" href={`/${locale}/app/stores/${storeId}/preview`}>
            {copy.common.preview}
          </Link>
        </div>
      ) : null}
    </div>
  );
}
