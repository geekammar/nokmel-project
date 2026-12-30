import Link from "next/link";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2ConversationsCopy } from "@/i18n/merchant-v2-conversations";
import type { RouteReadinessDto } from "@/ui/conversation-types";
import { MerchantIcon, MerchantNotice } from "../index";
import { EndpointBadgeV2 } from "./conversation-badges-v2";
import styles from "./conversations.module.css";

/**
 * M43: Conversation Route Readiness Panel.
 * Separates merchant notification path from buyer reply path, keeps Merchant Assistant
 * optional for dashboard inbox, and links safely to the existing Telegram pairing anchor
 * and existing M44 storefront support phone settings.
 */
export function RouteReadinessPanelV2({
  readiness,
  storeId,
  locale,
  copy,
  v2Copy,
  showBuyer,
}: {
  readiness: RouteReadinessDto;
  storeId: string;
  locale: Locale;
  copy: ConversationsCopy;
  v2Copy: MerchantV2ConversationsCopy;
  showBuyer: boolean;
}) {
  const noRecipient = readiness.primary === "dashboard";
  const pairingHref = `/${locale}/app/stores/${storeId}/settings/telegram#conversation-pairing`;
  const supportHref = `/${locale}/app/stores/${storeId}/settings/storefront#store-support`;

  return (
    <section
      className={`readiness-panel ${styles.readinessCard}`}
      aria-labelledby="readiness-title"
      data-merchant-v2="m43-route-readiness"
    >
      <div className={styles.headerTopRow}>
        <div>
          <h2 id="readiness-title" className={styles.sectionTitle}>
            {copy.readiness.title}
          </h2>
          <p className={styles.subtitle}>{copy.readiness.description}</p>
        </div>
        <Link className={styles.inlineLink} href={pairingHref} data-merchant-v2="m43-open-pairing">
          <span>{copy.readiness.openSettings}</span>
          <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={16} />
        </Link>
      </div>

      {noRecipient || readiness.merchantRelayDisabled ? (
        <MerchantNotice className={`form-notice ${styles.noticeIsolate}`} tone="warning" icon="warning">
          {readiness.merchantRelayDisabled ? copy.readiness.status.disabled : copy.readiness.noRecipient}
        </MerchantNotice>
      ) : null}

      {showBuyer ? (
        <div className={styles.readinessItem}>
          <h3 className={styles.readinessLabel}>{copy.readiness.buyerTitle}</h3>
          <MerchantNotice
            tone={readiness.buyerReply.status === "ready" ? "success" : "warning"}
            icon={readiness.buyerReply.status === "ready" ? "checkCircle" : "warning"}
          >
            {readiness.buyerReply.status === "ready"
              ? copy.readiness.buyerReady
              : copy.readiness.buyerUnavailable}
          </MerchantNotice>
        </div>
      ) : null}

      <p className={styles.noteText}>{v2Copy.scopeNote}</p>

      <details className={`merchant-readiness-details ${styles.disclosure}`} data-merchant-v2="m43-readiness-details">
        <summary className={styles.disclosureSummary}>
          <span>{v2Copy.readinessDetailsToggle}</span>
          <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={16} />
        </summary>
        <div className={styles.disclosureBody}>
          <dl className={`readiness-grid ${styles.readinessGrid}`}>
            <div className={styles.readinessItem}>
              <dt className={styles.readinessLabel}>{copy.readiness.primary}</dt>
              <dd className={styles.readinessValue}>
                {readiness.primary === "notification_bot"
                  ? copy.readiness.notificationBot
                  : readiness.primary === "store_bot"
                    ? copy.readiness.storeBot
                    : copy.readiness.dashboard}
              </dd>
            </div>
            <div className={styles.readinessItem}>
              <dt className={styles.readinessLabel}>{copy.readiness.notificationBot}</dt>
              <dd className={styles.readinessValue}>
                <EndpointBadgeV2 status={readiness.notificationBot.status} copy={copy} />
              </dd>
            </div>
            <div className={styles.readinessItem}>
              <dt className={styles.readinessLabel}>{copy.readiness.storeBot}</dt>
              <dd className={styles.readinessValue}>
                <EndpointBadgeV2 status={readiness.storeBot.status} copy={copy} />
              </dd>
            </div>
            <div className={styles.readinessItem}>
              <dt className={styles.readinessLabel}>{copy.readiness.storeFallback}</dt>
              <dd className={styles.readinessValue}>
                {readiness.storeBotFallbackEnabled ? copy.readiness.yes : copy.readiness.no}
              </dd>
            </div>
            <div className={styles.readinessItem}>
              <dt className={styles.readinessLabel}>{copy.readiness.consent}</dt>
              <dd className={styles.readinessValue}>
                {copy.readiness.notificationBot}: {readiness.notificationBot.consented ? copy.readiness.yes : copy.readiness.no}
                {" · "}
                {copy.readiness.storeBot}: {readiness.storeBot.consented ? copy.readiness.yes : copy.readiness.no}
              </dd>
            </div>
            <div className={styles.readinessItem}>
              <dt className={styles.readinessLabel}>{copy.readiness.tested}</dt>
              <dd className={styles.readinessValue}>
                {copy.readiness.notificationBot}: {readiness.notificationBot.tested ? copy.readiness.yes : copy.readiness.no}
              </dd>
            </div>
          </dl>

          {readiness.storeBot.status === "fallback_off" ? (
            <p className={styles.noteText}>{copy.readiness.fallbackOffHint}</p>
          ) : null}

          <div className={styles.readinessItem}>
            <h3 className={styles.readinessLabel}>{copy.readiness.deliveryHealth}</h3>
            <dl className={styles.healthGrid}>
              <div className={styles.healthCell}>
                <dt className={styles.readinessLabel}>{copy.readiness.pending}</dt>
                <dd className={styles.healthNum} dir="ltr">{readiness.deliveryHealth.pending}</dd>
              </div>
              <div className={styles.healthCell}>
                <dt className={styles.readinessLabel}>{copy.readiness.sent}</dt>
                <dd className={styles.healthNum} dir="ltr">{readiness.deliveryHealth.sent}</dd>
              </div>
              <div className={styles.healthCell}>
                <dt className={styles.readinessLabel}>{copy.readiness.failed}</dt>
                <dd className={styles.healthNum} dir="ltr">{readiness.deliveryHealth.failed}</dd>
              </div>
              <div className={styles.healthCell}>
                <dt className={styles.readinessLabel}>{copy.readiness.unknown}</dt>
                <dd className={styles.healthNum} dir="ltr">{readiness.deliveryHealth.unknown}</dd>
              </div>
            </dl>
          </div>
        </div>
      </details>

      {readiness.primary === "dashboard" || readiness.merchantRelayDisabled ? (
        <p className={styles.noteText}>{copy.readiness.setupHint}</p>
      ) : null}

      <div className={styles.supportStrip}>
        <p className={styles.noteText}>{v2Copy.supportSettingsHint}</p>
        <Link className={styles.inlineLink} href={supportHref} data-merchant-v2="m44-support-settings-link">
          <MerchantIcon name="help" size={16} />
          <span>{v2Copy.supportSettingsLink}</span>
        </Link>
      </div>
    </section>
  );
}
