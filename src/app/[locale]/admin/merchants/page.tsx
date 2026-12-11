import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { isLocale } from "@/i18n/locale";
import { merchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { identityCopy } from "@/i18n/identity";
import { AppError } from "@/modules/identity";
import {
  DISCOVERY_ATTENTION_LIMIT, listDiscoveryAttention, listDiscoveryProfiles,
} from "@/modules/merchant-discovery";
import { MerchantAddProspect } from "@/ui/founder-merchant-add";
import { formatFounderDateTime } from "@/ui/founder-format";
import {
  cairoToday, directoryHref, isPastDate, merchantQuery, profileHref,
} from "@/ui/merchant-discovery-view";
import { PageHeader } from "@/ui/page-header";
import { pageCsrfToken, pageSessionToken, requireAdminPage } from "../../_lib/page-session";

export const dynamic = "force-dynamic";

const filterKeys = [
  "q", "limit", "cursor", "segment", "primaryChannel", "pilotState", "archive", "followUp",
  "followUpFrom", "followUpThrough",
] as const;

type Query = Record<string, string | string[] | undefined>;

function readFilters(query: Query): { params: URLSearchParams; invalid: boolean } {
  const params = new URLSearchParams();
  let invalid = false;
  for (const [key, value] of Object.entries(query)) {
    if (!(filterKeys as readonly string[]).includes(key)) {
      invalid = true;
      continue;
    }
    if (typeof value !== "string") {
      invalid = true;
      continue;
    }
    params.set(key, value);
  }
  return { params, invalid };
}

const directoryStates = {
  pilot: ["proposed", "participating", "completed", "stopped"] as const,
  segment: ["S1", "S2", "S3", "S4"] as const,
};

export default async function AdminMerchantsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/merchants">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  await requireAdminPage(locale, `/${locale}/admin/merchants`);
  const csrf = await pageCsrfToken(locale);
  const sessionToken = await pageSessionToken(locale);
  const raw = await searchParams as Query;
  const { params: filters, invalid: invalidFilters } = readFilters(raw);
  const db = database();
  const copy = identityCopy[locale];
  const founder = founderConsoleCopy[locale];
  const text = merchantDiscoveryCopy[locale];

  let page;
  let invalidQuery = invalidFilters;
  let unavailable = false;
  try {
    page = await listDiscoveryProfiles(db, sessionToken, filters);
  } catch (error) {
    if (error instanceof AppError && error.code === "invalid_input") {
      invalidQuery = true;
      try {
        page = await listDiscoveryProfiles(db, sessionToken, { limit: 20 });
      } catch {
        unavailable = true;
        page = null;
      }
    } else {
      throw error;
    }
  }

  let attention: Awaited<ReturnType<typeof listDiscoveryAttention>> = [];
  let attentionUnavailable = false;
  try {
    attention = await listDiscoveryAttention(db, sessionToken);
  } catch {
    attentionUnavailable = true;
  }

  const current = {
    q: filters.get("q") ?? undefined,
    archive: filters.get("archive") ?? undefined,
    segment: filters.get("segment") ?? undefined,
    primaryChannel: filters.get("primaryChannel") ?? undefined,
    pilotState: filters.get("pilotState") ?? undefined,
    followUp: filters.get("followUp") ?? undefined,
    followUpFrom: filters.get("followUpFrom") ?? undefined,
    followUpThrough: filters.get("followUpThrough") ?? undefined,
    limit: filters.get("limit") ?? undefined,
    cursor: filters.get("cursor") ?? undefined,
  };
  const back = merchantQuery(current);
  const today = cairoToday();
  const statusOptions = (values: readonly string[], map: Record<string, string>) => values.map((value) => ({
    value, label: map[value] ?? value,
  }));

  return (
    <div className="shell auth-shell founder-shell">
      <PageHeader locale={locale} path="/admin/merchants" copy={copy.common} errors={copy.errors} csrf={csrf} isAdmin />
      <main className="admin-main">
        <div className="section-heading">
          <Link className="text-link" href={`/${locale}/admin`}>{text.common.backToConsole}</Link>
          <p className="console-eyebrow">{founder.common.founderConsole}</p>
          <h1>{text.directory.title}</h1>
          <p>{text.directory.description}</p>
          <div className="console-heading-actions">
            <Link className="text-link" href={`/${locale}/admin/audit?scope=platform`}>
              {founder.common.platformActivity}
            </Link>
            <span className="form-note">{founder.list.auditHint}</span>
          </div>
        </div>

        <MerchantAddProspect locale={locale} csrf={csrf} copy={text} errors={copy.errors} />

        {invalidQuery ? <p className="form-notice" role="status">{text.directory.invalidQuery}</p> : null}

        <section className="panel" aria-labelledby="merchant-attention-title">
          <div className="section-heading-inline">
            <div>
              <h2 id="merchant-attention-title">{text.directory.attentionTitle}</h2>
              <p className="muted">{text.directory.attentionDescription}</p>
            </div>
            <span className="badge badge-tone-neutral">{DISCOVERY_ATTENTION_LIMIT}</span>
          </div>
          {attentionUnavailable ? (
            <div className="merchant-unavailable">
              <p className="form-note">{text.directory.unavailable}</p>
              <Link className="button button-secondary" href={directoryHref(locale, current)}>{text.common.retry}</Link>
            </div>
          ) : attention.length === 0 ? (
            <p className="muted">{text.directory.attentionEmpty}</p>
          ) : (
            <ul className="merchant-attention-list">
              {attention.map((item) => {
                const overdue = item.reason === "follow_up_due" && isPastDate(item.dueDate, today);
                const targetTab = item.reason === "missing_baseline" ? "value" : "overview";
                return (
                  <li key={`${item.profileId}-${item.reason}`}>
                    <div className="merchant-attention-main">
                      <Link className="entity-title" href={profileHref(locale, item.profileId, { tab: targetTab, back })}>
                        {text.status.attention[item.reason]}
                      </Link>
                      <div className="merchant-badges">
                        {item.dueDate ? (
                          <span className={`badge ${overdue ? "badge-tone-error" : "badge-tone-warning"}`}>
                            {overdue ? text.directory.overdue : text.directory.due}: <bdi className="merchant-calendar-date" dir="ltr">{item.dueDate}</bdi>
                          </span>
                        ) : null}
                        {item.nextAction ? <span className="merchant-next-action" dir="auto">{item.nextAction}</span> : (
                          <span className="form-note">{text.directory.noNextAction}</span>
                        )}
                      </div>
                    </div>
                    <Link className="text-link" href={profileHref(locale, item.profileId, { tab: targetTab, back })}>
                      {text.directory.openProfile}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="form-note">{text.directory.attentionLimit}</p>
        </section>

        <section className="panel" aria-labelledby="merchant-directory-title">
          <div className="section-heading-inline">
            <div>
              <h2 id="merchant-directory-title">{text.directory.listTitle}</h2>
              <p className="muted">{text.directory.directoryNote}</p>
            </div>
            <span className="badge badge-tone-neutral">{text.directory.listCount}</span>
          </div>

          <form className="merchant-filters" method="get" action={`/${locale}/admin/merchants`}>
            <div className="field">
              <label htmlFor="merchant-q">{text.directory.search}</label>
              <input id="merchant-q" name="q" defaultValue={current.q ?? ""} maxLength={100} dir="auto" />
              <p className="form-note">{text.directory.searchHint}</p>
            </div>
            <div className="field">
              <label htmlFor="merchant-archive">{text.directory.archive}</label>
              <select id="merchant-archive" name="archive" defaultValue={current.archive ?? "active"}>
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
          </form>

          {unavailable ? (
            <div className="merchant-unavailable">
              <p className="form-note">{text.directory.unavailable}</p>
              <Link className="button button-secondary" href={directoryHref(locale, current)}>{text.common.retry}</Link>
            </div>
          ) : !page ? null : page.items.length === 0 ? (
            <div className="empty-panel">
              <h3>{text.directory.emptyTitle}</h3>
              <p className="muted">{filters.size > 0 ? text.directory.noResults : text.directory.emptyBody}</p>
            </div>
          ) : (
            <ul className="entity-list merchant-directory-list">
              {page.items.map((profile) => {
                const overdue = isPastDate(profile.followUpDate, today);
                return (
                  <li key={profile.id}>
                    <div className="merchant-directory-main">
                      <Link className="entity-title" href={profileHref(locale, profile.id, { tab: "overview", back })} dir="auto">
                        {profile.displayName}
                      </Link>
                      {profile.businessName ? <p className="muted" dir="auto">{profile.businessName}</p> : null}
                      <div className="merchant-badges">
                        <span className={`badge ${profile.archived ? "badge-tone-neutral" : "badge-tone-success"}`}>
                          {profile.archived ? text.status.merchant.archived : text.status.merchant.active}
                        </span>
                        <span className="badge badge-tone-info">{text.status.research[profile.researchState]}</span>
                        {profile.pilotState ? (
                          <span className="badge badge-tone-neutral">{text.status.pilot[profile.pilotState]}</span>
                        ) : null}
                        <span className={`badge ${profile.storeId ? "badge-tone-success" : "badge-tone-neutral"}`}>
                          {profile.storeId ? text.status.storeLink.linked : text.status.storeLink.unlinked}
                        </span>
                      </div>
                      {profile.storeName ? <p className="muted" dir="auto">{profile.storeName}</p> : null}
                      <p className="form-note">
                        {text.directory.created}: {formatFounderDateTime(locale, profile.createdAt)} UTC
                      </p>
                      <p className="form-note">
                        {text.directory.nextAction}: {profile.nextAction ? <span dir="auto">{profile.nextAction}</span> : text.directory.noNextAction}
                        {profile.followUpDate ? (
                          <>
                            {" · "}
                            <span className={overdue ? "merchant-overdue" : undefined}>
                              {overdue ? text.directory.overdue : text.directory.due}: <bdi className="merchant-calendar-date" dir="ltr">{profile.followUpDate}</bdi>
                            </span>
                          </>
                        ) : null}
                      </p>
                    </div>
                    <div className="merchant-directory-actions">
                      <Link className="button button-small button-secondary" href={profileHref(locale, profile.id, { tab: "overview", back })}>
                        {text.directory.openProfile}
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="audit-pagination">
            {current.cursor ? (
              <Link className="text-link" href={directoryHref(locale, { ...current, cursor: undefined })}>
                {text.directory.first}
              </Link>
            ) : null}
            {page?.nextCursor ? (
              <Link className="text-link" href={directoryHref(locale, { ...current, cursor: page.nextCursor })}>
                {text.directory.next}
              </Link>
            ) : null}
          </div>
        </section>
      </main>
    </div>
  );
}
