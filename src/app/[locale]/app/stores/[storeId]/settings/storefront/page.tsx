import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { mediaUploadsEnabled } from "@/modules/media";
import { AppError } from "@/modules/identity";
import { getStoreSettings, listEnabledShippingZones } from "@/modules/stores";
import { StoreSettingsForm } from "@/ui/store-settings-form";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantStorefrontSettingsPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/storefront">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let settings;
  try {
    settings = (await getStoreSettings(db, principal, storeId)).settings;
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const dashboard = dashboardCopy[locale];
  const shippingZones = await listEnabledShippingZones(db, storeId);
  const readOnly = settings.status === "suspended";

  return (
    <div className="workspace-stack">
      <div className="section-heading store-heading">
        <p>
          <Link className="text-link workspace-back" href={`/${locale}/app/stores/${storeId}/settings`}>
            {copy.common.back}
          </Link>
        </p>
        <h1>{dashboard.pages.storefront.title}</h1>
        <p className="muted">{dashboard.pages.storefront.description}</p>
        <p>
          <Link className="text-link" href={`/${locale}/app/stores/${storeId}/preview`}>
            {copy.common.preview}
          </Link>
        </p>
      </div>
      <StoreSettingsForm
        mediaAvailable={mediaUploadsEnabled()}
        locale={locale}
        storeId={storeId}
        settings={settings}
        shippingZones={shippingZones.map((zone) => ({ id: zone.id, name: locale === "ar" ? zone.nameAr : zone.nameEn, feeMinor: zone.feeMinor }))}
        csrf={csrf}
        copy={copy.setup}
        common={copy.common}
        labels={copy.labels}
        errors={identity.errors}
        disabled={readOnly}
      />
    </div>
  );
}
