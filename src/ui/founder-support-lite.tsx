import Link from "next/link";
import type { FounderConsoleCopy } from "@/i18n/founder-console";
import type { Locale } from "@/i18n/locale";
import { formatFounderDateTime } from "./founder-format";
import type { ReadinessFacts } from "./founder-console-view";
import { FounderStatePanel } from "./founder-state-panel";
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
              <dd><time dateTime={observation.observedAt} dir="ltr">{formatFounderDateTime(locale, observation.observedAt)} UTC</time></dd>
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
        <FounderStatePanel
          kind="unavailable"
          title={copy.common.unavailable}
          body={copy.support.unavailableBody}
          action={
            <Link className="button button-secondary" href={`/${locale}/admin/stores/${storeId}`}>
              {copy.common.retry}
            </Link>
          }
        />
      </section>
    );
  }

  const hasActionableIssue =
    support.storeBot.evidenceState === "degraded" ||
    support.notificationBot.evidenceState === "degraded" ||
    support.storeBot.evidenceState === "stale" ||
    support.notificationBot.evidenceState === "stale";
  const bots =
    support.notificationBot.evidenceState === "degraded" && support.storeBot.evidenceState !== "degraded"
      ? [
        { key: "notification", title: copy.support.notificationBot, bot: support.notificationBot },
        { key: "storefront", title: copy.support.storefrontBot, bot: support.storeBot },
      ]
      : [
        { key: "storefront", title: copy.support.storefrontBot, bot: support.storeBot },
        { key: "notification", title: copy.support.notificationBot, bot: support.notificationBot },
      ];

  return (
    <section id="support" className="panel support-lite" aria-labelledby="support-lite-title">
      <div className="section-heading-inline">
        <div>
          <h2 id="support-lite-title">{copy.support.title}</h2>
          <p className="muted">{copy.support.description}</p>
        </div>
        <span className="badge badge-tone-neutral">{copy.common.readOnly}</span>
      </div>

      <p className="support-caution">{copy.support.noProof}</p>

      {hasActionableIssue ? (
        <div className="founder-support-priority" role="status">
          <p className="founder-support-priority-title">{copy.support.priorityIssueTitle}</p>
          <p className="founder-support-priority-body">{copy.support.priorityIssueBody}</p>
        </div>
      ) : null}

      <div className="support-bots">
        {bots.map((entry) => (
          <BotCard key={entry.key} copy={copy} locale={locale} title={entry.title} bot={entry.bot} />
        ))}
      </div>
      <p className="form-note">{copy.support.evidenceNote}</p>
    </section>
  );
}
