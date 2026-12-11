import Link from "next/link";
import type { FounderConsoleCopy } from "@/i18n/founder-console";
import type { Locale } from "@/i18n/locale";
import { formatFounderDateTime } from "./founder-format";
import type { ReadinessFacts } from "./founder-console-view";
import { ToneIcon } from "./order-status";

type ConnectionStatus = "active" | "linking" | "suspended" | "revoked" | "not_configured";
type EvidenceState = "not_configured" | "unknown" | "stale" | "degraded" | "confirmed";
type ObservationSource = "provider_verification" | "storefront_update" | "notification_test" | "notification_delivery";
type ObservationOutcome = "verified_setup" | "handled_unverified" | "delivering" | "sent" | "failed" | "abandoned" | "unknown";
type Failure = "provider_rejected" | "provider_unavailable" | "ambiguous"
  | "destination_rejected" | "bot_blocked" | "rate_limited";

type Observation = {
  source: ObservationSource;
  observedAt: string;
  outcome: ObservationOutcome;
  failure: Failure | null;
};

type BotEvidence = {
  evidenceState: EvidenceState;
  lastObservation: Observation | null;
};

type BotView = BotEvidence & { connectionStatus: ConnectionStatus };

export type FounderSupportLiteValue = {
  storeId: string;
  lifecycleStatus: "draft" | "active" | "suspended";
  orderIntakeEnabled: boolean;
  acceptingNewOrders: boolean;
  readiness: ReadinessFacts;
  storeBot: BotView;
  notificationBot: BotView;
};

const evidenceTone: Record<EvidenceState, "neutral" | "warning" | "error" | "success"> = {
  not_configured: "neutral",
  unknown: "warning",
  stale: "warning",
  degraded: "error",
  confirmed: "success",
};

const connectionTone: Record<ConnectionStatus, "neutral" | "success" | "warning" | "error"> = {
  not_configured: "neutral",
  linking: "warning",
  active: "success",
  suspended: "error",
  revoked: "error",
};

function evidenceLabel(copy: FounderConsoleCopy, state: EvidenceState): string {
  if (state === "not_configured") return copy.support.notConfigured;
  if (state === "unknown") return copy.support.unknown;
  if (state === "stale") return copy.support.stale;
  if (state === "degraded") return copy.support.degraded;
  return copy.support.confirmed;
}

function evidenceHint(copy: FounderConsoleCopy, { evidenceState: state, lastObservation }: BotEvidence): string {
  if (state === "not_configured") return copy.support.notConfiguredHint;
  if (state === "unknown") {
    return lastObservation?.outcome === "handled_unverified" ? copy.support.handledUnverifiedHint : copy.support.unknownHint;
  }
  if (state === "stale") return copy.support.staleHint;
  if (state === "degraded") return copy.support.degradedHint;
  return copy.support.confirmedHint;
}

function acceptanceLabel(copy: FounderConsoleCopy, lifecycle: FounderSupportLiteValue["lifecycleStatus"], accepting: boolean) {
  if (lifecycle === "active" && accepting) return copy.control.accepting;
  if (lifecycle === "active" && !accepting) return copy.control.paused;
  if (lifecycle === "suspended") return copy.control.suspended;
  return copy.control.notActive;
}

