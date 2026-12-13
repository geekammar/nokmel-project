import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { merchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { identityCopy } from "@/i18n/identity";
import { AppError } from "@/modules/identity";
import {
  getCommercialEvidenceSummary, getDiscoveryJourney, getDiscoveryProfile, getDiscoveryStoreLabels,
  getSupportSummary, getValueComparison, listCommercialEvidence, listDiscoveryJourneyEvidence, listDiscoveryNotes,
  listUnlinkedDiscoveryStores, listValueObservations,
} from "@/modules/merchant-discovery";
import { MerchantCommercial, type CommercialHistory, type OfferChoice } from "@/ui/founder-merchant-commercial";
import { MerchantJourneyEvidence } from "@/ui/founder-merchant-journey";
import { MerchantJourneyDetails } from "@/ui/merchant-journey-details";
import { MerchantNotes } from "@/ui/founder-merchant-notes";
import { MerchantProfileEditor } from "@/ui/founder-merchant-profile";
import { MerchantValueComparison, type ComparisonResult, type ObservationChoice } from "@/ui/merchant-value-comparison";
import type { PickerPage } from "@/ui/founder-discovery-picker";
import { MerchantValueObservations } from "@/ui/founder-merchant-value";
import { FounderDateTime } from "@/ui/founder-date-time";
import { FounderPageHeading } from "@/ui/founder-page-heading";
import { FounderShell } from "@/ui/founder-shell";
import { FounderStatusBadge } from "@/ui/founder-status-badges";
import {
  parseBackQuery, parseDiscoveryTab, profileHref, isPastDate, cairoToday, localized,
} from "@/ui/merchant-discovery-view";
import { pageCsrfToken, pageSessionToken, redirectFounderLogin, requireAdminPage } from "../../../_lib/page-session";

export const dynamic = "force-dynamic";

const noteKinds = [
  "interview", "friction", "feature_request", "support", "positive_value", "stop_reason", "general", "follow_up",
] as const;
const metrics = [
  "order_entry_duration", "order_admin_duration", "lost_orders", "operational_errors", "tool_count", "manual_steps",
  "perceived_value",
] as const;
const recordTypes = ["offer", "response", "payment", "renewal"] as const;

type Query = Record<string, string | string[] | undefined>;

function one(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** True when the query value is present but malformed (a duplicated parameter). */
function duplicated(value: string | string[] | undefined): boolean {
  return value !== undefined && !(typeof value === "string");
}

type CursorParam = { value: string | undefined; present: boolean; rejected: boolean };

/**
 * Bounds cursor input before any database read. Rejected values (duplicated
 * or unbounded) must produce the invalid-cursor notice, not a silent first page.
 */
function cursorParam(value: string | string[] | undefined): CursorParam {
  if (value === undefined || value === "") return { value: undefined, present: false, rejected: false };
  if (typeof value !== "string" || value.length > 200) return { value: undefined, present: true, rejected: true };
  return { value, present: true, rejected: false };
}

/** True when a cursor parameter is present in any form (valid, rejected or duplicated). */
function hasCursorParam(value: string | string[] | undefined): boolean {
  return value !== undefined && value !== "";
}

function membership<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return value && (allowed as readonly string[]).includes(value) ? value as T : undefined;
}

async function readLabels(
  db: ReturnType<typeof database>,
  token: string,
  ids: Array<string | null | undefined>,
): Promise<Record<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
  const labels: Record<string, string> = {};
  for (let offset = 0; offset < unique.length; offset += 20) {
    const rows = await getDiscoveryStoreLabels(db, token, unique.slice(offset, offset + 20)).catch(() => []);
    for (const row of rows) labels[row.id] = row.name;
  }
  return labels;
}

