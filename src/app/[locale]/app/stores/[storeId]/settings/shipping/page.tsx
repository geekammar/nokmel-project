import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { merchantV2PaymentsShippingCopy } from "@/i18n/merchant-v2-payments-shipping";
import { shippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import { isStagingOptionalDeliveryAreaEnabled } from "@/shared/staging-delivery";
import { loadCheckoutPolicy } from "@/modules/checkout";
import { conversationsEnabled } from "@/modules/conversations";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import {
  auditShippingZoneConflicts,
  getShippingFulfillmentSettings,
  listShippingZones,
} from "@/modules/stores";
import { MerchantNotice } from "@/ui/merchant-v2";
import {
  CheckoutBlockedNoticeV2,
  resolveCheckoutBlockedReasons,
} from "@/ui/merchant-v2/payments";
import { SettingsHeadingV2 } from "@/ui/merchant-v2/settings";
import { ShippingFulfillmentV2 } from "@/ui/merchant-v2/shipping";
import shippingStyles from "@/ui/merchant-v2/shipping/shipping.module.css";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantShippingFulfillmentSettingsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/shipping">) {
  const guided = (await searchParams).guided === "launch";
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale, `/${locale}/app/stores/${storeId}/settings/shipping`);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let settings;
  let zones;
  let checkoutPolicy;
  try {
    settings = await getShippingFulfillmentSettings(db, principal, storeId);
    zones = await listShippingZones(db, principal, storeId);
    checkoutPolicy = await loadCheckoutPolicy(db, storeId);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const copy = shippingFulfillmentCopy[locale];
  const v2Copy = merchantV2PaymentsShippingCopy[locale];
  const catalog = catalogCopy[locale];
  const dashboard = dashboardCopy[locale];
  const readOnly = settings.readOnly;
  const conflicts = auditShippingZoneConflicts(zones);
  const blockedReasons = resolveCheckoutBlockedReasons({
    fulfillmentMethod: checkoutPolicy.policy.fulfillment.method,
    availableMethods: checkoutPolicy.policy.payments.availableMethods,
    pickupPaymentReason: checkoutPolicy.policy.payments.pickupPaymentReason,
    deliveryZoneSelection: checkoutPolicy.policy.delivery.zoneSelection,
    walletEnabled: settings.wallet.enabled,
    walletReady: settings.wallet.ready,
    codEnabled: checkoutPolicy.policy.payments.availableMethods.includes("cod"),
    storeStatus: settings.storeStatus,
    readOnly,
  });

  return (
    <div className={shippingStyles.workspace} data-merchant-v2="shipping-page">
      {!guided && (<SettingsHeadingV2 locale={locale} storeId={storeId} {...dashboard.pages.shipping} />)}
      {settings.storeStatus === "suspended" ? (
        <MerchantNotice className={shippingStyles.noticeIsolate} tone="warning" icon="lock">
          {copy.readOnly}
        </MerchantNotice>
      ) : null}
      <CheckoutBlockedNoticeV2
        locale={locale}
        storeId={storeId}
        reasons={blockedReasons}
        currentPage="shipping"
        copy={v2Copy}
      />
      <ShippingFulfillmentV2
        locale={locale}
        storeId={storeId}
        settings={settings}
        zones={zones}
        conflicts={conflicts}
        csrf={csrf}
        copy={
          readOnly && settings.storeStatus !== "suspended"
            ? { ...copy, readOnly: identityCopy[locale].app.viewerNotice }
            : copy
        }
        v2Copy={v2Copy}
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
