import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { dashboardCopy } from "@/i18n/dashboard";
import { identityCopy } from "@/i18n/identity";
import { myStoreCopy } from "@/i18n/my-store";
import { paymentsCopy } from "@/i18n/payments";
import { walletIsReady } from "@/modules/checkout";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { isMerchantWriter } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { getManualWalletSettings } from "@/modules/payments";
import { CashOnDeliverySettingsPanel } from "@/ui/cash-on-delivery-settings-panel";
import { WalletSettingsPanel } from "@/ui/wallet-settings-panel";
import { StateMessage } from "@/ui/state-message";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { SettingsHeading } from "../settings-heading";

export const dynamic = "force-dynamic";

export default async function MerchantPaymentsSettingsPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/settings/payments">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale, `/${locale}/app/stores/${storeId}/settings/payments`);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let store;
  let wallet;
  let viewer: boolean;
  let cashOnDelivery;
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    store = settings.settings;
    viewer = !isMerchantWriter(settings.access.role);
    cashOnDelivery = {
      enabled: settings.settings.cashOnDeliveryEnabled,
      revision: settings.settings.settingsRevision,
    };
    wallet = await getManualWalletSettings(db, principal, storeId);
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
  const readOnly = store.status === "suspended" || viewer;
  const pickup = store.fulfillmentMethod === "pickup";
  const pickupBlocked = pickup && !walletIsReady(wallet);

  return (
    <div className="workspace-stack">
      <SettingsHeading locale={locale} storeId={storeId} {...dashboard.pages.payments} />
      {store.status === "suspended" ? <StateMessage kind="warning">{copy.suspended}</StateMessage> : null}
      {pickup ? (
        <StateMessage kind={pickupBlocked ? "warning" : "info"}>
          {pickupBlocked ? copy.pickupBlocked : copy.pickupWallet}
        </StateMessage>
      ) : null}
      <CashOnDeliverySettingsPanel
        storeId={storeId}
        settings={cashOnDelivery}
        walletEnabled={wallet.enabled}
        csrf={csrf}
        common={catalogCopy[locale].common}
        copy={payments.cod}
        errors={identity.errors}
        disabled={readOnly || pickup}
        unavailableNote={pickup ? copy.codDeliveryOnly : undefined}
      />
      <WalletSettingsPanel
        storeId={storeId}
        settings={wallet}
        csrf={csrf}
        common={catalogCopy[locale].common}
        copy={payments.wallet}
        errors={identity.errors}
        disabled={readOnly}
        pickupImpact={pickup ? copy.pickupBlocked : undefined}
      />
    </div>
  );
}
