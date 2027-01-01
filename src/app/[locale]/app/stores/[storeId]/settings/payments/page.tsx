import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { merchantV2PaymentsShippingCopy } from "@/i18n/merchant-v2-payments-shipping";
import { myStoreCopy } from "@/i18n/my-store";
import { paymentsCopy } from "@/i18n/payments";
import { loadCheckoutPolicy, walletIsReady } from "@/modules/checkout";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { isMerchantWriter } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { getManualWalletSettings } from "@/modules/payments";
import { MerchantNotice } from "@/ui/merchant-v2";
import {
  CheckoutBlockedNoticeV2,
  CodSettingsV2,
  WalletSettingsV2,
  resolveCheckoutBlockedReasons,
  resolveCodEligibility,
} from "@/ui/merchant-v2/payments";
import paymentsStyles from "@/ui/merchant-v2/payments/payments.module.css";
import { SettingsHeadingV2 } from "@/ui/merchant-v2/settings";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantPaymentsSettingsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/payments">) {
  const guided = (await searchParams).guided === "launch";
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale, `/${locale}/app/stores/${storeId}/settings/payments`);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let store;
  let wallet;
  let viewer: boolean;
  let cashOnDelivery;
  let checkoutPolicy;
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    store = settings.settings;
    viewer = !isMerchantWriter(settings.access.role);
    cashOnDelivery = {
      enabled: settings.settings.cashOnDeliveryEnabled,
      revision: settings.settings.settingsRevision,
    };
    wallet = await getManualWalletSettings(db, principal, storeId);
    checkoutPolicy = await loadCheckoutPolicy(db, storeId);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const copy = myStoreCopy[locale];
  const identity = identityCopy[locale];
  const payments = paymentsCopy[locale];
  const dashboard = dashboardCopy[locale];
  const v2Copy = merchantV2PaymentsShippingCopy[locale];
  const readOnly = store.status === "suspended" || viewer;
  const pickup = checkoutPolicy.policy.fulfillment.method === "pickup";
  const walletReady = walletIsReady(wallet);

  const policySummary = {
    fulfillmentMethod: checkoutPolicy.policy.fulfillment.method,
    availableMethods: checkoutPolicy.policy.payments.availableMethods,
    pickupPaymentReason: checkoutPolicy.policy.payments.pickupPaymentReason,
    deliveryZoneSelection: checkoutPolicy.policy.delivery.zoneSelection,
    walletEnabled: wallet.enabled,
    walletReady,
    codEnabled: cashOnDelivery.enabled,
    storeStatus: store.status,
    readOnly,
  } as const;
  const blockedReasons = resolveCheckoutBlockedReasons(policySummary);
  const codEligibility = resolveCodEligibility(policySummary);
  const pickupBlocked = pickup && !walletReady;

  return (
    <div className={paymentsStyles.workspace} data-merchant-v2="payments-page">
      {!guided && (<SettingsHeadingV2 locale={locale} storeId={storeId} {...dashboard.pages.payments} />)}
      {store.status === "suspended" ? (
        <MerchantNotice className={paymentsStyles.noticeIsolate} tone="warning" icon="lock">
          {copy.suspended}
        </MerchantNotice>
      ) : viewer ? (
        <MerchantNotice className={paymentsStyles.noticeIsolate} tone="info" icon="lock">
          {identity.app.viewerNotice}
        </MerchantNotice>
      ) : null}
      <CheckoutBlockedNoticeV2
        locale={locale}
        storeId={storeId}
        reasons={blockedReasons}
        currentPage="payments"
        copy={v2Copy}
      />
      {pickup && !pickupBlocked ? (
        <MerchantNotice className={paymentsStyles.noticeIsolate} tone="info" icon="info">
          {copy.pickupWallet}
        </MerchantNotice>
      ) : null}
      <CodSettingsV2
        locale={locale}
        storeId={storeId}
        settings={cashOnDelivery}
        walletEnabled={wallet.enabled}
        walletReady={walletReady}
        fulfillmentMethod={checkoutPolicy.policy.fulfillment.method}
        eligibility={codEligibility}
        csrf={csrf}
        common={catalogCopy[locale].common}
        copy={payments.cod}
        v2Copy={v2Copy}
        errors={identity.errors}
        disabled={readOnly || pickup}
        unavailableNote={pickup ? copy.codDeliveryOnly : undefined}
      />
      <WalletSettingsV2
        storeId={storeId}
        settings={wallet}
        serverReady={walletReady}
        csrf={csrf}
        common={catalogCopy[locale].common}
        copy={payments.wallet}
        v2Copy={v2Copy}
        errors={identity.errors}
        disabled={readOnly}
        pickupImpact={pickup ? copy.pickupBlocked : undefined}
      />
    </div>
  );
}
