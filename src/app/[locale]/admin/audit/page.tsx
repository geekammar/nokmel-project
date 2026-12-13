import "../../../../ui/founder-operations.css";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import {
  founderAuditActions,
  founderAuditReasons,
  founderConsoleCopy,
} from "@/i18n/founder-console";
import { isLocale } from "@/i18n/locale";
import { listAdministrativeAudit } from "@/modules/founder-read-projections";
import { AppError } from "@/modules/identity";
import { getStoreForAdmin, listStoresForAdmin } from "@/modules/stores";
import { FounderAuditList, type FounderAuditItemView } from "@/ui/founder-audit";
import type { AuditScope } from "@/ui/founder-audit-query";
import { auditHref, normalizeAuditSearch } from "@/ui/founder-audit-query";
import { FounderFilterDisclosure } from "@/ui/founder-filter-disclosure";
import { FounderPageHeading } from "@/ui/founder-page-heading";
import { FounderShell } from "@/ui/founder-shell";
import { FounderStatePanel } from "@/ui/founder-state-panel";
import { FounderStatusBadge } from "@/ui/founder-status-badges";
import { storeStatusTone } from "@/ui/founder-store-badges";
import { pageCsrfToken, pageSessionToken, redirectFounderLogin, requireAdminPage } from "../../_lib/page-session";

export const dynamic = "force-dynamic";

type StoreChoice = { id: string; name: string; status: "draft" | "active" | "suspended" };

function auditItemsFrom(
  page: Awaited<ReturnType<typeof listAdministrativeAudit>>,
): FounderAuditItemView[] {
  return page.items.map((item) => ({
    id: item.id,
    occurredAt: item.occurredAt,
    action: item.action,
    reason: item.reason,
    invitationRole: item.invitationRole,
  }));
}

