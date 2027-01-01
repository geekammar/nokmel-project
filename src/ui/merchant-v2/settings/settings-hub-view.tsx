import { TelegramLink } from "@/ui/telegram-link";
import type { CatalogCopy } from "@/i18n/catalog";
import type { ChannelCopy } from "@/i18n/channel";
import type { DashboardCopy } from "@/i18n/dashboard";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import type { myStoreCopy } from "@/i18n/my-store";

type MyStoreCopy = (typeof myStoreCopy)["ar"];
import {
  MerchantIcon,
  MerchantLinkButton,
  MerchantList,
  MerchantListRow,
  MerchantNotice,
  MerchantPageHeading,
  MerchantStatusBadge,
} from "../index";
import { StoreLinkPanelV2 } from "./store-link-panel-v2";
import styles from "./settings.module.css";

export type SettingsHubGroup = {
  id: string;
  title: string;
  entries: Array<{
    path: string;
    title: string;
    summary: string;
    icon: "edit" | "wallet" | "orders" | "conversations" | "products" | "help" | "clock" | "externalLink";
  }>;
};

/**
 * Rebuilt Settings Hub (M44 link, M46-M54 navigation, #storefront-sharing, #section-help).
 * Simple navigation hub — zero order-intake toggle, zero Discovery toggle.
 */
