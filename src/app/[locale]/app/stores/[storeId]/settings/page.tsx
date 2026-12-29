import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { catalogCopy } from "@/i18n/catalog";
import { channelCopy } from "@/i18n/channel";
import { dashboardCopy } from "@/i18n/dashboard";
import { isLocale } from "@/i18n/locale";
import { merchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import { myStoreCopy } from "@/i18n/my-store";
import { shippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import { getNotificationBotStatus, getTelegramChannelStatus } from "@/modules/channels";
import { loadCheckoutPolicy } from "@/modules/checkout";
import { classifyShippingPricing, getStoreSettings, listEnabledShippingZones } from "@/modules/stores";
import { SettingsHubView, type SettingsHubGroup } from "@/ui/merchant-v2/settings";
import { formatMoneyMinor } from "@/ui/money";
import { requireUserPage } from "../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../_lib/store-route-unavailable";

export const dynamic = "force-dynamic";

export default async function MerchantSettingsPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/settings">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const storeHref = `/${locale}/app/stores/${storeId}`;
  const settingsHref = `${storeHref}/settings`;
  const principal = await requireUserPage(locale, settingsHref);
  const db = database();
  let store;
  let checkout;
  let channel;
  let notifications;
  let zones;
  try {
    ({ settings: store } = await getStoreSettings(db, principal, storeId));
    [checkout, channel, notifications, zones] = await Promise.all([
      loadCheckoutPolicy(db, storeId),
      getTelegramChannelStatus(db, principal, storeId),
      getNotificationBotStatus(db, principal, storeId),
      listEnabledShippingZones(db, storeId, { includeFlatRate: true }),
    ]);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const copy = myStoreCopy[locale];
  const v2Copy = merchantV2SettingsCopy[locale];
  const catalog = catalogCopy[locale];
  const settings = dashboardCopy[locale].settings;
  const fulfillment = shippingFulfillmentCopy[locale];
  const name = (locale === "ar" ? store.nameAr : store.nameEn) || store.name;
  const buyerLink = store.status === "active" ? channel.connection?.buyerLink ?? null : null;
  const buyerAvailability = {
    active: copy.noBuyerLink,
    draft: copy.draft,
    suspended: copy.suspended,
  }[store.status];
  const { policy } = checkout;
  const pickup = policy.fulfillment.method === "pickup";
  const paymentMethods = policy.payments.availableMethods.map((method) =>
    method === "cod" ? copy.cod : copy.wallet,
  );
  const defaultZone = zones.find((zone) => zone.id === policy.delivery.defaultZoneId);
  const fulfillmentLabel = pickup ? fulfillment.pickup : fulfillment.delivery;
  const pricingMode = classifyShippingPricing(policy.delivery.defaultZoneId, defaultZone);
  const pricingLabel =
    pricingMode === null
      ? copy.invalidShippingGroup
      : pricingMode === "free"
        ? copy.shippingFree
        : pricingMode === "fixed"
          ? `${copy.shippingFlat}: ${formatMoneyMinor(defaultZone!.feeMinor, locale, store.currency)}`
          : defaultZone
            ? `${copy.shippingGroup}: ${locale === "ar" ? defaultZone.nameAr : defaultZone.nameEn}`
            : zones.some((zone) => !zone.flatRate)
              ? copy.shippingZones
              : copy.noShippingZones;
  const shippingSummary = pickup
    ? fulfillmentLabel
    : `${fulfillmentLabel} · ${pricingLabel ?? ""}`;

  const storeBot = channel.connection?.status;
  const notificationBot = notifications.bot?.status;

  const groups: SettingsHubGroup[] = [
    {
      id: "customer-experience",
      title: copy.customerExperience,
      entries: [
        {
          path: "storefront",
          title: settings.storefront.title,
          summary: settings.storefront.description,
          icon: "edit",
        },
        {
          path: "storefront#store-support",
          title: v2Copy.hubSupportLink,
          summary: v2Copy.hubSupportSummary,
          icon: "help",
        },
      ],
    },
    {
      id: "sales-operations",
      title: copy.salesOperations,
      entries: [
        {
          path: "fulfillment",
          title: settings.salesProcess.title,
          summary: `${fulfillmentLabel} · ${policy.inventory.trackingEnabled ? copy.inventoryOn : copy.inventoryOff}`,
          icon: "orders",
        },
        {
          path: "shipping",
          title: settings.shipping.title,
          summary: shippingSummary,
          icon: "products",
        },
        {
          path: "payments",
          title: settings.payments.title,
          summary: policy.payments.pickupPaymentReason
            ? copy.pickupBlocked
            : paymentMethods.length
              ? new Intl.ListFormat(locale).format(paymentMethods)
              : copy.noPayment,
          icon: "wallet",
        },
      ],
    },
    {
      id: "channels-and-communication",
      title: copy.channels,
      entries: [
        {
          path: "telegram?return=storefront#channel-title",
          title: copy.storeBot,
          summary:
            storeBot === "active"
              ? channel.connection?.buyerLink
                ? copy.linked
                : copy.connectionNeedsAttention
              : storeBot === "linking"
                ? copy.linking
                : storeBot === "suspended"
                  ? copy.connectionSuspended
                  : copy.unlinked,
          icon: "externalLink",
        },
        {
          path: "telegram?return=merchant#notifications-title",
          title: copy.notificationBot,
          summary:
            notificationBot === "active"
              ? copy.linked
              : notificationBot === "linking"
                ? copy.linking
                : notificationBot === "revoked"
                  ? copy.connectionRevoked
                  : copy.unlinked,
          icon: "conversations",
        },
      ],
    },
  ];

  return (
    <SettingsHubView
      locale={locale}
      storeId={storeId}
      storeName={name}
      storeStatus={store.status}
      defaultLocale={store.defaultLocale}
      currency={store.currency}
      buyerLink={buyerLink}
      buyerAvailability={buyerAvailability}
      groups={groups}
      notificationBotActive={notificationBot === "active"}
      copy={copy}
      catalog={catalog}
      settings={settings}
      channelLabels={channelCopy[locale]}
      v2Copy={v2Copy}
    />
  );
}
