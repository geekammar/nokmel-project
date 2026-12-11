import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import {
  founderAuditActions,
  founderAuditReasons,
  founderConsoleCopy,
} from "@/i18n/founder-console";
import { isLocale } from "@/i18n/locale";
import { merchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { identityCopy } from "@/i18n/identity";
import { listAdministrativeAudit } from "@/modules/founder-read-projections";
import { AppError } from "@/modules/identity";
import { getStoreForAdmin, listStoresForAdmin } from "@/modules/stores";
import { FounderAuditList, type FounderAuditItemView } from "@/ui/founder-audit";
import type { AuditScope } from "@/ui/founder-audit-query";
import { auditHref, normalizeAuditSearch } from "@/ui/founder-audit-query";
import { PageHeader } from "@/ui/page-header";
import { pageCsrfToken, pageSessionToken, requireAdminPage } from "../../_lib/page-session";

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
  const csrf = await pageCsrfToken(locale);
  const sessionToken = await pageSessionToken(locale);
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
      } catch {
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
      if (error instanceof AppError && error.code === "invalid_input" && normalized.cursor) {
        try {
          audit = await read();
          invalidCursor = true;
        } catch {
          auditUnavailable = true;
        }
      } else {
        auditUnavailable = true;
      }
    }
  }

  const copy = identityCopy[locale];
  const founder = founderConsoleCopy[locale];
  const merchants = merchantDiscoveryCopy[locale];
  const items = audit ? auditItemsFrom(audit) : [];
  const currentQuery = {
    scope: normalized.scope,
    storeId: normalized.storeId,
    action: normalized.action,
    reason: normalized.reason,
  };
  const emptyLabel = normalized.action || normalized.reason
    ? founder.audit.empty
    : normalized.scope === "platform"
      ? founder.audit.emptyPlatform
      : founder.audit.emptyStore;
  const scopeLabel = (scope: AuditScope) => scope === "platform"
    ? founder.audit.platformScope
    : founder.audit.storeScope;

  return (
    <div className="shell auth-shell founder-shell">
      <PageHeader
        locale={locale}
        path="/admin/audit"
        copy={copy.common}
        errors={copy.errors}
        csrf={csrf}
        isAdmin
      />
      <main className="admin-main">
        <div className="section-heading">
          <Link className="text-link" href={`/${locale}/admin`}>
            {founder.common.backToStores}
          </Link>
          <Link className="text-link" href={`/${locale}/admin/merchants`}>
            {merchants.common.merchants}
          </Link>
          <p className="console-eyebrow">{founder.common.founderConsole}</p>
          <h1>{founder.audit.title}</h1>
          <p>{founder.audit.description}</p>
        </div>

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
              <>
                <p className="form-note">{founder.audit.unavailableBody}</p>
                <Link className="button button-secondary" href={`/${locale}/admin/audit?scope=store`}>
                  {founder.common.retry}
                </Link>
              </>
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
                  <p className="form-note">
                    <Link className="text-link" href={`/${locale}/admin/stores/${store.id}`}>
                      {store.name}
                    </Link>
                    {" · "}
                    {founder.common.storeStatus[store.status]}
                  </p>
                ) : null}
              </div>
            </div>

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
                <Link className="text-link" href={auditHref(locale, { scope: normalized.scope, storeId: normalized.storeId })}>
                  {founder.audit.reset}
                </Link>
              </div>
              <p className="form-note">{founder.audit.filterNote}</p>
            </form>

            {normalized.invalidFilters ? <p className="form-notice" role="status">{founder.audit.invalidFilters}</p> : null}
            {invalidCursor ? <p className="form-notice" role="status">{founder.audit.invalidCursor}</p> : null}

            {auditUnavailable ? (
              <div className="audit-unavailable">
                <p className="form-note">{founder.audit.unavailableBody}</p>
                <Link
                  className="button button-secondary"
                  href={auditHref(locale, { scope: normalized.scope, storeId: normalized.storeId })}
                >
                  {founder.common.retry}
                </Link>
              </div>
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
      </main>
    </div>
  );
}