export default async function AdminMerchantProfilePage({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/merchants/[profileId]">) {
  const { locale, profileId } = await params;
  if (!isLocale(locale)) notFound();
  await requireAdminPage(locale, `/${locale}/admin/merchants/${profileId}`);
  const csrf = await pageCsrfToken(locale, true);
  const sessionToken = await pageSessionToken(locale, true);
  const raw = await searchParams as Query;
  const rawTab = one(raw.tab);
  const tab = parseDiscoveryTab(rawTab);
  const invalidTab = duplicated(raw.tab) || (rawTab !== undefined && rawTab !== tab);
  const back = parseBackQuery(one(raw.back));
  const db = database();
  const copy = identityCopy[locale];
  const text = merchantDiscoveryCopy[locale];

  let profile;
  try {
    profile = await getDiscoveryProfile(db, sessionToken, profileId);
  } catch (error) {
    if (error instanceof AppError && (error.code === "not_found" || error.code === "invalid_input")) notFound();
    if (error instanceof AppError && error.code === "forbidden") await redirectFounderLogin(locale, `/${locale}/admin/merchants/${profileId}`);
    throw error;
  }

  const archived = profile.archivedAt !== null;
  const scope = { storeId: profile.storeId, storeName: profile.storeName, revision: profile.revision, archivedAt: profile.archivedAt };
  const tabLinks = [
    { id: "overview" as const, label: text.profile.tabs.overview },
    { id: "journey" as const, label: text.profile.tabs.journey },
    { id: "value" as const, label: text.profile.tabs.value },
    { id: "notes" as const, label: text.profile.tabs.notes },
  ];
  const backHref = `/${locale}/admin/merchants${back ? `?${back}` : ""}`;
  const unavailable: Record<string, boolean> = {};
  const invalid: Record<string, boolean> = {};
  const invalidFilter: Record<string, boolean> = {};
  let storeLabels: Record<string, string> = {};
  let storePickers: Awaited<ReturnType<typeof listUnlinkedDiscoveryStores>> = { items: [], nextCursor: null };
  let storePickerUnavailable = false;

  const pickerQuery = one(raw.storeQ)?.slice(0, 100) ?? "";
  if (tab === "overview" && !profile.storeId) {
    try {
      const query = new URLSearchParams({ limit: "20" });
      if (pickerQuery) query.set("q", pickerQuery);
      storePickers = await listUnlinkedDiscoveryStores(db, sessionToken, query);
    } catch {
      storePickerUnavailable = true;
    }
  }

  let commercial: Awaited<ReturnType<typeof getCommercialEvidenceSummary>> | null = null;
  let commercialHistory: Awaited<ReturnType<typeof listCommercialEvidence>> | null = null;
  let commercialOffers: PickerPage<OfferChoice> = { items: [], nextCursor: null };
  if (tab === "overview") {
    try {
      commercial = await getCommercialEvidenceSummary(db, sessionToken, profile.id);
      const rawCommercialType = one(raw.commercialType);
      const recordType = membership(rawCommercialType, recordTypes);
      const rawCommercialEffective = one(raw.commercialEffective);
      const effectiveOnly = rawCommercialEffective === "1";
      if (duplicated(raw.commercialType) || duplicated(raw.commercialEffective)
        || (rawCommercialType !== undefined && rawCommercialType !== "" && !recordType)
        || (rawCommercialEffective !== undefined && rawCommercialEffective !== "" && rawCommercialEffective !== "1")) {
        invalidFilter.commercial = true;
      }
      const readCommercial = (value?: string) => listCommercialEvidence(db, sessionToken, profile.id, {
        limit: 20, cursor: value, recordType, effectiveOnly,
      });
      const commercialCursor = cursorParam(raw.commercialCursor);
      if (commercialCursor.rejected) {
        invalid.commercial = true;
        commercialHistory = await readCommercial();
      } else {
        try {
          commercialHistory = await readCommercial(commercialCursor.value);
        } catch (error) {
          if (error instanceof AppError && error.code === "invalid_input" && commercialCursor.value) {
            invalid.commercial = true;
            commercialHistory = await readCommercial();
          } else {
            throw error;
          }
        }
      }
      const offers = await listCommercialEvidence(db, sessionToken, profile.id, {
        recordType: "offer", effectiveOnly: true, limit: 20,
      }, scope);
      commercialOffers = {
        nextCursor: offers.nextCursor,
        items: offers.items.map(({ id, amountMinor, currency, billingInterval, observedAt, offerTerms }) =>
          ({ id, amountMinor, currency, billingInterval, observedAt, offerTerms })),
      };
    } catch {
      unavailable.commercial = true;
    }
  }

  let journey: Awaited<ReturnType<typeof getDiscoveryJourney>> | null = null;
  let journeyEvidence: Awaited<ReturnType<typeof listDiscoveryJourneyEvidence>> | null = null;
  if (tab === "journey") {
    try {
      journey = await getDiscoveryJourney(db, sessionToken, profile.id);
      const readJourney = (value?: string) => listDiscoveryJourneyEvidence(db, sessionToken, profile.id, {
        limit: 20, cursor: value,
      });
      const journeyCursor = cursorParam(raw.journeyCursor);
      if (journeyCursor.rejected) {
        invalid.journey = true;
        journeyEvidence = await readJourney();
      } else {
        try {
          journeyEvidence = await readJourney(journeyCursor.value);
        } catch (error) {
          if (error instanceof AppError && error.code === "invalid_input" && journeyCursor.value) {
            invalid.journey = true;
            journeyEvidence = await readJourney();
          } else {
            throw error;
          }
        }
      }
    } catch {
      unavailable.journey = true;
    }
  }

  let notes: Awaited<ReturnType<typeof listDiscoveryNotes>> | null = null;
  let support: Awaited<ReturnType<typeof getSupportSummary>> | null = null;
  if (tab === "notes") {
    const rawNoteKind = one(raw.noteKind);
    const kind = membership(rawNoteKind, noteKinds);
    const rawNoteEffective = one(raw.noteEffective);
    const effectiveOnly = rawNoteEffective === "1";
    if (duplicated(raw.noteKind) || duplicated(raw.noteEffective)
      || (rawNoteKind !== undefined && rawNoteKind !== "" && !kind)
      || (rawNoteEffective !== undefined && rawNoteEffective !== "" && rawNoteEffective !== "1")) {
      invalidFilter.notes = true;
    }
    try {
      const readNotes = (value?: string) => listDiscoveryNotes(db, sessionToken, profile.id, {
        limit: 20, cursor: value, kind, effectiveOnly,
      });
      const noteCursor = cursorParam(raw.noteCursor);
      if (noteCursor.rejected) {
        invalid.notes = true;
        notes = await readNotes();
      } else {
        try {
          notes = await readNotes(noteCursor.value);
        } catch (error) {
          if (error instanceof AppError && error.code === "invalid_input" && noteCursor.value) {
            invalid.notes = true;
            notes = await readNotes();
          } else {
            throw error;
          }
        }
      }
      support = await getSupportSummary(db, sessionToken, profile.id);
    } catch {
      unavailable.notes = true;
    }
  }

  let observations: Awaited<ReturnType<typeof listValueObservations>> | null = null;
  let effectiveObservations: Awaited<ReturnType<typeof listValueObservations>> = { items: [], nextCursor: null };
  let selectedObservations: ObservationChoice[] = [];
  let comparison: ComparisonResult | null = null;
  let comparisonNotice: string | null = null;
  if (tab === "value") {
    const rawValueMetric = one(raw.valueMetric);
    const metric = membership(rawValueMetric, metrics);
    const rawValueEffective = one(raw.valueEffective);
    const effectiveOnly = rawValueEffective === "1";
    if (duplicated(raw.valueMetric) || duplicated(raw.valueEffective)
      || (rawValueMetric !== undefined && rawValueMetric !== "" && !metric)
      || (rawValueEffective !== undefined && rawValueEffective !== "" && rawValueEffective !== "1")) {
      invalidFilter.value = true;
    }
    try {
      const readValues = (value?: string) => listValueObservations(db, sessionToken, profile.id, {
        limit: 20, cursor: value, metric, effectiveOnly,
      });
      const valueCursor = cursorParam(raw.valueCursor);
      if (valueCursor.rejected) {
        invalid.value = true;
        observations = await readValues();
      } else {
        try {
          observations = await readValues(valueCursor.value);
        } catch (error) {
          if (error instanceof AppError && error.code === "invalid_input" && valueCursor.value) {
            invalid.value = true;
            observations = await readValues();
          } else {
            throw error;
          }
        }
      }
      effectiveObservations = await listValueObservations(db, sessionToken, profile.id, {
        effectiveOnly: true, limit: 20,
      }, {});
      const baseline = one(raw.compareBaseline);
      const against = one(raw.compareAgainst);
      if (baseline || against || duplicated(raw.compareBaseline) || duplicated(raw.compareAgainst)) {
        if (!baseline || !against || duplicated(raw.compareBaseline) || duplicated(raw.compareAgainst)) {
          comparisonNotice = text.value.chooseObservations;
        } else {
          try {
            comparison = await getValueComparison(db, sessionToken, baseline, against, profile.id) as ComparisonResult;
            selectedObservations = (await listValueObservations(db, sessionToken, profile.id, {
              effectiveOnly: true, limit: 2,
            }, { selected: [baseline, against] })).items;
          } catch (error) {
            if (error instanceof AppError && (error.code === "invalid_input" || error.code === "not_found")) {
              comparisonNotice = text.value.chooseObservations;
            } else {
              throw error;
            }
          }
        }
      }
    } catch {
      unavailable.value = true;
    }
  }

  const labelIds: Array<string | null | undefined> = [profile.storeId];
  if (commercialHistory) labelIds.push(...commercialHistory.items.map((item) => item.storeId));
  if (commercial) labelIds.push(...commercial.offers.map((item) => item.storeId));
  if (notes) labelIds.push(...notes.items.map((item) => item.storeId));
  if (observations) labelIds.push(...observations.items.map((item) => item.storeId));
  labelIds.push(...effectiveObservations.items.map((item) => item.storeId), ...selectedObservations.map((item) => item.storeId));
  if (journeyEvidence) labelIds.push(...journeyEvidence.items.map((item) => item.storeId));
  if (journey) {
    labelIds.push(...journey.priorStoreHistory.events.map((event) => event.storeId));
    labelIds.push(...journey.priorStoreHistory.journeyEvidence.map((item) => item.storeId));
    labelIds.push(...journey.pilot.history.map((item) => item.storeId));
  }
  storeLabels = await readLabels(db, sessionToken, labelIds);

  const observationChoice = ({ id, metric, unit, phase, numericValue, observedAt, storeId }: ObservationChoice): ObservationChoice =>
    ({ id, metric, unit, phase, numericValue, observedAt, storeId, storeName: storeId ? storeLabels[storeId] : null });

  const profilePath = `/${locale}/admin/merchants/${profile.id}`;
  const commercialQuery = {
    commercialType: membership(one(raw.commercialType), recordTypes),
    commercialEffective: one(raw.commercialEffective) === "1" ? "1" : undefined,
  };
  const noteQuery = {
    noteKind: membership(one(raw.noteKind), noteKinds),
    noteEffective: one(raw.noteEffective) === "1" ? "1" : undefined,
  };
  const valueQuery = {
    valueMetric: membership(one(raw.valueMetric), metrics),
    valueEffective: one(raw.valueEffective) === "1" ? "1" : undefined,
  };

  return (
    <FounderShell locale={locale} csrf={csrf}>
      <FounderPageHeading
        backLink={{ href: backHref, label: text.common.backToMerchants }}
        title={profile.displayName}
        badges={
          <>
            <FounderStatusBadge
              tone={archived ? "neutral" : "success"}
              label={archived ? text.status.merchant.archived : text.status.merchant.active}
            />
            <FounderStatusBadge tone="info" label={text.status.research[profile.researchState]} />
            {profile.pilotState ? (
              <FounderStatusBadge tone="neutral" label={text.status.pilot[profile.pilotState]} />
            ) : null}
            <FounderStatusBadge
              tone={profile.storeId ? "success" : "neutral"}
              label={profile.storeId ? text.status.storeLink.linked : text.status.storeLink.unlinked}
            />
            <span className="badge badge-tone-neutral">
              {text.common.revision} <span className="numeric" dir="ltr">{profile.revision}</span>
            </span>
          </>
        }
        subtitle={text.profile.description}
        meta={<FounderDateTime locale={locale} value={profile.createdAt} />}
      />

        {invalidTab ? <p className="form-notice" role="status">{text.profile.invalidTab}</p> : null}

        <nav className="merchant-tabs" aria-label={text.profile.tabLabel}>
          {tabLinks.map((item) => (
            <Link
              key={item.id}
              href={profileHref(locale, profile.id, { tab: item.id, back })}
              aria-current={tab === item.id ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="merchant-section-links">
          {tab === "overview" && commercial && commercialHistory ? (
            <><a className="text-link" href="#merchant-commercial-record">{text.profile.recordOffer}</a>
              <a className="text-link" href="#merchant-commercial-history">{text.profile.historyTitle}</a></>
          ) : null}
          {tab === "journey" && journey ? <a className="text-link" href="#merchant-journey-evidence-title">{text.journey.evidenceTitle}</a> : null}
          {tab === "value" && observations ? <a className="text-link" href="#merchant-value-add-title">{text.value.addTitle}</a> : null}
          {tab === "notes" && notes ? <a className="text-link" href="#merchant-notes-add-title">{text.notes.addTitle}</a> : null}
        </div>

        {tab === "overview" ? (
          <>
            <section className="panel merchant-snapshot" aria-labelledby="merchant-snapshot-title">
              <div className="section-heading-inline">
                <div>
                  <h2 id="merchant-snapshot-title">{text.profile.snapshotTitle}</h2>
                  <p className="muted">{text.profile.snapshotDescription}</p>
                </div>
              </div>
              {archived ? <p className="form-notice">{text.profile.archivedNotice}</p> : null}
              <dl className="console-facts">
                {profile.businessName ? (
                  <div><dt>{text.fields.businessName}</dt><dd dir="auto">{profile.businessName}</dd></div>
                ) : null}
                {profile.category ? (
                  <div><dt>{text.fields.category}</dt><dd dir="auto">{profile.category}</dd></div>
                ) : null}
                <div>
                  <dt>{text.profile.snapshotSegment}</dt>
                  <dd>{profile.segment ? (text.status.segment[profile.segment] ?? profile.segment) : text.common.unknown}</dd>
                </div>
                <div>
                  <dt>{text.profile.snapshotChannel}</dt>
                  <dd>{profile.primaryChannel ? (text.status.channel[profile.primaryChannel] ?? profile.primaryChannel) : text.common.unknown}</dd>
                </div>
                <div>
                  <dt>{text.profile.snapshotFollowUp}</dt>
                  <dd>
                    {profile.followUpDate ? (
                      <span className={isPastDate(profile.followUpDate, cairoToday()) ? "merchant-overdue" : undefined}>
                        {isPastDate(profile.followUpDate, cairoToday()) ? `${text.directory.overdue} · ` : ""}
                        <span className="merchant-snapshot-numeric" dir="ltr">{profile.followUpDate}</span>
                      </span>
                    ) : text.common.unknown}
                  </dd>
                </div>
                <div>
                  <dt>{text.profile.snapshotNextAction}</dt>
                  <dd>{profile.nextAction ? <span dir="auto">{profile.nextAction}</span> : text.directory.noNextAction}</dd>
                </div>
                <div>
                  <dt>{text.profile.snapshotStore}</dt>
                  <dd>
                    {profile.storeId ? (
                      <Link className="text-link merchant-snapshot-store-link" href={`/${locale}/admin/stores/${profile.storeId}`}>
                        {profile.storeName ?? text.common.unknown}
                      </Link>
                    ) : text.directory.unlinkedStore}
                  </dd>
                </div>
                <div>
                  <dt>{text.profile.snapshotPilotDates}</dt>
                  <dd className="merchant-snapshot-numeric" dir="ltr">
                    {[profile.pilotStartDate, profile.pilotEndDate].filter(Boolean).length > 0
                      ? [profile.pilotStartDate, profile.pilotEndDate].filter(Boolean).join(" — ")
                      : text.common.unknown}
                  </dd>
                </div>
                <div>
                  <dt>{text.profile.snapshotPilotReview}</dt>
                  <dd className="merchant-snapshot-numeric" dir="ltr">
                    {profile.pilotReviewDate ?? text.common.unknown}
                  </dd>
                </div>
                <div>
                  <dt>{text.profile.snapshotCommercial}</dt>
                  <dd>
                    {commercial ? (
                      <span className="badge badge-tone-info">
                        {localized(text.status.response, commercial.profileResponseStatus) ?? commercial.profileResponseStatus}
                      </span>
                    ) : unavailable.commercial ? text.common.notAvailable : text.common.unknown}
                  </dd>
                </div>
                {profile.primaryProblem ? (
                  <div><dt>{text.profile.snapshotPrimaryProblem}</dt><dd dir="auto">{profile.primaryProblem}</dd></div>
                ) : null}
                {profile.reasonForInterest ? (
                  <div><dt>{text.profile.snapshotReasonForInterest}</dt><dd dir="auto">{profile.reasonForInterest}</dd></div>
                ) : null}
              </dl>
            </section>

            {unavailable.commercial ? (
              <p className="form-notice" role="status">{text.profile.historyUnavailable}</p>
            ) : null}
            <MerchantProfileEditor
              locale={locale}
              csrf={csrf}
              copy={text}
              errors={copy.errors}
              profile={profile}
              unlinkedStores={storePickers}
              pickerQuery={pickerQuery}
              pickerUnavailable={storePickerUnavailable}
              back={back}
            />

            {commercial && commercialHistory ? (
              <>
                <form className="merchant-filters" method="get" action={profilePath}>
                  <input type="hidden" name="tab" value="overview" />
                  {back ? <input type="hidden" name="back" value={back} /> : null}
                  <div className="field">
                    <label htmlFor="commercial-type">{text.profile.filterType}</label>
                    <select id="commercial-type" name="commercialType" defaultValue={commercialQuery.commercialType ?? ""}>
                      <option value="">{text.profile.allTypes}</option>
                      {recordTypes.map((value) => (
                        <option key={value} value={value}>{text.status.recordType[value]}</option>
                      ))}
                    </select>
                  </div>
                  <div className="check-field">
                    <label>
                      <input type="checkbox" name="commercialEffective" value="1" defaultChecked={commercialQuery.commercialEffective === "1"} />
                      <span>{text.profile.effectiveOnly}</span>
                    </label>
                  </div>
                  <div className="merchant-filter-actions">
                    <button className="button button-small" type="submit">{text.common.apply}</button>
                    <Link className="text-link" href={profileHref(locale, profile.id, { tab: "overview", back })}>{text.common.reset}</Link>
                  </div>
                </form>
                {invalidFilter.commercial ? <p className="form-notice" role="status">{text.profile.invalidFilter}</p> : null}
                {invalid.commercial ? <p className="form-notice" role="status">{text.profile.invalidCursor}</p> : null}
                <MerchantCommercial
                  locale={locale}
                  csrf={csrf}
                  copy={text}
                  errors={copy.errors}
                  profileId={profile.id}
                  scope={scope}
                  summary={commercial}
                  history={commercialHistory.items as CommercialHistory[]}
                  offers={commercialOffers}
                  storeLabels={storeLabels}
                />
                <div className="audit-pagination">
                  {hasCursorParam(raw.commercialCursor) ? (
                    <Link className="text-link" href={profileHref(locale, profile.id, { tab: "overview", back, entries: commercialQuery })}>
                      {text.profile.firstPage}
                    </Link>
                  ) : null}
                  {commercialHistory.nextCursor ? (
                    <Link className="text-link" href={profileHref(locale, profile.id, {
                      tab: "overview", back, entries: { ...commercialQuery, commercialCursor: commercialHistory.nextCursor },
                    })}>
                      {text.profile.nextPage}
                    </Link>
                  ) : null}
                </div>
              </>
            ) : null}
          </>
        ) : null}

        {tab === "journey" ? (
          unavailable.journey || !journey ? (
            <section className="panel merchant-unavailable">
              <p className="form-note">{text.journey.unavailable}</p>
              <Link className="button button-secondary" href={profileHref(locale, profile.id, { tab: "journey", back })}>
                {text.common.retry}
              </Link>
            </section>
          ) : (
            <>
              <MerchantJourneyDetails locale={locale} copy={text} journey={journey} storeLabels={storeLabels} />
              {invalid.journey ? <p className="form-notice" role="status">{text.profile.invalidCursor}</p> : null}
              <MerchantJourneyEvidence
                locale={locale}
                csrf={csrf}
                copy={text}
                errors={copy.errors}
                profileId={profile.id}
                items={journeyEvidence?.items ?? []}
                storeLabels={storeLabels}
                scope={scope}
                archived={archived}
              />
              <div className="audit-pagination">
                {hasCursorParam(raw.journeyCursor) ? (
                  <Link className="text-link" href={profileHref(locale, profile.id, { tab: "journey", back })}>{text.journey.firstPage}</Link>
                ) : null}
                {journeyEvidence?.nextCursor ? (
                  <Link className="text-link" href={profileHref(locale, profile.id, { tab: "journey", back, entries: { journeyCursor: journeyEvidence.nextCursor } })}>
                    {text.journey.nextPage}
                  </Link>
                ) : null}
              </div>
            </>
          )
        ) : null}

        {tab === "value" ? (
          unavailable.value || !observations ? (
            <section className="panel merchant-unavailable">
              <p className="form-note">{text.value.unavailable}</p>
              <Link className="button button-secondary" href={profileHref(locale, profile.id, { tab: "value", back })}>{text.common.retry}</Link>
            </section>
          ) : (
            <>
              <MerchantValueComparison
                locale={locale}
                profileId={profile.id}
                copy={text}
                action={profilePath}
                baseline={one(raw.compareBaseline) ?? ""}
                against={one(raw.compareAgainst) ?? ""}
                initial={{ items: effectiveObservations.items.map(observationChoice), nextCursor: effectiveObservations.nextCursor }}
                selected={selectedObservations.map(observationChoice)}
                result={comparison}
                hidden={{ tab: "value", back: back ?? undefined, valueMetric: valueQuery.valueMetric, valueEffective: valueQuery.valueEffective }}
              />
              {comparisonNotice ? <p className="form-notice" role="status">{comparisonNotice}</p> : null}
              <form className="merchant-filters" method="get" action={profilePath}>
                <input type="hidden" name="tab" value="value" />
                {back ? <input type="hidden" name="back" value={back} /> : null}
                <div className="field">
                  <label htmlFor="value-metric">{text.value.filterMetric}</label>
                  <select id="value-metric" name="valueMetric" defaultValue={valueQuery.valueMetric ?? ""}>
                    <option value="">{text.value.allMetrics}</option>
                    {metrics.map((value) => <option key={value} value={value}>{text.status.metric[value]}</option>)}
                  </select>
                </div>
                <div className="check-field">
                  <label>
                    <input type="checkbox" name="valueEffective" value="1" defaultChecked={valueQuery.valueEffective === "1"} />
                    <span>{text.value.effectiveOnly}</span>
                  </label>
                </div>
                <div className="merchant-filter-actions">
                  <button className="button button-small" type="submit">{text.common.apply}</button>
                  <Link className="text-link" href={profileHref(locale, profile.id, { tab: "value", back })}>{text.common.reset}</Link>
                </div>
              </form>
              {invalidFilter.value ? <p className="form-notice" role="status">{text.profile.invalidFilter}</p> : null}
              {invalid.value ? <p className="form-notice" role="status">{text.profile.invalidCursor}</p> : null}
              <MerchantValueObservations
                locale={locale}
                csrf={csrf}
                copy={text}
                errors={copy.errors}
                profileId={profile.id}
                observations={observations.items}
                storeLabels={storeLabels}
                archived={archived}
                scope={scope}
              />
              <div className="audit-pagination">
                {hasCursorParam(raw.valueCursor) ? (
                  <Link className="text-link" href={profileHref(locale, profile.id, { tab: "value", back, entries: valueQuery })}>{text.value.firstPage}</Link>
                ) : null}
                {observations.nextCursor ? (
                  <Link className="text-link" href={profileHref(locale, profile.id, {
                    tab: "value", back, entries: { ...valueQuery, valueCursor: observations.nextCursor },
                  })}>
                    {text.value.nextPage}
                  </Link>
                ) : null}
              </div>
            </>
          )
        ) : null}

        {tab === "notes" ? (
          unavailable.notes || !notes || !support ? (
            <section className="panel merchant-unavailable">
              <p className="form-note">{text.notes.unavailable}</p>
              <Link className="button button-secondary" href={profileHref(locale, profile.id, { tab: "notes", back })}>{text.common.retry}</Link>
            </section>
          ) : (
            <>
              <section className="panel" aria-labelledby="merchant-support-summary">
                <h2 id="merchant-support-summary">{text.notes.supportTitle}</h2>
                <p className="muted">{text.notes.supportBody}</p>
                <dl className="console-facts">
                  <div><dt>{text.notes.supportCount}</dt><dd>{support.effectiveSupportCount}</dd></div>
                  <div><dt>{text.notes.knownMinutes}</dt><dd>{support.knownMinutes} {text.common.minutes}</dd></div>
                  <div><dt>{text.notes.unknownDuration}</dt><dd>{support.unknownDurationCount}</dd></div>
                </dl>
                <p className="form-note">{text.notes.interviewsExcluded}</p>
              </section>
              <form className="merchant-filters" method="get" action={profilePath}>
                <input type="hidden" name="tab" value="notes" />
                {back ? <input type="hidden" name="back" value={back} /> : null}
                <div className="field">
                  <label htmlFor="note-kind">{text.notes.filterKind}</label>
                  <select id="note-kind" name="noteKind" defaultValue={noteQuery.noteKind ?? ""}>
                    <option value="">{text.notes.allKinds}</option>
                    {noteKinds.map((value) => <option key={value} value={value}>{text.status.noteKind[value]}</option>)}
                  </select>
                </div>
                <div className="check-field">
                  <label>
                    <input type="checkbox" name="noteEffective" value="1" defaultChecked={noteQuery.noteEffective === "1"} />
                    <span>{text.notes.effectiveOnly}</span>
                  </label>
                </div>
                <div className="merchant-filter-actions">
                  <button className="button button-small" type="submit">{text.common.apply}</button>
                  <Link className="text-link" href={profileHref(locale, profile.id, { tab: "notes", back })}>{text.common.reset}</Link>
                </div>
              </form>
              {invalidFilter.notes ? <p className="form-notice" role="status">{text.profile.invalidFilter}</p> : null}
              {invalid.notes ? <p className="form-notice" role="status">{text.profile.invalidCursor}</p> : null}
              <MerchantNotes
                locale={locale}
                csrf={csrf}
                copy={text}
                errors={copy.errors}
                profileId={profile.id}
                notes={notes.items}
                storeLabels={storeLabels}
                archived={archived}
                scope={scope}
              />
              <div className="audit-pagination">
                {hasCursorParam(raw.noteCursor) ? (
                  <Link className="text-link" href={profileHref(locale, profile.id, { tab: "notes", back, entries: noteQuery })}>{text.notes.firstPage}</Link>
                ) : null}
                {notes.nextCursor ? (
                  <Link className="text-link" href={profileHref(locale, profile.id, {
                    tab: "notes", back, entries: { ...noteQuery, noteCursor: notes.nextCursor },
                  })}>
                    {text.notes.nextPage}
                  </Link>
                ) : null}
              </div>
            </>
          )
        ) : null}
    </FounderShell>
  );
}
