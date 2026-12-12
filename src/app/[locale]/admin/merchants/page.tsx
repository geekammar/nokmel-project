import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { isLocale } from "@/i18n/locale";
import { merchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { identityCopy } from "@/i18n/identity";
import { AppError } from "@/modules/identity";
import { DISCOVERY_ATTENTION_LIMIT } from "@/modules/merchant-discovery";
import { MerchantAddProspect } from "@/ui/founder-merchant-add";
import { MerchantDirectoryForm } from "@/ui/merchant-directory-form";
import { FounderPageHeading } from "@/ui/founder-page-heading";
import { FounderSection } from "@/ui/founder-section";
import { FounderShell } from "@/ui/founder-shell";
import { FounderStatePanel } from "@/ui/founder-state-panel";
import { FounderStatusBadge, type FounderStatusTone } from "@/ui/founder-status-badges";
import {
  cairoToday, directoryHref, directoryQueryRecord, hasDirectoryFilters, isPastDate, localized, merchantQuery, profileHref,
} from "@/ui/merchant-discovery-view";
import { pageCsrfToken, pageSessionToken, redirectFounderLogin, requireAdminPage } from "../../_lib/page-session";
import { loadMerchantsDirectoryPage } from "./_lib/load-merchants";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;

const directoryStates = {
  pilot: ["proposed", "participating", "completed", "stopped"] as const,
  segment: ["S1", "S2", "S3", "S4"] as const,
};

/** Number of attention rows shown before the "show all" disclosure. */
const ATTENTION_PREVIEW = 3;

const advancedKeys = [
  "archive", "segment", "primaryChannel", "pilotState", "followUp", "followUpFrom", "followUpThrough",
] as const;

const chipKeys = [
  "q", "archive", "segment", "primaryChannel", "pilotState", "followUp", "followUpFrom", "followUpThrough",
] as const;

function attentionTone(reason: string): FounderStatusTone {
  return reason === "missing_baseline" ? "info" : "warning";
}

function extras(current: ReturnType<typeof directoryQueryRecord>, keys: readonly string[]): boolean {
  return keys.every((key) => current[key] === undefined);
}

export default async function AdminMerchantsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/merchants">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireAdminPage(locale, `/${locale}/admin/merchants`);
  const csrf = await pageCsrfToken(locale, true);
  const sessionToken = await pageSessionToken(locale, true);
  const raw = await searchParams as Query;
  const db = database();
  const copy = identityCopy[locale];
  const founder = founderConsoleCopy[locale];
  const text = merchantDiscoveryCopy[locale];

  let loaded;
  try {
    loaded = await loadMerchantsDirectoryPage(db, sessionToken, raw);
  } catch (error) {
    if (error instanceof AppError && error.code === "forbidden") {
      await redirectFounderLogin(locale, `/${locale}/admin/merchants`);
    }
    throw error;
  }

  const {
    page, attention, effectiveFilters, invalidQuery, ignoredQueryParams, unavailable, attentionUnavailable,
  } = loaded;

  const current = directoryQueryRecord(effectiveFilters);
  const back = merchantQuery(current);
  const today = cairoToday();
  const filtered = hasDirectoryFilters(effectiveFilters);
  const hasCursor = Boolean(current.cursor);
  const attentionCapped = !attentionUnavailable && attention.length === DISCOVERY_ATTENTION_LIMIT;
  const archiveValue = current.archive ?? "active";

  const hasAdvancedFilters = advancedKeys.some((key) => {
    const value = current[key];
    if (value === undefined || value === "") return false;
    if (key === "archive" && value === "active") return false;
    return true;
  });

  const narrowedBeyondArchive = [
    "q", "segment", "primaryChannel", "pilotState", "followUp", "followUpFrom", "followUpThrough",
  ].some((key) => current[key] !== undefined);

  // Quick preset active state: the preset is active only when it fully describes the effective query.
  const quickActive = {
    all: !filtered && !hasCursor,
    due: current.followUp === "due" && !hasCursor && archiveValue === "active"
      && extras(current, ["q", "archive", "segment", "primaryChannel", "pilotState", "followUpFrom", "followUpThrough", "limit"]),
    pilot: current.pilotState === "participating" && !hasCursor && archiveValue === "active"
      && extras(current, ["q", "archive", "segment", "primaryChannel", "followUp", "followUpFrom", "followUpThrough", "limit"]),
    archived: current.archive === "archived" && !hasCursor
      && extras(current, ["q", "segment", "primaryChannel", "pilotState", "followUp", "followUpFrom", "followUpThrough", "limit"]),
  };

  const statusOptions = (values: readonly string[], map: Record<string, string>) => values.map((value) => ({
    value, label: map[value] ?? value,
  }));

  const chipLabels: Record<(typeof chipKeys)[number], string> = {
    q: text.directory.searchChip,
    archive: text.directory.archive,
    segment: text.directory.segment,
    primaryChannel: text.directory.channel,
    pilotState: text.directory.pilot,
    followUp: text.directory.followUp,
    followUpFrom: text.directory.from,
    followUpThrough: text.directory.through,
  };

  const chipValue = (key: (typeof chipKeys)[number]): string | null => {
    const value = current[key];
    if (value === undefined || value === "") return null;
    switch (key) {
      case "archive":
        return value === "archived" ? text.directory.archiveArchived
          : value === "all" ? text.directory.archiveAll : null;
      case "segment":
      case "primaryChannel":
      case "pilotState":
        if (value === "unknown") return text.directory.unknownValue;
        if (key === "primaryChannel") return localized(text.status.channel, value) ?? value;
        if (key === "pilotState") return localized(text.status.pilot, value) ?? value;
        return value;
      case "followUp":
        return value === "due" ? text.directory.followUpDue
          : value === "upcoming" ? text.directory.followUpUpcoming : text.directory.followUpUnset;
      default:
        return value;
    }
  };

  const chips = chipKeys
    .map((key) => {
      const value = chipValue(key);
      if (value === null) return null;
      return { key, label: `${chipLabels[key]}: ${value}` };
    })
    .filter((chip): chip is { key: (typeof chipKeys)[number]; label: string } => chip !== null);

  const profileLink = (profileId: string, tab: "overview" | "value" = "overview") =>
    profileHref(locale, profileId, { tab, back });

  const attentionRow = (item: (typeof attention)[number]) => {
    const overdue = item.reason === "follow_up_due" && isPastDate(item.dueDate, today);
    const targetTab = item.reason === "missing_baseline" ? "value" : "overview";
    return (
      <li key={`${item.profileId}-${item.reason}`}>
        <div className="merchant-attention-main">
          <div className="merchant-attention-title">
            <Link className="entity-title" href={profileLink(item.profileId, targetTab)} dir="auto">
              {item.displayName}
            </Link>
            <FounderStatusBadge tone={attentionTone(item.reason)} label={text.status.attention[item.reason]} />
          </div>
          <div className="merchant-badges">
            {item.dueDate ? (
              <FounderStatusBadge
                tone={overdue ? "error" : "warning"}
                label={
                  <>
                    {overdue ? text.directory.overdue : text.directory.due}:{" "}
                    <span dir="ltr">{item.dueDate}</span>
                  </>
                }
              />
            ) : null}
          </div>
          <p className="merchant-next-action">
            {item.nextAction ? <span dir="auto">{item.nextAction}</span> : (
              <span>{text.directory.noNextAction}</span>
            )}
          </p>
        </div>
        <div className="merchant-attention-actions">
          <Link className="text-link" href={profileLink(item.profileId, targetTab)}>
            {text.directory.openProfile}
          </Link>
        </div>
      </li>
    );
  };

  return (
    <FounderShell locale={locale} csrf={csrf}>
      <FounderPageHeading
        title={text.directory.title}
        subtitle={text.directory.description}
        actions={<MerchantAddProspect locale={locale} csrf={csrf} copy={text} errors={copy.errors} />}
      />

      {invalidQuery ? <p className="form-notice" role="status">{text.directory.invalidQuery}</p>
        : ignoredQueryParams ? <p className="form-notice" role="status">{text.directory.ignoredQuery}</p>
          : null}

      <FounderSection
        title={text.directory.attentionTitle}
        titleId="merchant-attention-title"
        badge={
          !attentionUnavailable && attention.length > 0 ? (
            <FounderStatusBadge
              tone="neutral"
              label={text.directory.attentionCount.replace("{count}", String(attention.length))}
            />
          ) : undefined
        }
        footer={attentionCapped ? <p className="form-note">{text.directory.attentionCapped}</p> : undefined}
      >
        {attentionUnavailable ? (
          <FounderStatePanel
            kind="unavailable"
            title={founder.common.unavailable}
            body={text.directory.attentionUnavailable}
            action={
              <Link className="button button-secondary" href={directoryHref(locale, current)}>{text.common.retry}</Link>
            }
          />
        ) : attention.length === 0 ? (
          <p className="muted">{text.directory.attentionEmpty}</p>
        ) : (
          <>
            <ul className="merchant-attention-list">
              {attention.slice(0, ATTENTION_PREVIEW).map(attentionRow)}
            </ul>
            {attention.length > ATTENTION_PREVIEW ? (
              <details className="merchant-attention-more">
                <summary>{text.directory.showAllAttention.replace("{count}", String(attention.length))}</summary>
                <ul className="merchant-attention-list">
                  {attention.slice(ATTENTION_PREVIEW).map(attentionRow)}
                </ul>
              </details>
            ) : null}
          </>
        )}
      </FounderSection>

      <FounderSection title={text.directory.listTitle} titleId="merchant-directory-title">
        <MerchantDirectoryForm locale={locale} className="merchant-search" role="search">
          {(["archive", "segment", "primaryChannel", "pilotState", "followUp", "followUpFrom", "followUpThrough", "limit"] as const).map((key) =>
            current[key] && current[key] !== "active" ? <input key={key} type="hidden" name={key} value={current[key]} /> : null)}
          <label className="merchant-search-input">
            <span className="visually-hidden">{text.directory.searchLabel}</span>
            <input
              name="q"
              type="search"
              defaultValue={current.q ?? ""}
              maxLength={100}
              dir="auto"
              placeholder={text.directory.searchPlaceholder}
              aria-label={text.directory.searchLabel}
            />
          </label>
          <button className="button" type="submit" aria-label={text.directory.searchLabel}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="8.5" cy="8.5" r="5" />
              <path d="m12.5 12.5 4 4" />
            </svg>
          </button>
        </MerchantDirectoryForm>

        <ul className="merchant-quick-chips" aria-label={text.directory.activeFilters}>
          <li>
            <Link href={directoryHref(locale, {})} aria-current={quickActive.all || undefined}>
              {text.directory.quickAll}
            </Link>
          </li>
          <li>
            <Link href={directoryHref(locale, { followUp: "due" })} aria-current={quickActive.due || undefined}>
              {text.directory.quickDue}
            </Link>
          </li>
          <li>
            <Link href={directoryHref(locale, { pilotState: "participating" })} aria-current={quickActive.pilot || undefined}>
              {text.directory.quickPilot}
            </Link>
          </li>
          <li>
            <Link href={directoryHref(locale, { archive: "archived" })} aria-current={quickActive.archived || undefined}>
              {text.directory.quickArchived}
            </Link>
          </li>
        </ul>

        <details className="founder-filter-disclosure merchant-filters-disclosure" open={hasAdvancedFilters || undefined}>
          <summary className="founder-filter-summary">
            <span className="founder-filter-summary-label">
              <span>{text.directory.filtersTitle}</span>
              {hasAdvancedFilters ? (
                <FounderStatusBadge tone="info" label={String(advancedKeys.filter((key) => {
                  const value = current[key];
                  if (value === undefined || value === "") return false;
                  return !(key === "archive" && value === "active");
                }).length)} />
              ) : null}
            </span>
          </summary>
          <div className="founder-filter-body">
            <MerchantDirectoryForm locale={locale} className="merchant-advanced-filters">
              {current.q ? <input type="hidden" name="q" value={current.q} /> : null}
              {current.limit ? <input type="hidden" name="limit" value={current.limit} /> : null}
              <div className="field">
                <label htmlFor="merchant-archive">{text.directory.archive}</label>
                <select id="merchant-archive" name="archive" defaultValue={archiveValue}>
                  <option value="active">{text.directory.archiveActive}</option>
                  <option value="archived">{text.directory.archiveArchived}</option>
                  <option value="all">{text.directory.archiveAll}</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="merchant-pilot">{text.directory.pilot}</label>
                <select id="merchant-pilot" name="pilotState" defaultValue={current.pilotState ?? ""}>
                  <option value="">{text.directory.any}</option>
                  <option value="unknown">{text.directory.unknownValue}</option>
                  {statusOptions(directoryStates.pilot, text.status.pilot).map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="merchant-segment">{text.directory.segment}</label>
                <select id="merchant-segment" name="segment" defaultValue={current.segment ?? ""}>
                  <option value="">{text.directory.any}</option>
                  <option value="unknown">{text.directory.unknownValue}</option>
                  {statusOptions(directoryStates.segment, {}).map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="merchant-channel">{text.directory.channel}</label>
                <select id="merchant-channel" name="primaryChannel" defaultValue={current.primaryChannel ?? ""}>
                  <option value="">{text.directory.any}</option>
                  <option value="unknown">{text.directory.unknownValue}</option>
                  {Object.entries(text.status.channel).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="merchant-follow-up">{text.directory.followUp}</label>
                <select id="merchant-follow-up" name="followUp" defaultValue={current.followUp ?? ""}>
                  <option value="">{text.directory.followUpAny}</option>
                  <option value="due">{text.directory.followUpDue}</option>
                  <option value="upcoming">{text.directory.followUpUpcoming}</option>
                  <option value="unset">{text.directory.followUpUnset}</option>
                </select>
              </div>
              <div className="field">
                <label htmlFor="merchant-follow-up-from">{text.directory.from}</label>
                <input id="merchant-follow-up-from" name="followUpFrom" type="date" defaultValue={current.followUpFrom ?? ""} />
              </div>
              <div className="field">
                <label htmlFor="merchant-follow-up-through">{text.directory.through}</label>
                <input id="merchant-follow-up-through" name="followUpThrough" type="date" defaultValue={current.followUpThrough ?? ""} />
              </div>
              <div className="merchant-filter-actions">
                <button className="button button-small" type="submit">{text.common.apply}</button>
                <Link className="text-link" href={`/${locale}/admin/merchants`}>{text.common.reset}</Link>
              </div>
            </MerchantDirectoryForm>
          </div>
        </details>

        {chips.length > 0 ? (
          <ul className="merchant-filter-chips" aria-label={text.directory.activeFilters}>
            {chips.map((chip) => (
              <li key={chip.key}>
                <span className="merchant-filter-chip">
                  {chip.label}
                  <Link
                    aria-label={text.directory.removeFilter.replace("{label}", chip.label)}
                    href={directoryHref(locale, { ...current, [chip.key]: undefined, cursor: undefined })}
                  >
                    <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                      <path d="m3.5 3.5 7 7M10.5 3.5l-7 7" />
                    </svg>
                  </Link>
                </span>
              </li>
            ))}
            <li>
              <Link className="merchant-filter-reset" href={directoryHref(locale, {})}>{text.directory.resetAll}</Link>
            </li>
          </ul>
        ) : null}

        {unavailable ? (
          <FounderStatePanel
            kind="unavailable"
            title={founder.common.unavailable}
            body={text.directory.unavailable}
            action={
              <Link className="button button-secondary" href={directoryHref(locale, current)}>{text.common.retry}</Link>
            }
          />
        ) : !page ? null : page.items.length === 0 ? (
          hasCursor ? (
            <FounderStatePanel
              kind="empty"
              title={text.directory.emptyCursorTitle}
              body={text.directory.emptyCursorBody}
              action={
                <Link className="button button-secondary" href={directoryHref(locale, { ...current, cursor: undefined })}>
                  {text.directory.first}
                </Link>
              }
            />
          ) : archiveValue === "archived" && !narrowedBeyondArchive ? (
            <FounderStatePanel
              kind="empty"
              title={text.directory.archivedEmptyTitle}
              body={text.directory.archivedEmptyBody}
              action={
                <Link className="button button-secondary" href={directoryHref(locale, {})}>
                  {text.directory.backToActive}
                </Link>
              }
            />
          ) : filtered ? (
            <FounderStatePanel
              kind="empty"
              title={text.directory.noResultsTitle}
              body={text.directory.noResults}
              action={
                <Link className="button button-secondary" href={directoryHref(locale, {})}>
                  {text.common.reset}
                </Link>
              }
            />
          ) : (
            <FounderStatePanel
              kind="empty"
              title={text.directory.emptyTitle}
              body={text.directory.emptyBody}
              action={
                <Link className="button button-secondary" href={directoryHref(locale, { ...current, archive: "archived", cursor: undefined })}>
                  {text.directory.viewArchived}
                </Link>
              }
            />
          )
        ) : (
          <ul className="entity-list merchant-directory-list">
            {page.items.map((profile) => {
              const overdue = isPastDate(profile.followUpDate, today);
              return (
                <li key={profile.id}>
                  <div className="merchant-directory-main">
                    <div className="merchant-directory-title">
                      <Link className="entity-title" href={profileLink(profile.id)} dir="auto">
                        {profile.displayName}
                      </Link>
                      {profile.businessName ? (
                        <span className="merchant-directory-business" dir="auto">{profile.businessName}</span>
                      ) : null}
                    </div>
                    <div className="merchant-badges">
                      {profile.archived ? (
                        <span className="badge badge-tone-neutral">{text.status.merchant.archived}</span>
                      ) : null}
                      <span className={`badge ${profile.researchState === "interviewed" ? "badge-tone-info" : "badge-tone-neutral"}`}>
                        {text.status.research[profile.researchState]}
                      </span>
                      {profile.pilotState ? (
                        <span className="badge badge-tone-info">{text.status.pilot[profile.pilotState]}</span>
                      ) : null}
                      <span className={`badge ${profile.storeId ? "badge-tone-success" : "badge-tone-neutral"}`}>
                        {profile.storeId
                          ? `${text.directory.linkedStore}: ${profile.storeName ?? text.common.unknown}`
                          : text.directory.unlinkedStore}
                      </span>
                    </div>
                    <p className="merchant-directory-next">
                      {text.directory.nextAction}:{" "}
                      {profile.nextAction ? <span dir="auto">{profile.nextAction}</span> : text.directory.noNextAction}
                      {profile.followUpDate ? (
                        <>
                          {" · "}
                          <span className={overdue ? "merchant-overdue" : undefined}>
                            {overdue ? text.directory.overdue : text.directory.due}:{" "}
                            <span className="numeric" dir="ltr">{profile.followUpDate}</span>
                          </span>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <div className="merchant-directory-actions">
                    <Link className="button button-small button-secondary" href={profileLink(profile.id)}>
                      {text.directory.openProfile}
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {!unavailable && page && page.items.length > 0 && (hasCursor || page.nextCursor) ? (
          <div className="audit-pagination">
            {hasCursor ? (
              <Link className="text-link" href={directoryHref(locale, { ...current, cursor: undefined })}>
                {text.directory.first}
              </Link>
            ) : null}
            {page.nextCursor ? (
              <Link className="text-link" href={directoryHref(locale, { ...current, cursor: page.nextCursor })}>
                {text.directory.next}
              </Link>
            ) : null}
          </div>
        ) : null}
      </FounderSection>
    </FounderShell>
  );
}
