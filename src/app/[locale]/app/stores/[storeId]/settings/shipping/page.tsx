import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { myStoreCopy } from "@/i18n/my-store";
import { AppError } from "@/modules/identity";
import { getStoreSettings, listShippingZones } from "@/modules/stores";
import { ShippingZonesPanel } from "@/ui/shipping-zones-panel";
import { StateMessage } from "@/ui/state-message";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { SettingsHeading } from "../settings-heading";

export const dynamic = "force-dynamic";

export default async function MerchantShippingSettingsPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/shipping">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale, `/${locale}/app/stores/${storeId}/settings/shipping`);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let store;
  let zones;
  try {
    ({ settings: store } = await getStoreSettings(db, principal, storeId));
    zones = await listShippingZones(db, principal, storeId);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const dashboard = dashboardCopy[locale];
  const settingsCopy = myStoreCopy[locale];
  const readOnly = store.status === "suspended";
  const pickup = store.fulfillmentMethod === "pickup";

  return (
    <div className="workspace-stack">
      <SettingsHeading locale={locale} storeId={storeId} {...dashboard.pages.shipping} />
      {readOnly ? <StateMessage kind="warning">{settingsCopy.suspended}</StateMessage> : null}
      {pickup ? <StateMessage kind="info">{settingsCopy.pickupShipping}</StateMessage> : null}
      {!pickup && !readOnly ? (
        <Link className="text-link workspace-back" href={`/${locale}/app/stores/${storeId}/settings/storefront?return=storefront#telegram-shipping`}>
          {settingsCopy.shippingPricing}
        </Link>
      ) : null}
      <ShippingZonesPanel
        storeId={storeId}
        zones={zones}
        csrf={csrf}
        copy={copy.zones}
        common={copy.common}
        labels={copy.labels}
        errors={identity.errors}
        disabled={readOnly || pickup}
        otherAreaFeeMinor={store.otherAreaShippingFeeMinor}
      />
    </div>
  );
}
