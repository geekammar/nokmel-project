import type { Locale } from "@/i18n/locale";
import type { MerchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import type { myStoreCopy } from "@/i18n/my-store";
import type { AssistantConnectionState, NotificationsCopy } from "@/i18n/notifications";
import { MerchantIcon, MerchantStatusBadge, type StatusTone } from "../index";
import styles from "./telegram.module.css";

type MyStoreCopy = (typeof myStoreCopy)["ar"];

export type StoreBotHubSummary = "connected" | "needs_attention" | "linking" | "suspended" | "unlinked";

function storeBotBadge(
  summary: StoreBotHubSummary,
  locale: Locale,
  storeCopy: MyStoreCopy,
): { tone: StatusTone; text: string; icon: "checkCircle" | "warning" | "clock" | "circle" } {
  const ar = locale === "ar";
  switch (summary) {
    case "connected":
      return { tone: "success", text: ar ? "متصل" : "Connected", icon: "checkCircle" };
    case "needs_attention":
      return { tone: "warning", text: storeCopy.connectionNeedsAttention, icon: "warning" };
    case "linking":
      return { tone: "info", text: ar ? "قيد الربط" : "Linking", icon: "clock" };
    case "suspended":
      return { tone: "warning", text: storeCopy.connectionSuspended, icon: "warning" };
    default:
      return { tone: "neutral", text: ar ? "غير مربوط" : "Not linked", icon: "circle" };
  }
}

function assistantBadge(
  state: AssistantConnectionState,
  notificationsCopy: NotificationsCopy,
): { tone: StatusTone; text: string; icon: "checkCircle" | "warning" | "clock" | "circle" | "info" } {
  switch (state) {
    case "ready":
      return { tone: "info", text: notificationsCopy.states.ready, icon: "info" };
    case "connected_untested":
      return { tone: "warning", text: notificationsCopy.states.connected_untested, icon: "warning" };
    case "attention":
      return { tone: "warning", text: notificationsCopy.states.attention, icon: "warning" };
    case "revoked":
      return { tone: "warning", text: notificationsCopy.states.revoked, icon: "warning" };
    case "creating":
    case "awaiting_start":
    case "awaiting_confirm":
      return { tone: "info", text: notificationsCopy.states[state], icon: "clock" };
    default:
      return { tone: "neutral", text: notificationsCopy.connectionStates.unconfigured, icon: "circle" };
  }
}

/**
 * M73 — Telegram Hub navigation cards.
 * Synchronized live with StoreBotPanelV2, NotificationBotPanelV2, Delivery Health,
 * and Conversation Pairing via TelegramWorkspaceV2.
 * Never shows historical connected/ready as current when verification is stale.
 */
export function TelegramHubNavV2({
  locale,
  storeBotState,
  storeBotUsername,
  storeBotStale = false,
  assistantState,
  assistantUsername,
  testOutcome,
  assistantStale = false,
  assistantChecking = false,
  assistantDegraded = false,
  conversationPrimary = null,
  readOnly,
  unavailableStoreBot,
  unavailableAssistant,
  storeCopy,
  notificationsCopy,
  v2Copy,
}: {
  locale: Locale;
  storeBotState: StoreBotHubSummary;
  storeBotUsername: string | null;
  storeBotStale?: boolean;
  assistantState: AssistantConnectionState;
  assistantUsername: string | null;
  testOutcome: "none" | "current" | "stale" | "failed" | "unknown";
  assistantStale?: boolean;
  assistantChecking?: boolean;
  assistantDegraded?: boolean;
  conversationPrimary?: "notification_bot" | "store_bot" | "dashboard" | null;
  readOnly: boolean;
  unavailableStoreBot: boolean;
  unavailableAssistant: boolean;
  storeCopy: MyStoreCopy;
  notificationsCopy: NotificationsCopy;
  v2Copy: MerchantV2TelegramCopy;
}) {
  const storefrontMeta = storeBotBadge(storeBotState, locale, storeCopy);
  const assistantMeta = assistantBadge(assistantState, notificationsCopy);
  const showAssistantTestPill =
    !assistantStale &&
    (assistantState === "ready" || assistantState === "connected_untested" || assistantState === "attention");

  return (
    <section className={styles.hubSection} data-merchant-v2="m73-telegram-hub">
      <p className={styles.hubIntro}>{v2Copy.hubIntro}</p>
      <nav aria-label={storeCopy.telegramSections}>
        <ul className={styles.hubGrid}>
          <li>
            <a
              className={styles.hubCard}
              href="#channel-title"
              data-merchant-v2="m73-card-storefront"
            >
              <div className={styles.hubCardTop}>
                <span className={styles.hubRoleLabel}>{v2Copy.storeBotRole}</span>
                <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={16} />
              </div>
              <p className={styles.hubCardTitle}>{storeCopy.storeBot}</p>
              <p className={styles.hubCardDesc}>{storeCopy.customerBotHint}</p>
              <div className={styles.hubCardMeta}>
                {storeBotStale ? (
                  <MerchantStatusBadge tone="warning" icon="warning" className={styles.badgeIsolate}>
                    {v2Copy.verificationStaleBadge}
                  </MerchantStatusBadge>
                ) : (
                  <MerchantStatusBadge
                    tone={unavailableStoreBot ? "neutral" : storefrontMeta.tone}
                    icon={unavailableStoreBot ? "lock" : storefrontMeta.icon}
                    className={styles.badgeIsolate}
                  >
                    {storefrontMeta.text}
                  </MerchantStatusBadge>
                )}
                {storeBotUsername && !storeBotStale ? (
                  <span className={styles.mutedText} dir="ltr">
                    @{storeBotUsername}
                  </span>
                ) : null}
                {readOnly ? (
                  <MerchantStatusBadge tone="neutral" icon="lock" className={styles.badgeIsolate}>
                    {v2Copy.readOnlyTag}
                  </MerchantStatusBadge>
                ) : null}
              </div>
            </a>
          </li>
          <li>
            <a
              className={styles.hubCard}
              href="#notifications-title"
              data-merchant-v2="m73-card-assistant"
            >
              <div className={styles.hubCardTop}>
                <span className={styles.hubRoleLabel}>{v2Copy.assistantRole}</span>
                <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={16} />
              </div>
              <p className={styles.hubCardTitle}>{storeCopy.notificationBot}</p>
              <p className={styles.hubCardDesc}>{storeCopy.merchantBotHint}</p>
              <div className={styles.hubCardMeta}>
                {assistantStale ? (
                  <MerchantStatusBadge
                    tone={assistantChecking ? "info" : "warning"}
                    icon={assistantChecking ? "clock" : "warning"}
                    className={styles.badgeIsolate}
                  >
                    {assistantChecking ? v2Copy.verificationCheckingBadge : v2Copy.verificationStaleBadge}
                  </MerchantStatusBadge>
                ) : (
                  <MerchantStatusBadge
                    tone={unavailableAssistant ? "neutral" : assistantMeta.tone}
                    icon={unavailableAssistant ? "lock" : assistantMeta.icon}
                    className={styles.badgeIsolate}
                  >
                    {assistantMeta.text}
                  </MerchantStatusBadge>
                )}
                {assistantUsername && !assistantStale ? (
                  <span className={styles.mutedText} dir="ltr">
                    @{assistantUsername}
                  </span>
                ) : null}
                {showAssistantTestPill ? (
                  <MerchantStatusBadge
                    tone={testOutcome === "current" ? "info" : "warning"}
                    icon={testOutcome === "current" ? "checkCircle" : "warning"}
                    className={styles.badgeIsolate}
                  >
                    {v2Copy.testEvidenceShort[testOutcome]}
                  </MerchantStatusBadge>
                ) : null}
                {!assistantStale && assistantDegraded ? (
                  <MerchantStatusBadge tone="warning" icon="warning" className={styles.badgeIsolate}>
                    {v2Copy.deliveryDegradedBadge}
                  </MerchantStatusBadge>
                ) : null}
                {!assistantStale && conversationPrimary ? (
                  <MerchantStatusBadge tone="neutral" icon="conversations" className={styles.badgeIsolate}>
                    {v2Copy.conversationPrimaryShort[conversationPrimary]}
                  </MerchantStatusBadge>
                ) : null}
              </div>
            </a>
          </li>
        </ul>
      </nav>
    </section>
  );
}
