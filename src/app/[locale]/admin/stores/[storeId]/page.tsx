import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { getSupportLite, listAdministrativeAudit } from "@/modules/founder-read-projections";
import { getStoreControl } from "@/modules/founder-store-control";
import { AppError } from "@/modules/identity";
import { getStoreForAdmin, listInvitations, listStoreMemberships } from "@/modules/stores";
import { DisableUserButton } from "@/ui/disable-user-button";
import { FounderAuditList, type FounderAuditItemView } from "@/ui/founder-audit";
import { FounderStoreControl } from "@/ui/founder-store-control";
import { missingReadiness } from "@/ui/founder-console-view";
import { FounderSupportLite } from "@/ui/founder-support-lite";
import { InvitationForm } from "@/ui/invitation-form";
import { PageHeader } from "@/ui/page-header";
import { RevokeInvitationButton } from "@/ui/revoke-invitation-button";
import { pageCsrfToken, pageSessionToken, requireAdminPage } from "../../../_lib/page-session";

export const dynamic = "force-dynamic";

function isNotFound(error: unknown): boolean {
  return error instanceof AppError && error.code === "not_found";
}

export default async function AdminStorePage({
  params,
}: PageProps<"/[locale]/admin/stores/[storeId]">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireAdminPage(locale, `/${locale}/admin/stores/${storeId}`);
  const csrf = await pageCsrfToken(locale);
  const sessionToken = await pageSessionToken(locale);
  const db = database();

  let store;
  try {
    store = await getStoreForAdmin(db, principal, storeId);
  } catch (error) {
    if (error instanceof AppError && (error.code === "not_found" || error.code === "invalid_input")) notFound();
    throw error;
  }

  const [invitations, members] = await Promise.all([
    listInvitations(db, principal, store.id),
    listStoreMemberships(db, principal, store.id),
  ]);

  let control: Awaited<ReturnType<typeof getStoreControl>> | null = null;
  try {
    control = await getStoreControl(db, sessionToken, store.id);
  } catch (error) {
    if (isNotFound(error)) notFound();
  }

  let support: Awaited<ReturnType<typeof getSupportLite>> | null = null;
  let supportUnavailable = false;
  let recentAudit: Awaited<ReturnType<typeof listAdministrativeAudit>> | null = null;
  let auditUnavailable = false;
  try {
    support = await getSupportLite(db, sessionToken, store.id);
  } catch (error) {
    if (isNotFound(error)) notFound();
    supportUnavailable = true;
  }
  try {
    recentAudit = await listAdministrativeAudit(db, sessionToken, { storeId: store.id, limit: 5 });
  } catch (error) {
    if (isNotFound(error)) notFound();
    auditUnavailable = true;
  }

  const copy = identityCopy[locale];
  const founder = founderConsoleCopy[locale];
  const dateTime = new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  });
  const auditItems: FounderAuditItemView[] = recentAudit?.items.map((item) => ({
    id: item.id,
    occurredAt: item.occurredAt,
    action: item.action,
    reason: item.reason,
    invitationRole: item.invitationRole,
  })) ?? [];
  const missing = support ? missingReadiness(support.readiness) : null;
  const lifecycle = control?.lifecycleStatus ?? store.status;
  const readinessRows: {
    key: "identity" | "catalog" | "buyerLink";
    detail: "identityDetail" | "catalogDetail" | "buyerLinkDetail";
    value: boolean;
  }[] = support ? [
    { key: "identity", detail: "identityDetail", value: support.readiness.storefrontIdentityConfigured },
    { key: "catalog", detail: "catalogDetail", value: support.readiness.hasPublishedCatalogItem },
    { key: "buyerLink", detail: "buyerLinkDetail", value: support.readiness.hasVerifiedBuyerLink },
  ] : [];

  return (
    <div className="shell auth-shell founder-shell">
      <PageHeader
        locale={locale}
        path={`/admin/stores/${store.id}`}
        copy={copy.common}
        errors={copy.errors}
        csrf={csrf}
        isAdmin
      />
      <main className="admin-main">
        <div className="section-heading">
          <Link className="text-link" href={`/${locale}/admin`}>
            {copy.admin.stores}
          </Link>
          <p className="console-eyebrow">{founder.store.eyebrow}</p>
          <h1 dir="auto">{store.name}</h1>
          <div className="store-detail-meta">
            <span className={`badge badge-${lifecycle}`}>{founder.common.storeStatus[lifecycle]}</span>
            <span className="muted">
              {founder.store.created} {dateTime.format(store.createdAt)} UTC
            </span>
            <Link
              className="text-link"
              href={`/${locale}/admin/audit?scope=store&storeId=${encodeURIComponent(store.id)}`}
            >
              {founder.store.activity}
            </Link>
          </div>
        </div>

        <div className="admin-grid">
          <div className="admin-stack">
            {control ? (
              <FounderStoreControl
                key={store.id}
                locale={locale}
                csrf={csrf}
                copy={founder}
                errors={copy.errors}
                store={control}
                readiness={support?.readiness ?? null}
              />
            ) : (
              <section className="panel" aria-labelledby="control-unavailable-title">
                <h2 id="control-unavailable-title">{founder.control.title}</h2>
                <p className="form-note">{founder.control.unavailable}</p>
                <Link className="button button-secondary" href={`/${locale}/admin/stores/${store.id}`}>
                  {founder.common.retry}
                </Link>
              </section>
            )}

            <section className="panel" aria-labelledby="readiness-title">
              <div>
                <h2 id="readiness-title">{founder.readiness.title}</h2>
                <p className="muted">{founder.readiness.description}</p>
              </div>
              {support ? (
                <>
                  <ul className="readiness-checklist">
                    {readinessRows.map(({ key, detail, value }) => (
                      <li key={key} className={value ? "is-ready" : "is-missing"}>
                        <span aria-hidden="true">{value ? "✓" : "!"}</span>
                        <span>
                          <span className="readiness-label">{founder.readiness[key]}</span>
                          <span className="muted readiness-detail">{founder.readiness[detail]}</span>
                        </span>
                        <span className={`badge ${value ? "badge-tone-success" : "badge-tone-warning"}`}>
                          {value ? founder.readiness.ready : founder.readiness.missing}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {missing?.length === 0 ? (
                    <p className="form-success" role="status">{founder.readiness.complete}</p>
                  ) : (
                    <p className="form-notice">{founder.readiness.incomplete}</p>
                  )}
                  {lifecycle === "active" ? <p className="form-note">{founder.readiness.activeNote}</p> : null}
                </>
              ) : (
                <p className="form-note">{founder.readiness.unavailable}</p>
              )}
            </section>

            <FounderSupportLite
              locale={locale}
              copy={founder}
              storeId={store.id}
              support={support}
              unavailable={supportUnavailable}
            />

            <section className="panel" aria-labelledby="recent-audit-title">
              <div className="section-heading-inline">
                <div>
                  <h2 id="recent-audit-title">{founder.audit.recent}</h2>
                  <p className="muted">{founder.audit.storeHint}</p>
                </div>
                <Link
                  className="text-link"
                  href={`/${locale}/admin/audit?scope=store&storeId=${encodeURIComponent(store.id)}`}
                >
                  {founder.audit.viewAll}
                </Link>
              </div>
              {auditUnavailable ? (
                <>
                  <p className="form-note">{founder.audit.unavailableBody}</p>
                  <Link
                    className="button button-secondary"
                    href={`/${locale}/admin/audit?scope=store&storeId=${encodeURIComponent(store.id)}`}
                  >
                    {founder.common.retry}
                  </Link>
                </>
              ) : (
                <FounderAuditList
                  items={auditItems}
                  locale={locale}
                  copy={founder}
                  emptyLabel={founder.audit.storeAuditEmpty}
                  compact
                />
              )}
              <p className="form-note">{founder.common.utc}</p>
            </section>

            <section className="panel" aria-labelledby="invitations-title">
              <h2 id="invitations-title">{copy.admin.invitations}</h2>
              {invitations.length === 0 ? (
                <p className="muted">{copy.admin.noInvitations}</p>
              ) : (
                <ul className="entity-list">
                  {invitations.map((invitation) => (
                    <li key={invitation.id}>
                      <div>
                        <span className="entity-title" dir="ltr">{invitation.email}</span>
                        <span className="muted">
                          {copy.labels.role[invitation.role]} · {copy.labels.invitationStatus[invitation.status]} ·{" "}
                          {dateTime.format(invitation.expiresAt)}
                        </span>
                      </div>
                      {invitation.status === "pending" ? (
                        <RevokeInvitationButton
                          invitationId={invitation.id}
                          locale={locale}
                          csrf={csrf}
                          copy={copy.admin}
                          errors={copy.errors}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="panel" aria-labelledby="members-title">
              <h2 id="members-title">{copy.admin.members}</h2>
              {members.length === 0 ? (
                <p className="muted">{copy.admin.noMembers}</p>
              ) : (
                <ul className="entity-list">
                  {members.map((member) => (
                    <li key={member.membershipId}>
                      <div>
                        <span className="entity-title" dir="ltr">{member.email}</span>
                        <span className="muted">
                          {copy.labels.role[member.role]} · {copy.labels.membershipStatus[member.status]}
                        </span>
                      </div>
                      {member.userStatus === "active" && member.userId !== principal.userId ? (
                        <DisableUserButton
                          userId={member.userId}
                          locale={locale}
                          csrf={csrf}
                          copy={copy.admin}
                          errors={copy.errors}
                        />
                      ) : member.userStatus === "disabled" ? (
                        <span className="badge">{copy.admin.disabled}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <InvitationForm
            storeId={store.id}
            pendingInvitations={invitations.filter(({ status }) => status === "pending")}
            locale={locale}
            csrf={csrf}
            copy={copy.admin}
            common={copy.common}
            labels={copy.labels}
            errors={copy.errors}
          />
        </div>
      </main>
    </div>
  );
}
