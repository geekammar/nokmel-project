import Link from "next/link";
import type { MerchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { formatFounderDateTime } from "./founder-format";
import { localized } from "./merchant-discovery-view";

type Milestone = {
  key: string;
  state: "observed" | "not_yet" | "unknown" | "not_applicable";
  occurredAt: string | null;
  observedAt: string;
  source: string;
  coverage: { startsAt: string; endsAt: string } | null;
  reason?: string;
};

type Readiness = {
  lifecycleStatus: "draft" | "active" | "suspended";
  orderIntakeEnabled: boolean;
  acceptingNewOrders: boolean;
  storefrontIdentityConfigured: boolean;
  hasPublishedCatalogItem: boolean;
  hasVerifiedBuyerLink: boolean;
  storefrontReady: boolean;
  payment: {
    ready: boolean;
    cashOnDeliveryEnabled: boolean;
    walletEnabled: boolean;
    walletReady: boolean;
    availableMethods: readonly string[];
    pickupPaymentReason: string | null;
  };
  fulfillment: {
    method: "delivery" | "pickup";
    deliveryMode: "shipping" | "pickup";
    zoneSelection: string;
    hasEnabledShippingZone: boolean | null;
    shippingZonesStatus: "ready" | "missing" | "not_applicable";
    ready: boolean;
  };
  overallReady: boolean;
};

export type JourneyView = {
  observedAt: string;
  research: { state: "prospect" | "interviewed"; interviewDate: string | null; createdAt: string };
  pilot: {
    current: {
      state: "proposed" | "participating" | "completed" | "stopped" | null;
      type: "free" | "paid" | "other" | null;
      startDate: string | null;
      endDate: string | null;
      reviewDate: string | null;
    };
    history: Array<{
      id: string;
      storeId: string | null;
      pilotState: "proposed" | "participating" | "completed" | "stopped";
      pilotType: "free" | "paid" | "other" | null;
      pilotStartDate: string | null;
      pilotEndDate: string | null;
      pilotReviewDate: string | null;
      occurredAt: string;
    }>;
    historyTruncated: boolean;
  };
  store: {
    linked: boolean;
    storeId: string | null;
    storeName: string | null;
    linkedAt: string | null;
    lifecycleStatus: "draft" | "active" | "suspended" | null;
    orderIntakeEnabled: boolean | null;
    acceptingNewOrders: boolean | null;
    invitations: {
      earliestIssuedAt: string | null;
      earliestAcceptedAt: string | null;
      latestStatus: string;
      latestIssuedAt: string | null;
    } | null;
    membership: {
      hasActiveMerchantMember: boolean;
      activeMemberCount: number;
      earliestActiveMemberAt: string | null;
    } | null;
    activation: { state: "observed" | "not_yet" | "unknown"; activatedAt: string | null } | null;
    systemOrderEvidence: {
      classification: "real" | "test" | "unknown";
      hasAnyOrder: boolean;
      hasCompletedSale: boolean;
    } | null;
  };
  readiness: Readiness | null;
  independentUse: {
    state: "observed" | "unknown" | "not_applicable";
    coverage: { startsAt: string; endsAt: string } | null;
    distinctCairoWeeks: number;
    weeks: Array<{
      weekStartCairo: string;
      earliestOccurredAt: string;
      latestOccurredAt: string;
      activityCount: number;
      activities: string[];
      sources: string[];
    }>;
  };
  milestones: Milestone[];
  priorStoreHistory: {
    events: Array<{ action: "discovery.link" | "discovery.unlink"; storeId: string; occurredAt: string }>;
    journeyEvidence: Array<{
      id: string;
      storeId: string;
      journeyKey: string;
      merchantActivity: string | null;
      source: string;
      occurredAt: string;
      supersedesId: string | null;
    }>;
    journeyEvidenceTruncated: boolean;
  };
};

const stateTone: Record<Milestone["state"], string> = {
  observed: "badge-tone-success",
  not_yet: "badge-tone-warning",
  unknown: "badge-tone-neutral",
  not_applicable: "badge-tone-neutral",
};

function stateLabel(copy: MerchantDiscoveryCopy, state: Milestone["state"]): string {
  return state === "observed" ? copy.common.observed
    : state === "not_yet" ? copy.common.notYet
      : state === "unknown" ? copy.common.unknown
        : copy.common.notApplicable;
}

function fact(locale: "ar" | "en", value: string | null): string {
  return value ? `${formatFounderDateTime(locale, value)} UTC` : "—";
}

export function MerchantJourneyDetails({
  locale, copy, journey, storeLabels,
}: {
  locale: "ar" | "en";
  copy: MerchantDiscoveryCopy;
  journey: JourneyView;
  storeLabels: Record<string, string>;
}) {
  const store = journey.store;
  const readiness = journey.readiness;
  const pilot = journey.pilot.current;
  const observedCount = journey.milestones.filter((milestone) => milestone.state === "observed").length;
  const notYetCount = journey.milestones.filter((milestone) => milestone.state === "not_yet").length;
  const unknownCount = journey.milestones.filter((milestone) => milestone.state === "unknown").length;
  const nextMilestone = journey.milestones.find((milestone) => milestone.state === "not_yet" || milestone.state === "unknown");
  const readinessChecks = readiness
    ? [readiness.storefrontIdentityConfigured, readiness.hasPublishedCatalogItem, readiness.hasVerifiedBuyerLink]
      .filter(Boolean).length
    : null;

  return (
    <div className="merchant-stack">
      <section className="panel" aria-labelledby="merchant-journey-progress">
        <h2 id="merchant-journey-progress">{copy.journey.progressTitle}</h2>
        <p className="muted">{copy.journey.progressDescription}</p>
        <dl className="merchant-progress-strip">
          <div className="merchant-progress-line">
            <dt>{copy.journey.progressResearch}</dt>
            <dd>
              <span className="badge badge-tone-info">{copy.status.research[journey.research.state]}</span>
              <span className="form-note">
                {copy.fields.interviewDate}: {journey.research.interviewDate ?? copy.common.unknown}
              </span>
            </dd>
          </div>
          <div className="merchant-progress-line">
            <dt>{copy.journey.progressPilot}</dt>
            <dd>
              <span className={`badge ${pilot.state ? "badge-tone-info" : "badge-tone-neutral"}`}>
                {pilot.state ? copy.status.pilot[pilot.state] : copy.common.unknown}
              </span>
              {pilot.type ? <span className="form-note">{copy.status.pilotType[pilot.type]}</span> : null}
              <span className="form-note" dir="ltr">
                {[pilot.startDate, pilot.endDate].filter(Boolean).join(" — ") || copy.common.notRecorded}
              </span>
              {pilot.reviewDate ? (
                <span className="form-note" dir="ltr">
                  {copy.profile.snapshotPilotReview}: {pilot.reviewDate}
                </span>
              ) : null}
            </dd>
          </div>
          <div className="merchant-progress-line">
            <dt>{copy.journey.progressStore}</dt>
            <dd>
              {store.linked ? (
                <span className="badge badge-tone-success">
                  {copy.journey.storeLinked}: {store.storeName ?? copy.common.unknown}
                </span>
              ) : (
                <span className="badge badge-tone-neutral">{copy.journey.storeUnlinked}</span>
              )}
              {store.lifecycleStatus ? (
                <span className="badge badge-tone-neutral">{copy.status.lifecycle[store.lifecycleStatus]}</span>
              ) : null}
              {store.orderIntakeEnabled !== null ? (
                <span className="form-note">
                  {copy.journey.orderIntake}: {store.orderIntakeEnabled ? copy.common.yes : copy.common.no}
                </span>
              ) : null}
              {store.acceptingNewOrders !== null ? (
                <span className="form-note">
                  {copy.journey.accepting}: {store.acceptingNewOrders ? copy.common.yes : copy.common.no}
                </span>
              ) : null}
            </dd>
          </div>
          <div className="merchant-progress-line">
            <dt>{copy.journey.progressReadiness}</dt>
            <dd>
              {readiness ? (
                <>
                  <span className={`badge ${readiness.overallReady ? "badge-tone-success" : "badge-tone-warning"}`}>
                    {copy.journey.overallReady}: {readiness.overallReady ? copy.common.yes : copy.common.no}
                  </span>
                  <span className="form-note">
                    {copy.journey.readyChecks}: {readinessChecks}/3
                  </span>
                </>
              ) : (
                <span className="form-note">{copy.journey.readinessNotApplicable}</span>
              )}
            </dd>
          </div>
          <div className="merchant-progress-line">
            <dt>{copy.journey.progressClassification}</dt>
            <dd>
              {store.systemOrderEvidence ? (
                <span className={`badge ${store.systemOrderEvidence.classification === "real" ? "badge-tone-success" : store.systemOrderEvidence.classification === "test" ? "badge-tone-warning" : "badge-tone-neutral"}`}>
                  {store.systemOrderEvidence.classification === "real" ? copy.journey.classificationReal
                    : store.systemOrderEvidence.classification === "test" ? copy.journey.classificationTest
                      : copy.journey.classificationUnknown}
                </span>
              ) : (
                <span className="form-note">{copy.common.notApplicable}</span>
              )}
            </dd>
          </div>
          <div className="merchant-progress-line">
            <dt>{copy.journey.progressIndependent}</dt>
            <dd>
              <span className={`badge ${journey.independentUse.state === "observed" ? "badge-tone-success" : "badge-tone-neutral"}`}>
                {stateLabel(copy, journey.independentUse.state)}
              </span>
              <span className="form-note">
                {copy.journey.independentWeeks}: {journey.independentUse.distinctCairoWeeks}
              </span>
            </dd>
          </div>
        </dl>
        <details className="merchant-journey-details">
          <summary>{copy.journey.pilotHistoryDetails}</summary>
          <div className="merchant-journey-details-body">
            {journey.pilot.history.length === 0 ? <p className="muted">{copy.journey.noPilotHistory}</p> : (
              <ul className="merchant-history-list">
                {journey.pilot.history.map((entry) => (
                  <li key={entry.id}>
                    <span className="badge badge-tone-neutral">{copy.status.pilot[entry.pilotState]}</span>
                    <span className="form-note">{fact(locale, entry.occurredAt)}</span>
                    <span className="form-note">
                      {entry.pilotStartDate ?? "—"} / {entry.pilotEndDate ?? "—"} / {entry.pilotReviewDate ?? "—"}
                    </span>
                    <span className="form-note">
                      {copy.journey.storeAtTime}: {entry.storeId ? storeLabels[entry.storeId] ?? copy.common.unknown : copy.common.notRecorded}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {journey.pilot.historyTruncated ? <p className="form-notice">{copy.journey.pilotHistoryTruncated}</p> : null}
          </div>
        </details>
      </section>

      <section className="panel" aria-labelledby="merchant-journey-milestones">
        <h2 id="merchant-journey-milestones">{copy.journey.milestonesTitle}</h2>
        <p className="muted">{copy.journey.milestonesDescription}</p>
        <div className="merchant-milestone-summary">
          <span className="badge badge-tone-success">{copy.common.observed}: {observedCount}</span>
          <span className="badge badge-tone-warning">{copy.common.notYet}: {notYetCount}</span>
          <span className="badge badge-tone-neutral">{copy.common.unknown}: {unknownCount}</span>
        </div>
        {nextMilestone ? (
          <p className="merchant-next-milestone">
            <strong>{copy.journey.nextMilestone}:</strong>
            <span>{localized(copy.status.milestone, nextMilestone.key) ?? nextMilestone.key}</span>
            <span className={`badge ${stateTone[nextMilestone.state]}`}>{stateLabel(copy, nextMilestone.state)}</span>
          </p>
        ) : observedCount === journey.milestones.length ? null : (
          <p className="form-note">{copy.journey.nextMilestoneUnknown}</p>
        )}
        <details className="merchant-milestones-panel">
          <summary>{copy.journey.showAllMilestones.replace("{count}", String(journey.milestones.length))}</summary>
          <ul className="merchant-milestones">
            {journey.milestones.map((milestone) => (
              <li key={milestone.key}>
                <div className="merchant-milestone-main">
                  <h3>{localized(copy.status.milestone, milestone.key) ?? milestone.key}</h3>
                  <div className="merchant-badges">
                    <span className={`badge ${stateTone[milestone.state]}`}>{stateLabel(copy, milestone.state)}</span>
                    <span className="badge badge-tone-neutral">{localized(copy.status.source, milestone.source) ?? milestone.source}</span>
                  </div>
                  <p className="form-note">
                    {milestone.occurredAt
                      ? `${copy.fields.occurredAt}: ${fact(locale, milestone.occurredAt)}`
                      : `${copy.fields.occurredAt}: ${copy.common.notRecorded}`}
                    {" · "}
                    {copy.fields.observedAt}: {fact(locale, milestone.observedAt)}
                  </p>
                  {milestone.reason ? (
                    <p className="form-note">
                      {localized(copy.status.milestoneReason, milestone.reason) ?? milestone.reason}
                    </p>
                  ) : null}
                  {milestone.coverage ? (
                    <p className="form-note" dir="ltr">
                      {milestone.coverage.startsAt} — {milestone.coverage.endsAt}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </details>
      </section>

      <details className="panel merchant-journey-details">
        <summary>{copy.journey.storeDetails}</summary>
        <div className="merchant-journey-details-body">
          <h3 className="founder-section-title">{copy.journey.storeTitle}</h3>
          {!store.linked ? <p className="muted">{copy.journey.storeUnlinked}</p> : (
            <>
              <dl className="console-facts">
                <div><dt>{copy.journey.storeLinked}</dt><dd>{store.storeName ?? copy.common.unknown}</dd></div>
                <div><dt>{copy.journey.linkedAt}</dt><dd>{store.linkedAt ? fact(locale, store.linkedAt) : copy.common.unknown}</dd></div>
                <div><dt>{copy.journey.lifecycle}</dt><dd>{store.lifecycleStatus ? copy.status.lifecycle[store.lifecycleStatus] : copy.common.unknown}</dd></div>
                <div><dt>{copy.journey.orderIntake}</dt><dd>{store.orderIntakeEnabled === null ? copy.common.unknown : store.orderIntakeEnabled ? copy.common.yes : copy.common.no}</dd></div>
                <div><dt>{copy.journey.accepting}</dt><dd>{store.acceptingNewOrders === null ? copy.common.unknown : store.acceptingNewOrders ? copy.common.yes : copy.common.no}</dd></div>
              </dl>
              <div className="merchant-two-column">
                <div>
                  <h3>{copy.journey.invitations}</h3>
                  {store.invitations ? (
                    <dl className="merchant-evidence-meta">
                      <div><dt>{copy.journey.invitationIssued}</dt><dd>{store.invitations.earliestIssuedAt ? fact(locale, store.invitations.earliestIssuedAt) : copy.common.notRecorded}</dd></div>
                      <div><dt>{copy.journey.invitationAccepted}</dt><dd>{store.invitations.earliestAcceptedAt ? fact(locale, store.invitations.earliestAcceptedAt) : copy.common.notRecorded}</dd></div>
                      <div><dt>{copy.journey.invitationLatest}</dt><dd>{localized(copy.status.invitation, store.invitations.latestStatus) ?? store.invitations.latestStatus}</dd></div>
                    </dl>
                  ) : <p className="form-note">{copy.common.unknown}</p>}
                </div>
                <div>
                  <h3>{copy.journey.membership}</h3>
                  {store.membership ? (
                    <dl className="merchant-evidence-meta">
                      <div><dt>{copy.journey.activeMembers}</dt><dd>{store.membership.activeMemberCount}</dd></div>
                      <div><dt>{copy.journey.earliestMember}</dt><dd>{store.membership.earliestActiveMemberAt ? fact(locale, store.membership.earliestActiveMemberAt) : copy.common.notRecorded}</dd></div>
                    </dl>
                  ) : <p className="form-note">{copy.common.unknown}</p>}
                </div>
                <div>
                  <h3>{copy.journey.activation}</h3>
                  <p className="form-note">
                    {store.activation ? stateLabel(copy, store.activation.state) : copy.common.unknown}
                    {store.activation?.activatedAt ? ` · ${fact(locale, store.activation.activatedAt)}` : ""}
                  </p>
                </div>
              </div>
            </>
          )}
        </div>
      </details>

      <section className="panel" aria-labelledby="merchant-journey-readiness">
        <h2 id="merchant-journey-readiness">{copy.journey.readinessTitle}</h2>
        <p className="muted">{copy.journey.readinessDescription}</p>
        {!readiness ? <p className="form-note">{copy.journey.readinessNotApplicable}</p> : (
          <>
            <dl className="console-facts">
              <div><dt>{copy.journey.storefrontIdentity}</dt><dd>{readiness.storefrontIdentityConfigured ? copy.common.yes : copy.common.no}</dd></div>
              <div><dt>{copy.journey.publishedCatalog}</dt><dd>{readiness.hasPublishedCatalogItem ? copy.common.yes : copy.common.no}</dd></div>
              <div><dt>{copy.journey.buyerLink}</dt><dd>{readiness.hasVerifiedBuyerLink ? copy.common.yes : copy.common.no}</dd></div>
              <div><dt>{copy.journey.overallReady}</dt><dd>{readiness.overallReady ? copy.common.yes : copy.common.no}</dd></div>
              <div><dt>{copy.journey.orderIntakeOpen}</dt><dd>{readiness.acceptingNewOrders ? copy.common.yes : copy.common.no}</dd></div>
            </dl>
            <div className="merchant-two-column">
              <div>
                <h3>{copy.journey.paymentReady}</h3>
                <dl className="merchant-evidence-meta">
                  <div><dt>{copy.journey.paymentReady}</dt><dd>{readiness.payment.ready ? copy.common.yes : copy.common.no}</dd></div>
                  <div><dt>{copy.journey.codEnabled}</dt><dd>{readiness.payment.cashOnDeliveryEnabled ? copy.common.yes : copy.common.no}</dd></div>
                  <div><dt>{copy.journey.walletEnabled}</dt><dd>{readiness.payment.walletEnabled ? copy.common.yes : copy.common.no}</dd></div>
                  <div><dt>{copy.journey.walletReady}</dt><dd>{readiness.payment.walletReady ? copy.common.yes : copy.common.no}</dd></div>
                  <div><dt>{copy.journey.availableMethods}</dt><dd>{readiness.payment.availableMethods.map((method) => localized(copy.status.paymentMethod, method) ?? method).join(" · ") || copy.common.none}</dd></div>
                  <div><dt>{copy.journey.pickupPayment}</dt><dd>{readiness.payment.pickupPaymentReason ? (localized(copy.status.pickupPaymentReason, readiness.payment.pickupPaymentReason) ?? readiness.payment.pickupPaymentReason) : copy.common.notApplicable}</dd></div>
                </dl>
              </div>
              <div>
                <h3>{copy.journey.fulfillmentReady}</h3>
                <dl className="merchant-evidence-meta">
                  <div><dt>{copy.journey.ready}</dt><dd>{readiness.fulfillment.ready ? copy.common.yes : copy.common.no}</dd></div>
                  <div><dt>{copy.journey.fulfillmentMethod}</dt><dd>{localized(copy.status.fulfillmentMethod, readiness.fulfillment.method) ?? readiness.fulfillment.method}</dd></div>
                  <div><dt>{copy.journey.deliveryMode}</dt><dd>{localized(copy.status.deliveryMode, readiness.fulfillment.deliveryMode) ?? readiness.fulfillment.deliveryMode}</dd></div>
                  <div><dt>{copy.journey.shippingZones}</dt><dd>{localized(copy.status.shippingZonesStatus, readiness.fulfillment.shippingZonesStatus) ?? readiness.fulfillment.shippingZonesStatus}</dd></div>
                  <div><dt>{copy.journey.zoneSelection}</dt><dd>{localized(copy.status.zoneSelection, readiness.fulfillment.zoneSelection) ?? readiness.fulfillment.zoneSelection}</dd></div>
                </dl>
              </div>
            </div>
          </>
        )}
      </section>

      <details className="panel merchant-journey-details">
        <summary>{copy.journey.ordersDetails}</summary>
        <div className="merchant-journey-details-body">
          <h3 className="founder-section-title">{copy.journey.orderEvidenceTitle}</h3>
          <p className="muted">{copy.journey.orderEvidenceDescription}</p>
          {store.systemOrderEvidence ? (
            <dl className="console-facts">
              <div><dt>{copy.journey.classification}</dt><dd>{store.systemOrderEvidence.classification === "real" ? copy.journey.classificationReal : store.systemOrderEvidence.classification === "test" ? copy.journey.classificationTest : copy.journey.classificationUnknown}</dd></div>
              <div><dt>{copy.journey.hasAnyOrder}</dt><dd>{store.systemOrderEvidence.hasAnyOrder ? copy.common.yes : copy.common.no}</dd></div>
              <div><dt>{copy.journey.hasCompletedSale}</dt><dd>{store.systemOrderEvidence.hasCompletedSale ? copy.common.yes : copy.common.no}</dd></div>
            </dl>
          ) : <p className="form-note">{copy.common.notApplicable}</p>}
          <p className="form-note">{copy.journey.systemVsManual}</p>
        </div>
      </details>

      <details className="panel merchant-journey-details">
        <summary>{copy.journey.independentDetails}</summary>
        <div className="merchant-journey-details-body">
          <h3 className="founder-section-title">{copy.journey.independentTitle}</h3>
          <p className="muted">{copy.journey.independentDescription}</p>
          <dl className="console-facts">
            <div><dt>{copy.common.observed}</dt><dd>{stateLabel(copy, journey.independentUse.state)}</dd></div>
            <div><dt>{copy.journey.independentWeeks}</dt><dd>{journey.independentUse.distinctCairoWeeks}</dd></div>
            {journey.independentUse.coverage ? (
              <div><dt>{copy.journey.independentCoverage}</dt><dd dir="ltr">{journey.independentUse.coverage.startsAt} — {journey.independentUse.coverage.endsAt}</dd></div>
            ) : null}
          </dl>
          {journey.independentUse.weeks.length === 0 ? <p className="form-note">{copy.journey.noIndependentWeeks}</p> : (
            <ul className="merchant-history-list">
              {journey.independentUse.weeks.map((week) => (
                <li key={week.weekStartCairo}>
                  <span className="badge badge-tone-neutral" dir="ltr">{week.weekStartCairo}</span>
                  <span className="form-note">{copy.journey.independentActivities}: {week.activities.map((activity) => localized(copy.status.activity, activity) ?? activity).join(" · ")}</span>
                  <span className="form-note">{copy.journey.activityCount}: {week.activityCount}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>

      <details className="panel merchant-journey-details">
        <summary>{copy.journey.priorDetails}</summary>
        <div className="merchant-journey-details-body">
          <h3 className="founder-section-title">{copy.journey.priorTitle}</h3>
          <p className="muted">{copy.journey.priorDescription}</p>
          {journey.priorStoreHistory.events.length === 0 ? <p className="muted">{copy.journey.priorEmpty}</p> : (
            <ul className="merchant-history-list">
              {journey.priorStoreHistory.events.map((event) => (
                <li key={`${event.action}-${event.storeId}-${event.occurredAt}`}>
                  <span className={`badge ${event.action === "discovery.link" ? "badge-tone-success" : "badge-tone-warning"}`}>
                    {event.action === "discovery.link" ? copy.status.storeLink.linked : copy.status.storeLink.unlinked}
                  </span>
                  <Link className="text-link" href={`/${locale}/admin/stores/${event.storeId}`}>{storeLabels[event.storeId] ?? copy.common.unknown}</Link>
                  <span className="form-note">{fact(locale, event.occurredAt)}</span>
                </li>
              ))}
            </ul>
          )}
          {journey.priorStoreHistory.journeyEvidence.length > 0 ? (
            <ul className="merchant-history-list">
              {journey.priorStoreHistory.journeyEvidence.map((item) => (
                <li key={item.id}>
                  <span className="badge badge-tone-neutral">{localized(copy.status.journeyKey, item.journeyKey) ?? item.journeyKey}</span>
                  <span className="form-note">{copy.journey.storeAtTime}: {storeLabels[item.storeId] ?? copy.common.unknown}</span>
                  <span className="form-note">{fact(locale, item.occurredAt)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {journey.priorStoreHistory.journeyEvidenceTruncated ? <p className="form-notice">{copy.journey.priorTruncated}</p> : null}
        </div>
      </details>
    </div>
  );
}
