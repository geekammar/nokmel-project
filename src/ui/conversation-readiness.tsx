import Link from "next/link";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { EndpointStatus, RouteReadinessDto } from "./conversation-types";
import { ToneIcon } from "./order-status";

const endpointTone: Record<EndpointStatus, "success" | "warning" | "error" | "neutral"> = {
  ready: "success",
  disabled: "neutral",
  not_configured: "warning",
  inactive: "warning",
  revoked: "warning",
  stale: "warning",
  unpaired: "warning",
  untested: "warning",
  fallback_off: "warning",
  unavailable: "error",
};

function EndpointBadge({
  status,
  copy,
}: {
  status: EndpointStatus;
  copy: ConversationsCopy;
}) {
  const tone = endpointTone[status];
  return (
    <span className={`badge badge-tone-${tone}`}>
      <ToneIcon tone={tone} />
      {copy.readiness.status[status]}
    </span>
  );
}

export function RouteReadinessPanel({
  readiness,
  storeId,
  locale,
  copy,
  showBuyer,
}: {
  readiness: RouteReadinessDto;
  storeId: string;
  locale: "ar" | "en";
  copy: ConversationsCopy;
  showBuyer: boolean;
}) {
  const noRecipient = readiness.primary === "dashboard";
  const scopeNote = locale === "ar"
    ? "هذه الجاهزية لمسار محادثات العملاء فقط، ولا تؤكد جاهزية إشعارات الطلبات والتحويلات. راجع مساعد متجرك في إعدادات تيليجرام."
    : "This readiness covers customer conversations only and does not confirm order or transfer notification delivery. Review the Merchant Assistant in Telegram settings.";
  return (
    <section className="panel readiness-panel" aria-labelledby="readiness-title">
      <div className="section-heading-inline">
        <div>
          <h2 id="readiness-title">{copy.readiness.title}</h2>
          <p className="muted">{copy.readiness.description}</p>
        </div>
        <Link className="text-link" href={`/${locale}/app/stores/${storeId}/settings/telegram#conversation-pairing`}>
          {copy.readiness.openSettings}
        </Link>
      </div>
      {noRecipient || readiness.merchantRelayDisabled ? (
        <p className="form-notice" role="status">
          <ToneIcon tone="warning" />
          {readiness.merchantRelayDisabled ? copy.readiness.status.disabled : copy.readiness.noRecipient}
        </p>
      ) : null}

      {showBuyer ? (
        <div className="readiness-buyer">
          <h3>{copy.readiness.buyerTitle}</h3>
          <p className={readiness.buyerReply.status === "ready" ? "muted" : "form-notice"} role="status">
            <ToneIcon tone={readiness.buyerReply.status === "ready" ? "success" : "warning"} />
            {readiness.buyerReply.status === "ready"
              ? copy.readiness.buyerReady
              : copy.readiness.buyerUnavailable}
          </p>
        </div>
      ) : null}

      <p className="form-note">{scopeNote}</p>
      <details className="advanced-options merchant-readiness-details">
        <summary>{locale === "ar" ? "تفاصيل جاهزية المسار" : "Route readiness details"}</summary>
        <div className="advanced-options-body">
      <dl className="readiness-grid">
        <div>
          <dt>{copy.readiness.primary}</dt>
          <dd>
            {readiness.primary === "notification_bot"
              ? copy.readiness.notificationBot
              : readiness.primary === "store_bot"
                ? copy.readiness.storeBot
                : copy.readiness.dashboard}
          </dd>
        </div>
        <div>
          <dt>{copy.readiness.notificationBot}</dt>
          <dd><EndpointBadge status={readiness.notificationBot.status} copy={copy} /></dd>
        </div>
        <div>
          <dt>{copy.readiness.storeBot}</dt>
          <dd><EndpointBadge status={readiness.storeBot.status} copy={copy} /></dd>
        </div>
        <div>
          <dt>{copy.readiness.storeFallback}</dt>
          <dd>{readiness.storeBotFallbackEnabled ? copy.readiness.yes : copy.readiness.no}</dd>
        </div>
        <div>
          <dt>{copy.readiness.consent}</dt>
          <dd>
            {copy.readiness.notificationBot}: {readiness.notificationBot.consented ? copy.readiness.yes : copy.readiness.no}
            {" · "}
            {copy.readiness.storeBot}: {readiness.storeBot.consented ? copy.readiness.yes : copy.readiness.no}
          </dd>
        </div>
        <div>
          <dt>{copy.readiness.tested}</dt>
          <dd>
            {copy.readiness.notificationBot}: {readiness.notificationBot.tested ? copy.readiness.yes : copy.readiness.no}
          </dd>
        </div>
      </dl>

      {readiness.storeBot.status === "fallback_off" ? (
        <p className="form-note">{copy.readiness.fallbackOffHint}</p>
      ) : null}

      <div className="readiness-health">
        <h3>{copy.readiness.deliveryHealth}</h3>
        <dl className="notification-counts">
          <div>
            <dt>{copy.readiness.pending}</dt>
            <dd dir="ltr">{readiness.deliveryHealth.pending}</dd>
          </div>
          <div>
            <dt>{copy.readiness.sent}</dt>
            <dd dir="ltr">{readiness.deliveryHealth.sent}</dd>
          </div>
          <div>
            <dt>{copy.readiness.failed}</dt>
            <dd dir="ltr">{readiness.deliveryHealth.failed}</dd>
          </div>
          <div>
            <dt>{copy.readiness.unknown}</dt>
            <dd dir="ltr">{readiness.deliveryHealth.unknown}</dd>
          </div>
        </dl>
      </div>

        </div>
      </details>
      {readiness.primary === "dashboard" || readiness.merchantRelayDisabled ? (
        <p className="form-note">{copy.readiness.setupHint}</p>
      ) : null}
    </section>
  );
}
