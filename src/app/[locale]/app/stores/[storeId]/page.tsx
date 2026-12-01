import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { AppError } from "@/modules/identity";
import { listCategories, listMerchantProducts } from "@/modules/catalog";
import {
  getStoreSettings,
  listShippingZones,
  type ShippingZone,
  type StoreSettings,
} from "@/modules/stores";
import { channelCopy } from "@/i18n/channel";
import { ordersCopy } from "@/i18n/orders";
import { getTelegramChannelStatus, managedBotsEnabled } from "@/modules/channels";
import { getManualWalletSettings } from "@/modules/payments";
import { getNotificationDeliveryOverview } from "@/modules/notifications";
import { notificationsCopy } from "@/i18n/notifications";
import { paymentsCopy } from "@/i18n/payments";
import { CategoryManager } from "@/ui/category-manager";
import { formatMoneyMinor } from "@/ui/money";
import { PageHeader } from "@/ui/page-header";
import { ProductCreateForm } from "@/ui/product-create-form";
import { ProductList } from "@/ui/product-list";
import { ReturnSection } from "@/ui/return-section";
import { ShippingZonesPanel } from "@/ui/shipping-zones-panel";
import { StoreSettingsForm } from "@/ui/store-settings-form";
import { NotificationBotPanel } from "@/ui/notification-bot-panel";
import { TelegramChannelPanel } from "@/ui/telegram-channel-panel";
import { WalletSettingsPanel } from "@/ui/wallet-settings-panel";
import { pageCsrfToken, requireUserPage } from "../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function StoreWorkspacePage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const { productCursor, return: returnSection } = await searchParams;
  const sectionAnchor = returnSection === "storefront"
    ? "channel-title"
    : returnSection === "merchant"
      ? "notifications-title"
      : null;
  const destination = sectionAnchor
    ? `/${locale}/app/stores/${storeId}?return=${returnSection}`
    : `/${locale}/app/stores/${storeId}`;
  const principal = await requireUserPage(locale, destination);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let settings: StoreSettings;
  let isStoreOwner: boolean;
  let storeStatus: "draft" | "active" | "suspended";
  let zones: ShippingZone[];
  let categories;
  let products;
  let channelStatus;
  let wallet;
  let notifications;
  try {
    const result = await getStoreSettings(db, principal, storeId);
    settings = result.settings;
    isStoreOwner = result.access.role === "owner";
    storeStatus = result.access.storeStatus;
    [zones, categories, products, channelStatus, wallet, notifications] = await Promise.all([
      listShippingZones(db, principal, storeId),
      listCategories(db, principal, storeId),
      listMerchantProducts(db, principal, storeId, { limit: 20, cursor: productCursor }),
      getTelegramChannelStatus(db, principal, storeId),
      getManualWalletSettings(db, principal, storeId),
      getNotificationDeliveryOverview(db, principal, storeId),
    ]);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const orders = ordersCopy[locale];
  const payments = paymentsCopy[locale];
  const notificationsText = notificationsCopy[locale];
  const readOnly = storeStatus === "suspended";
  const telegramApproved = process.env.TELEGRAM_LINKING_APPROVED === "true";
  const notificationBotApproved = process.env.TELEGRAM_NOTIFICATION_BOT_APPROVED === "true";

  return (
    <div className="shell auth-shell">
      <PageHeader
        locale={locale}
        path={`/app/stores/${storeId}`}
        copy={identity.common}
        errors={identity.errors}
        csrf={csrf}
        isAdmin={principal.isPlatformAdmin}
      />
      <main className="workspace-main">
        {sectionAnchor ? <ReturnSection anchor={sectionAnchor} /> : null}
        <div className="section-heading workspace-heading">
          <div>
            <p className="muted">{copy.preview.buyerView}</p>
            <h1>{locale === "ar" ? settings.nameAr || settings.name : settings.nameEn || settings.name}</h1>
            <p>
              <span className={`badge badge-${storeStatus}`}>{copy.labels.storeStatus[storeStatus]}</span>
            </p>
          </div>
          <div className="top-actions">
            <Link className="button" href={`/${locale}/app/stores/${storeId}/orders`}>
              {orders.common.title}
            </Link>
            <Link className="button button-secondary" href={`/${locale}/app/stores/${storeId}/preview`}>
              {copy.common.preview}
            </Link>
          </div>
        </div>

        <TelegramChannelPanel
          storeId={storeId}
          locale={locale}
          status={channelStatus}
          csrf={csrf}
          copy={channelCopy[locale]}
          errors={identity.errors}
          managed={managedBotsEnabled()}
          owner={isStoreOwner}
          approved={telegramApproved}
          disabled={readOnly}
        />

        <NotificationBotPanel
          storeId={storeId}
          locale={locale}
          initialOverview={notifications}
          csrf={csrf}
          copy={notificationsText}
          errors={identity.errors}
          managed={managedBotsEnabled()}
          owner={isStoreOwner}
          approved={notificationBotApproved}
          disabled={readOnly}
        />

        {readOnly ? (
          <SuspendedSummary
            locale={locale}
            settings={settings}
            wallet={wallet}
            zones={zones}
            categories={categories}
            products={products.items}
          />
        ) : (
          <div className="workspace-grid">
            <div className="workspace-stack">
              <StoreSettingsForm
                locale={locale}
                storeId={storeId}
                settings={settings}
                csrf={csrf}
                copy={copy.setup}
                common={copy.common}
                labels={copy.labels}
                errors={identity.errors}
                disabled={readOnly}
              />
              <section className="panel" aria-labelledby="products-title">
                <div className="section-heading-inline">
                  <div>
                    <h2 id="products-title">{copy.products.title}</h2>
                    <p className="muted">{copy.products.description}</p>
                  </div>
                </div>
                <ProductList
                  locale={locale}
                  storeId={storeId}
                  products={products.items}
                  copy={copy.products}
                  labels={copy.labels}
                />
                {products.nextCursor ? (
                  <Link
                    className="text-link"
                    href={`/${locale}/app/stores/${storeId}?productCursor=${encodeURIComponent(products.nextCursor)}`}
                  >
                    {copy.common.next}
                  </Link>
                ) : null}
              </section>
              <ProductCreateForm
                storeId={storeId}
                locale={locale}
                categories={categories}
                csrf={csrf}
                copy={copy.products}
                common={copy.common}
                errors={identity.errors}
                disabled={readOnly}
              />
            </div>
            <div className="workspace-stack">
              <WalletSettingsPanel
                storeId={storeId}
                settings={wallet}
                csrf={csrf}
                copy={payments.wallet}
                errors={identity.errors}
                disabled={readOnly}
              />
              <ShippingZonesPanel
                storeId={storeId}
                zones={zones}
                csrf={csrf}
                copy={copy.zones}
                common={copy.common}
                labels={copy.labels}
                errors={identity.errors}
                disabled={readOnly}
              />
              <CategoryManager
                storeId={storeId}
                categories={categories}
                csrf={csrf}
                copy={copy.categories}
                common={copy.common}
                labels={copy.labels}
                errors={identity.errors}
                disabled={readOnly}
              />
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function SuspendedSummary({
  locale,
  settings,
  wallet,
  zones,
  categories,
  products,
}: {
  locale: "ar" | "en";
  settings: StoreSettings;
  wallet: {
    enabled: boolean;
    recipientName: string;
    recipientPhone: string;
    expiryHours: number;
  };
  zones: ShippingZone[];
  categories: { id: string; nameAr: string; nameEn: string; enabled: boolean }[];
  products: Parameters<typeof ProductList>[0]["products"];
}) {
  const copy = catalogCopy[locale];
  const payments = paymentsCopy[locale];
  return (
    <div className="workspace-stack">
      <section className="panel">
        <h2>{copy.setup.title}</h2>
        <p className="form-notice">{copy.setup.suspendedNotice}</p>
        <dl className="detail-list">
          <div><dt>{copy.setup.nameAr}</dt><dd lang="ar">{settings.nameAr}</dd></div>
          <div><dt>{copy.setup.nameEn}</dt><dd lang="en">{settings.nameEn}</dd></div>
          <div><dt>{copy.setup.supportPhone}</dt><dd dir="ltr">{settings.supportPhone}</dd></div>
          <div><dt>{copy.setup.currency}</dt><dd>{settings.currency}</dd></div>
        </dl>
      </section>
      <section className="panel">
        <h2>{payments.wallet.title}</h2>
        <dl className="detail-list">
          <div>
            <dt>{payments.wallet.enabled}</dt>
            <dd>{wallet.enabled ? copy.labels.enabled : copy.labels.disabled}</dd>
          </div>
          <div>
            <dt>{payments.wallet.recipientName}</dt>
            <dd dir="auto">{wallet.recipientName || copy.common.noValue}</dd>
          </div>
          <div>
            <dt>{payments.wallet.recipientPhone}</dt>
            <dd dir="ltr">{wallet.recipientPhone || copy.common.noValue}</dd>
          </div>
          <div>
            <dt>{payments.wallet.expiryHours}</dt>
            <dd dir="ltr">{wallet.expiryHours}</dd>
          </div>
        </dl>
      </section>
      <section className="panel">
        <h2>{copy.zones.title}</h2>
        {zones.length === 0 ? <p className="muted">{copy.zones.noZones}</p> : (
          <ul className="entity-list">
            {zones.map((zone) => (
              <li key={zone.id}>
                <span className="entity-title">{locale === "ar" ? zone.nameAr : zone.nameEn}</span>
                <span className="muted">
                  {formatMoneyMinor(zone.feeMinor, locale, settings.currency)} ·{" "}
                  {zone.enabled ? copy.labels.enabled : copy.labels.disabled}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="panel">
        <h2>{copy.categories.title}</h2>
        <ul className="entity-list">
          {categories.map((category) => (
            <li key={category.id}>
              <span className="entity-title">{locale === "ar" ? category.nameAr : category.nameEn}</span>
              <span className="muted">{category.enabled ? copy.labels.enabled : copy.labels.disabled}</span>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel">
        <h2>{copy.products.title}</h2>
        <ProductList
          locale={locale}
          storeId={settings.id}
          products={products}
          copy={copy.products}
          labels={copy.labels}
        />
      </section>
    </div>
  );
}
