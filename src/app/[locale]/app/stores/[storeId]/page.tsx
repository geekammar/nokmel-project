import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { AppError } from "@/modules/identity";
import { getStoreSettings, type StoreSettings } from "@/modules/stores";
import { requireUserPage } from "../../../_lib/page-session";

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

  const principal = await requireUserPage(locale);

  let settings: StoreSettings;
  try {
    settings = (await getStoreSettings(database(), principal, storeId)).settings;
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const dashboard = dashboardCopy[locale];
  const storeName = locale === "ar"
    ? settings.nameAr || settings.name
    : settings.nameEn || settings.name;
  const readOnly = settings.status === "suspended";

  return (
    <div className="section-heading workspace-heading store-heading">
      <div>
        <h1 dir="auto">{storeName}</h1>
        <p className="muted">{dashboard.home.description}</p>
        <p>
          <span className={`badge badge-${settings.status}`}>
            {copy.labels.storeStatus[settings.status]}
          </span>
        </p>
        {readOnly ? <p className="form-notice">{dashboard.home.readOnly}</p> : null}
      </div>
      <div className="top-actions">
        <Link className="button button-secondary" href={`/${locale}/app/stores/${storeId}/preview`}>
          {copy.common.preview}
        </Link>
      </div>
    </div>
  );
}
