import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { myStoreCopy } from "@/i18n/my-store";
import { AppError } from "@/modules/identity";
import { conversationsEnabled } from "@/modules/conversations";
import { getStoreSettings, listEnabledShippingZones } from "@/modules/stores";
import { ReturnSection } from "@/ui/return-section";
import { StoreSettingsForm } from "@/ui/store-settings-form";
import { StateMessage } from "@/ui/state-message";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { SettingsHeading } from "../settings-heading";

export const dynamic = "force-dynamic";

export default async function MerchantStorefrontSettingsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/storefront">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const showShipping = (await searchParams).return === "storefront";
  const destination = `/${locale}/app/stores/${storeId}/settings/storefront${showShipping ? "?return=storefront" : ""}`;
  const principal = await requireUserPage(locale, destination);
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
      <SettingsHeading locale={locale} storeId={storeId} {...dashboard.pages.storefront}>
        <p>
          <Link className="text-link" href={`/${locale}/app/stores/${storeId}/preview`}>
            {copy.common.preview}
          </Link>
        </p>
      </SettingsHeading>
      {readOnly ? <StateMessage kind="warning">{myStoreCopy[locale].suspended}</StateMessage> : null}
      {showShipping ? <ReturnSection anchor="telegram-shipping" /> : null}
      <StoreSettingsForm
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
        pickup={settings.fulfillmentMethod === "pickup"}
        showShipping={showShipping}
        conversationsEnabled={conversationsEnabled(storeId)}
      />
    </div>
  );
}
