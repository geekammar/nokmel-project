import "../../../../../ui/founder-operations.css";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { getSupportLite, listAdministrativeAudit } from "@/modules/founder-read-projections";
import { getStoreControl } from "@/modules/founder-store-control";
import { AppError } from "@/modules/identity";
import { canIssueDiscoveryLink, getStoreForAdmin, listInvitations, listStoreMemberships } from "@/modules/stores";
import { DisableUserButton } from "@/ui/disable-user-button";
import { FounderAuditList, type FounderAuditItemView } from "@/ui/founder-audit";
import { FounderDateTime } from "@/ui/founder-date-time";
import { FounderPageHeading } from "@/ui/founder-page-heading";
import { FounderShell } from "@/ui/founder-shell";
import { FounderStatePanel } from "@/ui/founder-state-panel";
import { FounderStatusBadge } from "@/ui/founder-status-badges";
import { acceptanceTone, listAcceptanceLabel, storeStatusTone } from "@/ui/founder-store-badges";
import { isDiscoveryService } from "@/shared/staging-discovery";
import { DiscoveryStoreStop } from "@/ui/discovery-store-stop";
import { FounderStoreControl } from "@/ui/founder-store-control";
import { currentCodStage } from "@/modules/staging-cod";
import { activeOperatorForPage, isManagerReadbackStage } from "@/modules/channels";
import { stagingManagedEnrollment } from "@/shared/staging-managed";
import { FounderStageManagerOperator } from "@/ui/founder-stage-manager-operator";
import { FounderManagedBotEnrollment } from "@/ui/founder-managed-bot-enrollment";
import { getManagedBotEnrollment } from "@/modules/managed-bot-enrollment";
import { effectiveAcceptance, missingReadiness } from "@/ui/founder-console-view";
import { FounderSupportLite } from "@/ui/founder-support-lite";
import { InvitationForm } from "@/ui/invitation-form";
import { RevokeInvitationButton } from "@/ui/revoke-invitation-button";
import { pageCsrfToken, pageSessionToken, redirectFounderLogin, requireAdminPage } from "../../../_lib/page-session";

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
  const csrf = await pageCsrfToken(locale, true);
  const sessionToken = await pageSessionToken(locale, true);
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
    if (error instanceof AppError && error.code === "forbidden") {
      await redirectFounderLogin(locale, `/${locale}/admin/stores/${storeId}`);
    }
    if (isNotFound(error)) notFound();
  }

  let managedBotEnrollment: Awaited<ReturnType<typeof getManagedBotEnrollment>> | null = null;
  try {
    managedBotEnrollment = await getManagedBotEnrollment(db, sessionToken, store.id);
  } catch (error) {
    if (error instanceof AppError && error.code === "forbidden") {
      await redirectFounderLogin(locale, `/${locale}/admin/stores/${storeId}`);
    }
  }

  let support: Awaited<ReturnType<typeof getSupportLite>> | null = null;
  let supportUnavailable = false;
  let recentAudit: Awaited<ReturnType<typeof listAdministrativeAudit>> | null = null;
  let auditUnavailable = false;
  try {
    support = await getSupportLite(db, sessionToken, store.id);
  } catch (error) {
    if (error instanceof AppError && error.code === "forbidden") {
      await redirectFounderLogin(locale, `/${locale}/admin/stores/${storeId}`);
    }
    if (isNotFound(error)) notFound();
    supportUnavailable = true;
  }
  try {
    recentAudit = await listAdministrativeAudit(db, sessionToken, { storeId: store.id, limit: 5 });
  } catch (error) {
    if (error instanceof AppError && error.code === "forbidden") {
      await redirectFounderLogin(locale, `/${locale}/admin/stores/${storeId}`);
    }
    if (isNotFound(error)) notFound();
    auditUnavailable = true;
  }

  const managerMode = activeOperatorForPage(store.id, principal.userId) ?? (isManagerReadbackStage(store.id) ? "status" : null);
  const copy = identityCopy[locale];
  const founder = founderConsoleCopy[locale];
  const auditItems: FounderAuditItemView[] = recentAudit?.items.map((item) => ({
    id: item.id,
    occurredAt: item.occurredAt,
    action: item.action,
    reason: item.reason,
    invitationRole: item.invitationRole,
  })) ?? [];
  const missing = support ? missingReadiness(support.readiness) : null;
  const lifecycle = control?.lifecycleStatus ?? store.status;
  const acceptance = control
    ? effectiveAcceptance(control.lifecycleStatus, control.orderIntakeEnabled)
    : support
      ? effectiveAcceptance(support.lifecycleStatus, support.orderIntakeEnabled)
      : null;
  const readinessRows: {
    key: "identity" | "catalog" | "buyerLink";
    detail: "identityDetail" | "catalogDetail" | "buyerLinkDetail";
    value: boolean;
  }[] = support ? [
    { key: "identity", detail: "identityDetail", value: support.readiness.storefrontIdentityConfigured },
    { key: "catalog", detail: "catalogDetail", value: support.readiness.hasPublishedCatalogItem },
    { key: "buyerLink", detail: "buyerLinkDetail", value: support.readiness.hasVerifiedBuyerLink },
  ] : [];

  const readinessContent = support ? (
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
  );

  return (
    <FounderShell locale={locale} csrf={csrf}>
      <FounderPageHeading
        backLink={{ href: `/${locale}/admin/stores`, label: founder.store.backToStores }}
        title={store.name}
        badges={
          <>
            <FounderStatusBadge tone={storeStatusTone(lifecycle)} label={founder.common.storeStatus[lifecycle]} />
            {acceptance ? (
              <FounderStatusBadge tone={acceptanceTone(acceptance)} label={listAcceptanceLabel(founder, acceptance)} />
            ) : null}
          </>
        }
        meta={
          <>
            {founder.store.created} <FounderDateTime locale={locale} value={store.createdAt} />
          </>
        }
        actions={
          <Link
            className="text-link"
            href={`/${locale}/admin/audit?scope=store&storeId=${encodeURIComponent(store.id)}`}
          >
            {founder.store.activity}
          </Link>
        }
      />

      <div className="admin-grid">
        <div className="admin-stack">
          {control && isDiscoveryService() && <DiscoveryStoreStop key={`${store.id}:${control.orderIntakeRevision}`} store={control} locale={locale} csrf={csrf} errors={copy.errors}/>}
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
              <FounderStatePanel
                kind="unavailable"
                title={founder.common.unavailable}
                body={founder.control.unavailable}
                action={
                  <Link className="button button-secondary" href={`/${locale}/admin/stores/${store.id}`}>
                    {founder.common.retry}
                  </Link>
                }
              />
            </section>
          )}

          {managerMode && <FounderStageManagerOperator storeId={store.id} mode={managerMode} discoverySetup={stagingManagedEnrollment()?.mode === "discovery"} locale={locale} csrf={csrf} errors={copy.errors}/>}
          {store.id === "58b86706-ffac-446d-9d2f-c79896bf08df" && currentCodStage() && <Link href={`/${locale}/admin/stores/${store.id}/cod-operator`}>{locale === "ar" ? "اعتماد تصريح COD التجريبي" : "Pilot COD permit approval"}</Link>}
          <FounderManagedBotEnrollment
            storeId={store.id}
            locale={locale}
            csrf={csrf}
            enrollment={managedBotEnrollment}
            errors={copy.errors}
          />

          <section className="panel" aria-labelledby="readiness-title">
            <div className="section-heading-inline">
              <div>
                <h2 id="readiness-title">{founder.readiness.title}</h2>
                <p className="muted">{founder.readiness.description}</p>
              </div>
              {missing ? (
                <FounderStatusBadge
                  tone={missing.length === 0 ? "success" : "warning"}
                  label={
                    missing.length === 0
                      ? founder.readiness.summaryReady
                      : founder.readiness.summaryMissing.replace("{count}", String(missing.length))
                  }
                />
              ) : null}
            </div>
            {lifecycle === "draft" || !support ? (
              readinessContent
            ) : (
              <details className="founder-readiness-details">
                <summary className="founder-readiness-summary">
                  <span>{founder.readiness.detailsToggle}</span>
                </summary>
                <div className="founder-readiness-body">{readinessContent}</div>
              </details>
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
              <FounderStatePanel
                kind="unavailable"
                title={founder.common.unavailable}
                body={founder.audit.unavailableBody}
                action={
                  <Link
                    className="button button-secondary"
                    href={`/${locale}/admin/audit?scope=store&storeId=${encodeURIComponent(store.id)}`}
                  >
                    {founder.common.retry}
                  </Link>
                }
              />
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
        </div>

        <div id="team" className="admin-stack">
          <section className="panel" aria-labelledby="invitations-title">
            <h2 id="invitations-title" tabIndex={-1}>{copy.admin.invitations}</h2>
            {invitations.length === 0 ? (
              <p className="muted">{copy.admin.noInvitations}</p>
            ) : (
              <ul className="entity-list">
                {invitations.map((invitation) => (
                  <li key={invitation.id}>
                    <div>
                      <span className="entity-title" dir="ltr">{invitation.email || (locale === "ar" ? "رابط دون بريد محدد" : "Link without a fixed email")}</span>
                      <span className="muted">
                        {copy.labels.role[invitation.role]} · {copy.labels.invitationStatus[invitation.status]} ·{" "}
                        <FounderDateTime locale={locale} value={invitation.expiresAt} />
                      </span>
                    </div>
                    {invitation.status === "pending" ? (
                      <RevokeInvitationButton
                        invitationId={invitation.id}
                        targetEmail={invitation.email || (locale === "ar" ? "رابط دون بريد محدد" : "Link without a fixed email")}
                        targetRoleLabel={copy.labels.role[invitation.role]}
                        locale={locale}
                        csrf={csrf}
                        copy={copy.admin}
                        teamCopy={founder.team}
                        errors={copy.errors}
                      />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel" aria-labelledby="members-title">
            <h2 id="members-title" tabIndex={-1}>{copy.admin.members}</h2>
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
                        targetEmail={member.email}
                        targetRoleLabel={copy.labels.role[member.role]}
                        locale={locale}
                        csrf={csrf}
                        copy={copy.admin}
                        teamCopy={founder.team}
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

          <InvitationForm
            storeId={store.id}
            canReplaceWithLink={members.length === 0 && await canIssueDiscoveryLink(db, store.id)}
            pendingInvitations={invitations.filter(({ status }) => status === "pending")}
            locale={locale}
            csrf={csrf}
            copy={copy.admin}
            common={copy.common}
            labels={copy.labels}
            errors={copy.errors}
          />
        </div>
      </div>
    </FounderShell>
  );
}
