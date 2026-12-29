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
  v2Copy: MerchantV2TelegramCopy,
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
      // Ready is recorded evidence, not a delivery guarantee — never success green.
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
      return { tone: "neutral", text: notificationsCopy.states.unconfigured, icon: "circle" };
  }
}

/**
 * M73 — Telegram Hub navigation cards.
 * Separates the buyer-facing Store Bot from the optional Merchant Assistant.
 * Each card displays exactly one honest status derived from the server projection.
 */
export function TelegramHubNavV2({
  locale,
  storeBotState,
  storeBotUsername,
  assistantState,
  assistantUsername,
  testOutcome,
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
  assistantState: AssistantConnectionState;
  assistantUsername: string | null;
  testOutcome: "none" | "current" | "stale" | "failed" | "unknown";
  readOnly: boolean;
  unavailableStoreBot: boolean;
  unavailableAssistant: boolean;
  storeCopy: MyStoreCopy;
  notificationsCopy: NotificationsCopy;
  v2Copy: MerchantV2TelegramCopy;
}) {
  const storefrontMeta = storeBotBadge(storeBotState, locale, storeCopy, v2Copy);
  const assistantMeta = assistantBadge(assistantState, notificationsCopy);
  const showAssistantTestPill =
    assistantState === "ready" || assistantState === "connected_untested" || assistantState === "attention";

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
                <MerchantStatusBadge
                  tone={unavailableStoreBot ? "neutral" : storefrontMeta.tone}
                  icon={unavailableStoreBot ? "lock" : storefrontMeta.icon}
                  className={styles.badgeIsolate}
                >
                  {storefrontMeta.text}
                </MerchantStatusBadge>
                {storeBotUsername ? (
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
                <MerchantStatusBadge
                  tone={unavailableAssistant ? "neutral" : assistantMeta.tone}
                  icon={unavailableAssistant ? "lock" : assistantMeta.icon}
                  className={styles.badgeIsolate}
                >
                  {assistantMeta.text}
                </MerchantStatusBadge>
                {assistantUsername ? (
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
              </div>
            </a>
          </li>
        </ul>
      </nav>
    </section>
  );
}