function BotCard({
  copy,
  locale,
  title,
  bot,
}: {
  copy: FounderConsoleCopy;
  locale: Locale;
  title: string;
  bot: BotView;
}) {
  const observation = bot.lastObservation;
  return (
    <article className="support-bot" aria-label={title}>
      <div className="support-bot-heading">
        <h3>{title}</h3>
        <span
          className={`badge badge-tone-${connectionTone[bot.connectionStatus]}`}
          aria-label={`${copy.support.connection}: ${copy.support.connectionStatus[bot.connectionStatus]}`}
        >
          {copy.support.connectionStatus[bot.connectionStatus]}
        </span>
      </div>
      <div className="support-bot-evidence">
        <span
          className={`badge badge-tone-${evidenceTone[bot.evidenceState]}`}
          aria-label={`${copy.support.evidence}: ${evidenceLabel(copy, bot.evidenceState)}`}
        >
          <ToneIcon tone={evidenceTone[bot.evidenceState]} />
          {evidenceLabel(copy, bot.evidenceState)}
        </span>
        <p className="form-note">{evidenceHint(copy, bot)}</p>
      </div>
      <div className="support-observation">
        <h4>{copy.support.lastObservation}</h4>
        {observation ? (
          <dl className="observation-facts">
            <div>
              <dt>{copy.support.source}</dt>
              <dd>{copy.support.sourceLabel[observation.source]}</dd>
            </div>
            <div>
              <dt>{copy.support.outcome}</dt>
              <dd>{copy.support.outcomeLabel[observation.outcome]}</dd>
            </div>
            <div>
              <dt>{copy.support.observedAt}</dt>
              <dd><time dateTime={observation.observedAt}>{formatFounderDateTime(locale, observation.observedAt)}</time></dd>
            </div>
            {observation.failure ? (
              <div>
                <dt>{copy.support.failure}</dt>
                <dd>{copy.support.failureLabel[observation.failure]}</dd>
              </div>
            ) : null}
          </dl>
        ) : (
          <p className="muted">{copy.support.noObservation}</p>
        )}
      </div>
    </article>
  );
}

export function FounderSupportLite({
  locale,
  copy,
  storeId,
  support,
  unavailable,
}: {
  locale: Locale;
  copy: FounderConsoleCopy;
  storeId: string;
  support: FounderSupportLiteValue | null;
  unavailable: boolean;
}) {
  if (unavailable || !support) {
    return (
      <section className="panel" aria-labelledby="support-lite-unavailable-title">
        <h2 id="support-lite-unavailable-title">{copy.support.unavailableTitle}</h2>
        <p className="form-note">{copy.support.unavailableBody}</p>
        <Link className="button button-secondary" href={`/${locale}/admin/stores/${storeId}`}>
          {copy.common.retry}
        </Link>
      </section>
    );
  }

  const readinessRows = [
    { key: "identity" as const, value: support.readiness.storefrontIdentityConfigured },
    { key: "catalog" as const, value: support.readiness.hasPublishedCatalogItem },
    { key: "buyerLink" as const, value: support.readiness.hasVerifiedBuyerLink },
  ];

  return (
    <section className="panel support-lite" aria-labelledby="support-lite-title">
      <div className="section-heading-inline">
        <div>
          <h2 id="support-lite-title">{copy.support.title}</h2>
          <p className="muted">{copy.support.description}</p>
        </div>
        <span className="badge badge-tone-neutral">{copy.common.readOnly}</span>
      </div>

      <p className="support-caution">{copy.support.noProof}</p>

      <dl className="support-intake">
        <div>
          <dt>{copy.control.configuredIntake}</dt>
          <dd>{support.orderIntakeEnabled ? copy.control.intakeOn : copy.control.intakeOff}</dd>
        </div>
        <div>
          <dt>{copy.control.effectiveAcceptance}</dt>
          <dd>{acceptanceLabel(copy, support.lifecycleStatus, support.acceptingNewOrders)}</dd>
        </div>
      </dl>

      <div className="support-readiness">
        <h3>{copy.support.readinessTitle}</h3>
        <ul className="readiness-checklist readiness-checklist-compact">
          {readinessRows.map(({ key, value }) => (
            <li key={key} className={value ? "is-ready" : "is-missing"}>
              <span aria-hidden="true">{value ? "✓" : "!"}</span>
              <span>{copy.readiness[key]}</span>
              <span className={`badge ${value ? "badge-tone-success" : "badge-tone-warning"}`}>
                {value ? copy.readiness.ready : copy.readiness.missing}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="support-bots">
        <BotCard copy={copy} locale={locale} title={copy.support.storefrontBot} bot={support.storeBot} />
        <BotCard copy={copy} locale={locale} title={copy.support.notificationBot} bot={support.notificationBot} />
      </div>
      <p className="form-note">{copy.support.evidenceNote}</p>
    </section>
  );
}