export default async function AdminAuditPage({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/audit">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireAdminPage(locale, `/${locale}/admin/audit`);
  const csrf = await pageCsrfToken(locale, true);
  const sessionToken = await pageSessionToken(locale, true);
  const query = await searchParams;
  const normalized = normalizeAuditSearch(query);
  const db = database();

  let store: StoreChoice | null = null;
  let stores: StoreChoice[] = [];
  let audit: Awaited<ReturnType<typeof listAdministrativeAudit>> | null = null;
  let auditUnavailable = false;
  let invalidCursor = normalized.invalidCursor;

  if (normalized.scope === "store") {
    if (normalized.storeId) {
      try {
        const found = await getStoreForAdmin(db, principal, normalized.storeId);
        store = { id: found.id, name: found.name, status: found.status };
      } catch (error) {
        if (error instanceof AppError && (error.code === "not_found" || error.code === "invalid_input")) notFound();
        throw error;
      }
    } else {
      try {
        stores = (await listStoresForAdmin(db, principal, { limit: 50 })).items;
      } catch (error) {
        if (error instanceof AppError && error.code === "forbidden") {
          await redirectFounderLogin(locale, `/${locale}/admin/audit?scope=store`);
        }
        auditUnavailable = true;
      }
    }
  }

  const canReadAudit = normalized.scope === "platform" || Boolean(normalized.storeId);
  if (canReadAudit && !auditUnavailable) {
    const read = (cursor?: string) => listAdministrativeAudit(db, sessionToken, {
      storeId: normalized.scope === "platform" ? null : normalized.storeId!,
      action: normalized.action,
      reason: normalized.reason,
      cursor,
      limit: 25,
    });
    try {
      audit = await read(normalized.cursor);
    } catch (error) {
      if (error instanceof AppError && error.code === "forbidden") {
        await redirectFounderLogin(locale, `/${locale}/admin/audit?scope=${normalized.scope}`);
      }
      if (error instanceof AppError && error.code === "invalid_input" && normalized.cursor) {
        try {
          audit = await read();
          invalidCursor = true;
        } catch (retryError) {
          if (retryError instanceof AppError && retryError.code === "forbidden") {
            await redirectFounderLogin(locale, `/${locale}/admin/audit?scope=${normalized.scope}`);
          }
          auditUnavailable = true;
        }
      } else {
        auditUnavailable = true;
      }
    }
  }

  const founder = founderConsoleCopy[locale];
  const items = audit ? auditItemsFrom(audit) : [];
  const currentQuery = {
    scope: normalized.scope,
    storeId: normalized.storeId,
    action: normalized.action,
    reason: normalized.reason,
  };
  const activeFilterCount = (normalized.action ? 1 : 0) + (normalized.reason ? 1 : 0);
  const resetHref = auditHref(locale, { scope: normalized.scope, storeId: normalized.storeId });
  const emptyLabel = normalized.scope === "platform"
    ? founder.audit.emptyPlatform
    : founder.audit.emptyStore;
  const scopeLabel = (scope: AuditScope) => scope === "platform"
    ? founder.audit.platformScope
    : founder.audit.storeScope;

  return (
    <FounderShell locale={locale} csrf={csrf}>
      <FounderPageHeading
        backLink={{ href: `/${locale}/admin`, label: founder.common.backToToday }}
        title={founder.audit.title}
        subtitle={founder.audit.description}
      />

      <nav className="audit-scope-tabs" aria-label={founder.audit.scope}>
          <Link
            href={auditHref(locale, { ...currentQuery, scope: "platform" })}
            aria-current={normalized.scope === "platform" ? "page" : undefined}
          >
            {founder.audit.platformScope}
          </Link>
          <Link
            href={auditHref(locale, { ...currentQuery, scope: "store" })}
            aria-current={normalized.scope === "store" ? "page" : undefined}
          >
            {founder.audit.storeScope}
          </Link>
        </nav>

        {normalized.scope === "store" && !normalized.storeId ? (
          <section className="panel" aria-labelledby="audit-store-picker-title">
            <h2 id="audit-store-picker-title">{founder.audit.storeScope}</h2>
            <p className="muted">{founder.audit.chooseStore}</p>
            {normalized.invalidFilters ? (
              <p className="form-notice" role="status">{founder.audit.invalidFilters}</p>
            ) : null}
            {auditUnavailable ? (
              <FounderStatePanel
                kind="unavailable"
                title={founder.common.unavailable}
                body={founder.audit.unavailableBody}
                action={
                  <Link className="button button-secondary" href={`/${locale}/admin/audit?scope=store`}>
                    {founder.common.retry}
                  </Link>
                }
              />
            ) : stores.length === 0 ? (
              <p className="muted">{founder.audit.emptyStore}</p>
            ) : (
              <form className="audit-store-picker" method="get" action={`/${locale}/admin/audit`}>
                <input type="hidden" name="scope" value="store" />
                {normalized.action ? <input type="hidden" name="action" value={normalized.action} /> : null}
                {normalized.reason ? <input type="hidden" name="reason" value={normalized.reason} /> : null}
                <div className="field">
                  <label htmlFor="audit-store">{founder.audit.stores}</label>
                  <select id="audit-store" name="storeId" required defaultValue="">
                    <option value="" disabled>{founder.audit.chooseStore}</option>
                    {stores.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} — {founder.common.storeStatus[item.status]}
                      </option>
                    ))}
                  </select>
                </div>
                <button className="button button-small" type="submit">{founder.audit.apply}</button>
              </form>
            )}
          </section>
        ) : (
          <section className="panel audit-panel" aria-labelledby="audit-activity-title">
            <div className="section-heading-inline">
              <div>
                <h2 id="audit-activity-title">{scopeLabel(normalized.scope)}</h2>
                <p className="muted">
                  {normalized.scope === "platform" ? founder.audit.platformHint : founder.audit.storeHint}
                </p>
                {store ? (
                  <div className="founder-audit-scope-meta">
                    <Link className="text-link" href={`/${locale}/admin/stores/${store.id}`} dir="auto">
                      {store.name}
                    </Link>
                    <FounderStatusBadge
                      tone={storeStatusTone(store.status)}
                      label={founder.common.storeStatus[store.status]}
                    />
                    <Link className="text-link" href={`/${locale}/admin/audit?scope=store`}>
                      {founder.audit.changeStore}
                    </Link>
                  </div>
                ) : null}
              </div>
            </div>

            <FounderFilterDisclosure
              summary={founder.shell.filters}
              activeCount={activeFilterCount}
              defaultOpen={normalized.invalidFilters}
              resetHref={activeFilterCount > 0 ? resetHref : undefined}
              resetLabel={activeFilterCount > 0 ? founder.audit.reset : undefined}
            >
              <form className="audit-filters" method="get" action={`/${locale}/admin/audit`}>
                <input type="hidden" name="scope" value={normalized.scope} />
                {normalized.scope === "store" && normalized.storeId ? (
                  <input type="hidden" name="storeId" value={normalized.storeId} />
                ) : null}
                <div className="field">
                  <label htmlFor="audit-action">{founder.audit.action}</label>
                  <select id="audit-action" name="action" defaultValue={normalized.action ?? ""}>
                    <option value="">{founder.audit.allActions}</option>
                    {founderAuditActions.map((action) => (
                      <option key={action} value={action}>{founder.audit.actions[action]}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="audit-reason">{founder.audit.reason}</label>
                  <select id="audit-reason" name="reason" defaultValue={normalized.reason ?? ""}>
                    <option value="">{founder.audit.allReasons}</option>
                    {founderAuditReasons.map((reason) => (
                      <option key={reason} value={reason}>{founder.audit.reasons[reason]}</option>
                    ))}
                  </select>
                </div>
                <div className="audit-filter-actions">
                  <button className="button button-small" type="submit">{founder.audit.apply}</button>
                  <Link className="text-link" href={resetHref}>
                    {founder.audit.reset}
                  </Link>
                </div>
                <p className="form-note">{founder.audit.filterNote}</p>
              </form>
            </FounderFilterDisclosure>

            {activeFilterCount > 0 ? (
              <div className="founder-filter-chips" aria-label={founder.audit.activeFiltersLabel}>
                {normalized.action ? (
                  <Link
                    className="founder-filter-chip"
                    href={auditHref(locale, {
                      scope: normalized.scope,
                      storeId: normalized.storeId,
                      reason: normalized.reason,
                    })}
                    aria-label={`${founder.audit.clearFilter}: ${founder.audit.actions[normalized.action]}`}
                  >
                    <span>{founder.audit.action}: {founder.audit.actions[normalized.action]}</span>
                    <span aria-hidden="true">×</span>
                  </Link>
                ) : null}
                {normalized.reason ? (
                  <Link
                    className="founder-filter-chip"
                    href={auditHref(locale, {
                      scope: normalized.scope,
                      storeId: normalized.storeId,
                      action: normalized.action,
                    })}
                    aria-label={`${founder.audit.clearFilter}: ${founder.audit.reasons[normalized.reason]}`}
                  >
                    <span>{founder.audit.reason}: {founder.audit.reasons[normalized.reason]}</span>
                    <span aria-hidden="true">×</span>
                  </Link>
                ) : null}
              </div>
            ) : null}

            {normalized.invalidFilters ? <p className="form-notice" role="status">{founder.audit.invalidFilters}</p> : null}
            {invalidCursor ? <p className="form-notice" role="status">{founder.audit.invalidCursor}</p> : null}

            {auditUnavailable ? (
              <FounderStatePanel
                kind="unavailable"
                title={founder.common.unavailable}
                body={founder.audit.unavailableBody}
                action={
                  <Link
                    className="button button-secondary"
                    href={resetHref}
                  >
                    {founder.common.retry}
                  </Link>
                }
              />
            ) : items.length === 0 ? (
              activeFilterCount > 0 ? (
                <FounderStatePanel
                  kind="empty"
                  title={founder.audit.emptyFilteredTitle}
                  body={founder.audit.emptyFilteredBody}
                  action={
                    <Link className="button button-secondary" href={resetHref}>
                      {founder.audit.reset}
                    </Link>
                  }
                />
              ) : (
                <FounderStatePanel
                  kind="empty"
                  title={emptyLabel}
                  body={normalized.scope === "platform" ? founder.audit.platformHint : founder.audit.storeHint}
                />
              )
            ) : (
              <FounderAuditList items={items} locale={locale} copy={founder} emptyLabel={emptyLabel} />
            )}

            <div className="audit-pagination">
              {normalized.cursor ? (
                <Link className="text-link" href={auditHref(locale, currentQuery)}>
                  {founder.audit.first}
                </Link>
              ) : null}
              {audit?.nextCursor ? (
                <Link className="text-link" href={auditHref(locale, { ...currentQuery, cursor: audit.nextCursor })}>
                  {founder.audit.next}
                </Link>
              ) : null}
            </div>
            <p className="form-note">{founder.common.utc}</p>
          </section>
        )}
    </FounderShell>
  );
}
