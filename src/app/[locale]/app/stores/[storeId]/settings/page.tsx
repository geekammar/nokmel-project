import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { catalogCopy } from "@/i18n/catalog";
import { channelCopy } from "@/i18n/channel";
import { dashboardCopy } from "@/i18n/dashboard";
import { isLocale } from "@/i18n/locale";
import { myStoreCopy } from "@/i18n/my-store";
import { shippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import { getNotificationBotStatus, getTelegramChannelStatus } from "@/modules/channels";
import { loadCheckoutPolicy } from "@/modules/checkout";
import { isStoreRouteUnavailable } from "../../../../_lib/store-route-unavailable";
import { classifyShippingPricing, getStoreSettings, listEnabledShippingZones } from "@/modules/stores";
import { formatMoneyMinor } from "@/ui/money";
import { StoreLinkPanel } from "@/ui/store-link-panel";
import { PageHeading, SettingsNavigationRow } from "@/ui/dashboard-primitives";
import { requireUserPage } from "../../../../_lib/page-session";
import styles from "./settings.module.css";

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
  const catalog = catalogCopy[locale];
  const settings = dashboardCopy[locale].settings;
  const fulfillment = shippingFulfillmentCopy[locale];
  const name = (locale === "ar" ? store.nameAr : store.nameEn) || store.name;
  const buyerLink = store.status === "active" ? channel.connection?.buyerLink : null;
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
  const pricingLabel = pricingMode === null ? copy.invalidShippingGroup
    : pricingMode === "free" ? copy.shippingFree
    : pricingMode === "fixed" ? `${copy.shippingFlat}: ${formatMoneyMinor(defaultZone!.feeMinor, locale, store.currency)}`
    : defaultZone ? `${copy.shippingGroup}: ${locale === "ar" ? defaultZone.nameAr : defaultZone.nameEn}`
    : zones.some(zone => !zone.flatRate) ? copy.shippingZones : copy.noShippingZones;
  const shippingSummary = pickup
    ? fulfillmentLabel
    : `${fulfillmentLabel} · ${pricingLabel ?? ""}`;

  const storeBot = channel.connection?.status;
  const notificationBot = notifications.bot?.status;
  const groups = [
    {
      id: "customer-experience",
      title: copy.customerExperience,
      entries: [
        { path: "storefront", title: settings.storefront.title, summary: settings.storefront.description },
      ],
    },
    {
      id: "sales-operations",
      title: copy.salesOperations,
      entries: [
        {
          path: "fulfillment", title: settings.salesProcess.title,
          summary: `${fulfillmentLabel} · ${policy.inventory.trackingEnabled ? copy.inventoryOn : copy.inventoryOff}`,
        },
        {
          path: "shipping", title: settings.shipping.title, summary: shippingSummary,
        },
        {
          path: "payments", title: settings.payments.title,
          summary: policy.payments.pickupPaymentReason ? copy.pickupBlocked
            : paymentMethods.length ? new Intl.ListFormat(locale).format(paymentMethods) : copy.noPayment,
        },
      ],
    },
    {
      id: "channels-and-communication",
      title: copy.channels,
      entries: [
        {
          path: "telegram?return=storefront#channel-title", title: copy.storeBot,
          summary: storeBot === "active"
            ? (channel.connection?.buyerLink ? copy.linked : copy.connectionNeedsAttention)
            : storeBot === "linking" ? copy.linking
            : storeBot === "suspended" ? copy.connectionSuspended : copy.unlinked,
        },
        {
          path: "telegram?return=merchant#notifications-title", title: copy.notificationBot,
          summary: notificationBot === "active" ? copy.linked : notificationBot === "linking" ? copy.linking
            : notificationBot === "revoked" ? copy.connectionRevoked : copy.unlinked,
        },
      ],
    },
  ];
  const channelLabels = channelCopy[locale];

  return (
    <div className={`${styles.hub} workspace-stack`}>
      <PageHeading title={settings.title} description={copy.description} />
      <nav className={styles.jump} aria-label={copy.settingsSections}>
        {groups.map(({ id, title }) => (
          <a key={id} className="button button-secondary" href={`#section-${id}`}>{title}</a>
        ))}
        <a className="button button-secondary" href="#section-help">{copy.help}</a>
      </nav>
      <section className={`panel ${styles.identity}`} aria-labelledby="store-identity-title">
        <div className={styles.identityHeading}>
          <h2 id="store-identity-title"><bdi>{name}</bdi></h2>
          <span className={`badge badge-${store.status}`}>{catalog.labels.storeStatus[store.status]}</span>
        </div>
        <p className="muted">
          {copy.storefrontLanguage}: {catalog.labels.locale[store.defaultLocale]}
        </p>
        <div className={styles.actions}>
          <Link className="button button-secondary" href={`${storeHref}/preview`}>{copy.previewStore}</Link>
          {buyerLink ? <a className="button" href={buyerLink}>{copy.openStore}</a> : null}
        </div>
        {buyerLink ? (
          <details id="storefront-sharing" tabIndex={-1} className={styles.share}>
            <summary>{copy.shareStore}</summary>
            <StoreLinkPanel link={buyerLink} copy={channelLabels} />
          </details>
        ) : <p className="form-note">{buyerAvailability}</p>}
      </section>
      {groups.map(({ id, title, entries }) => (
        <section key={id} id={`section-${id}`} className={styles.group} aria-labelledby={id}>
          <h2 id={id}>{title}</h2>
          <ul className="settings-list">
            {entries.map((entry) => (
              <li key={entry.path}>
                <SettingsNavigationRow
                  href={`${settingsHref}/${entry.path}`}
                  title={entry.title}
                  description={entry.summary}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section id="section-help" tabIndex={-1} className={`panel ${styles.group}`} aria-labelledby="help-title">
        <h2 id="help-title">{copy.help}</h2>
        {store.status === "active" ? <p className="form-note">{copy.refundHelp}</p> : null}
        {store.status === "suspended" ? (
          <p className="form-note">{copy.suspendedHelp}</p>
        ) : (
          <ul className="settings-list">
            <li>
              <SettingsNavigationRow
                href={store.status === "draft" ? `${storeHref}#home-setup-title` : storeHref}
                title={store.status === "draft" ? copy.setupHelp : copy.activeHelp}
              />
            </li>
            {notificationBot === "active" ? (
              <li>
                <SettingsNavigationRow
                  href={`${settingsHref}/telegram?return=delivery-status#notification-delivery-status`}
                  title={copy.deliveryHelp}
                />
              </li>
            ) : null}
          </ul>
        )}
      </section>
    </div>
  );
}