export function SettingsHubView({
  locale,
  storeId,
  storeName,
  storeStatus,
  defaultLocale,
  currency,
  buyerLink,
  buyerAvailability,
  groups,
  notificationBotActive,
  copy,
  catalog,
  settings,
  channelLabels,
  v2Copy,
}: {
  locale: Locale;
  storeId: string;
  storeName: string;
  storeStatus: "draft" | "active" | "suspended";
  defaultLocale: "ar" | "en";
  currency: "EGP";
  buyerLink: string | null;
  buyerAvailability: string;
  groups: SettingsHubGroup[];
  notificationBotActive: boolean;
  copy: MyStoreCopy;
  catalog: CatalogCopy;
  settings: DashboardCopy["settings"];
  channelLabels: ChannelCopy;
  v2Copy: MerchantV2SettingsCopy;
}) {
  const storeHref = `/${locale}/app/stores/${storeId}`;
  const settingsHref = `${storeHref}/settings`;
  const statusTone = storeStatus === "active" ? "success" : storeStatus === "suspended" ? "error" : "warning";

  return (
    <div className={styles.workspace} data-merchant-v2="settings-hub">
      <MerchantPageHeading title={settings.title} description={copy.description} />

      <section
        className={styles.identityCard}
        aria-labelledby="store-identity-title"
        data-merchant-v2="settings-hub-identity"
      >
        <div className={styles.identityTop}>
          <h2 id="store-identity-title" className={styles.identityName}>
            <bdi>{storeName}</bdi>
          </h2>
          <MerchantStatusBadge tone={statusTone} className={styles.badgeIsolate}>
            {catalog.labels.storeStatus[storeStatus]}
          </MerchantStatusBadge>
        </div>

        <p className={styles.identityMeta}>
          <span>
            {v2Copy.hubLanguageLabel}: <strong>{catalog.labels.locale[defaultLocale]}</strong>
          </span>
          <span>
            {v2Copy.hubCurrencyLabel}: <strong dir="ltr">{currency}</strong>
          </span>
        </p>

        {/* Strict Tab order preserved for parity: Preview -> Open store -> Share store */}
        <div className={styles.actionRow}>
          <MerchantLinkButton
            href={`${storeHref}/preview`}
            variant="secondary"
            compact
            data-merchant-v2="settings-preview-link"
          >
            {copy.previewStore}
          </MerchantLinkButton>
          {buyerLink ? (
            <TelegramLink
              className="button"
              href={buyerLink}
              style={{
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                minBlockSize: "44px",
                paddingInline: "1rem",
                borderRadius: "var(--mv2-radius)",
                background: "var(--mv2-primary)",
                color: "var(--mv2-on-primary)",
                fontSize: "var(--mv2-text-label)",
                fontWeight: 600,
                textDecoration: "none",
              }}
              data-merchant-v2="settings-open-store"
            >
              {copy.openStore}
            </TelegramLink>
          ) : null}
        </div>

        {buyerLink ? (
          <details className={styles.disclosure} data-merchant-v2="settings-share-disclosure">
            <summary
              id="storefront-sharing"
              tabIndex={0}
              className={`${styles.disclosureSummary} ${styles.shareSummary}`}
            >
              {copy.shareStore}
            </summary>
            <div className={styles.disclosureBody}>
              <StoreLinkPanelV2 link={buyerLink} copy={channelLabels} />
            </div>
          </details>
        ) : (
          <MerchantNotice className={styles.noticeIsolate} tone="info" icon="info">
            {buyerAvailability}
          </MerchantNotice>
        )}
      </section>

      {storeStatus !== "suspended" ? (
        <MerchantList>
          <MerchantListRow
            href={`${settingsHref}/storefront?customize=labels#storefront-labels-title`}
            title={locale === "ar" ? "تخصيص أزرار المتجر" : "Customize store buttons"}
            subtitle={locale === "ar" ? "اختر نشاطك وخصص المسميات مع معاينة مباشرة" : "Choose an activity, edit labels and preview"}
            leading={<MerchantIcon name="edit" size={18} />}
            leadingTone="primary"
            dataTestAttr="quick-customize-labels"
          />
        </MerchantList>
      ) : null}

      {groups.map(({ id, title, entries }) => (
        <section
          key={id}
          id={`section-${id}`}
          className={styles.hubGroup}
          aria-labelledby={id}
          data-merchant-v2={`settings-group-${id}`}
        >
          <h2 id={id} className={styles.groupTitle}>
            {title}
          </h2>
          <MerchantList>
            {entries.map((entry) => (
              <MerchantListRow
                key={entry.path}
                href={`${settingsHref}/${entry.path}`}
                leading={<MerchantIcon name={entry.icon} size={18} />}
                leadingTone="neutral"
                title={entry.title}
                subtitle={entry.summary}
              />
            ))}
          </MerchantList>
        </section>
      ))}

      {/* M54 — Nokmel Platform Help & Account (explicitly separated from store customer support) */}
      <section
        id="section-help"
        tabIndex={-1}
        className={styles.sectionCard}
        aria-labelledby="help-title"
        data-merchant-v2="m54-merchant-help"
      >
        <div className={styles.sectionHeader}>
          <h2 id="help-title" className={styles.groupTitle}>
            {copy.help}
          </h2>
        </div>
        <p className={styles.noteText}>{v2Copy.hubHelpSeparationNote}</p>
        {storeStatus === "active" ? (
          <MerchantNotice className={styles.noticeIsolate} tone="info" icon="info">
            {copy.refundHelp}
          </MerchantNotice>
        ) : null}
        {storeStatus === "suspended" ? (
          <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="lock">
            {copy.suspendedHelp}
          </MerchantNotice>
        ) : (
          <MerchantList>
            <MerchantListRow
              href={storeStatus === "draft" ? `${storeHref}#home-setup-title` : storeHref}
              leading={<MerchantIcon name="help" size={18} />}
              leadingTone="neutral"
              title={storeStatus === "draft" ? copy.setupHelp : copy.activeHelp}
            />
            {notificationBotActive ? (
              <MerchantListRow
                href={`${settingsHref}/telegram?return=delivery-status#notification-delivery-status`}
                leading={<MerchantIcon name="clock" size={18} />}
                leadingTone="neutral"
                title={copy.deliveryHelp}
              />
            ) : null}
            <MerchantListRow
              href={`${settingsHref}/storefront#store-support`}
              leading={<MerchantIcon name="conversations" size={18} />}
              leadingTone="neutral"
              title={v2Copy.hubSupportLink}
              subtitle={v2Copy.hubSupportSummary}
            />
          </MerchantList>
        )}
        <p className={styles.noteText}>
          {v2Copy.hubHelpAccountNote}
        </p>
      </section>
    </div>
  );
}
