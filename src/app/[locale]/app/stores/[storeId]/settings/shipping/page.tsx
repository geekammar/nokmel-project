import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { shippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import { isStagingOptionalDeliveryAreaEnabled } from "@/shared/staging-delivery";
import { conversationsEnabled } from "@/modules/conversations";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import {
  auditShippingZoneConflicts,
  getShippingFulfillmentSettings,
  listShippingZones,
} from "@/modules/stores";
import { ShippingFulfillmentForm } from "@/ui/shipping-fulfillment-form";
import { StateMessage } from "@/ui/state-message";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { SettingsHeading } from "../settings-heading";

export const dynamic = "force-dynamic";

export default async function MerchantShippingFulfillmentSettingsPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/shipping">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale, `/${locale}/app/stores/${storeId}/settings/shipping`);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let settings;
  let zones;
  try {
    settings = await getShippingFulfillmentSettings(db, principal, storeId);
    zones = await listShippingZones(db, principal, storeId);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const copy = shippingFulfillmentCopy[locale];
  const catalog = catalogCopy[locale];
  const dashboard = dashboardCopy[locale];
  const readOnly = settings.readOnly;
  const conflicts = auditShippingZoneConflicts(zones);

  return (
    <div className="workspace-stack">
      <SettingsHeading locale={locale} storeId={storeId} {...dashboard.pages.shipping} />
      {settings.storeStatus === "suspended" ? <StateMessage kind="warning">{copy.readOnly}</StateMessage> : null}
      <ShippingFulfillmentForm
        locale={locale}
        storeId={storeId}
        settings={settings}
        zones={zones}
        conflicts={conflicts}
        csrf={csrf}
        copy={readOnly && settings.storeStatus !== "suspended" ? { ...copy, readOnly: identityCopy[locale].app.viewerNotice } : copy}
        zoneCopy={catalog.zones}
        zoneCommon={catalog.common}
        zoneLabels={catalog.labels}
        errors={identityCopy[locale].errors}
        disabled={readOnly}
        conversationsEnabled={conversationsEnabled(storeId)}
        optionalDefaultEnabled={isStagingOptionalDeliveryAreaEnabled()}
      />
    </div>
  );
}
