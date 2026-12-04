import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { AppError } from "@/modules/identity";
import { getStoreForAdmin, listInvitations, listStoreMemberships } from "@/modules/stores";
import { DisableUserButton } from "@/ui/disable-user-button";
import { InvitationForm } from "@/ui/invitation-form";
import { PageHeader } from "@/ui/page-header";
import { ReplaceInvitationButton } from "@/ui/replace-invitation-button";
import { RevokeInvitationButton } from "@/ui/revoke-invitation-button";
import { pageCsrfToken, requireAdminPage } from "../../../_lib/page-session";
import { getAdminBotSummary } from "../../_lib/store-bots";

export const dynamic = "force-dynamic";

export default async function AdminStorePage({
  params,
  searchParams,
}: PageProps<"/[locale]/admin/stores/[storeId]">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireAdminPage(locale);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let store;
  try {
    store = await getStoreForAdmin(db, principal, storeId);
  } catch (error) {
    if (error instanceof AppError && (error.code === "not_found" || error.code === "invalid_input")) notFound();
    throw error;
  }
  const [invitations, members, bots] = await Promise.all([
    listInvitations(db, principal, store.id),
    listStoreMemberships(db, principal, store.id),
    getAdminBotSummary(db, principal, store.id),
  ]);
  const query = await searchParams;
  const created = query.created === "1";
  const reuseInvitationId =
    typeof query.reuseInvitation === "string" ? query.reuseInvitation : null;
  const reused = reuseInvitationId
    ? invitations.find((invitation) =>
        invitation.id === reuseInvitationId && invitation.status === "revoked",
      )
    : undefined;
  const replaced = query.replaced === "1" && Boolean(reused);

  const copy = identityCopy[locale];
  const dateTime = new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
    timeStyle: "short",
  });

  const activeOwnerCount = members.filter(
    (member) => member.status === "active" && member.role === "owner",
  ).length;
  const pendingInvitationCount = invitations.filter(
    (invitation) => invitation.status === "pending",
  ).length;

  let nextStep = copy.admin.nextReady;
  if (store.status === "suspended") {
    nextStep = copy.admin.nextSuspended;
  } else if (activeOwnerCount === 0 && pendingInvitationCount > 0) {
    nextStep = copy.admin.nextAwaitingAcceptance;
  } else if (activeOwnerCount === 0) {
    nextStep = copy.admin.nextInviteOwner;
  } else if (store.status === "draft") {
    nextStep = copy.admin.nextFinishSetup;
  } else if (bots.storefront.status !== "active") {
    nextStep = copy.admin.nextConnectStoreBot;
  }

  const storefrontBotLabel = copy.labels.storefrontBotStatus[bots.storefront.status];
  const notificationBotLabel = copy.labels.notificationBotStatus[bots.notifications.status];

  return (
    <div className="shell auth-shell">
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
          <h1 dir="auto">{store.name}</h1>
          <p>
            {copy.admin.status}:{" "}
            <span className={`badge badge-${store.status}`}>
              {copy.labels.storeStatus[store.status]}
            </span>
          </p>
        </div>
        {created ? (
          <p className="form-success" role="status">
            {copy.admin.createdNotice}
          </p>
        ) : null}
        <div className="admin-grid">
          <div className="admin-stack">
            <section className="panel" aria-labelledby="operations-title">
              <div className="section-heading-inline">
                <h2 id="operations-title">{copy.admin.operations}</h2>
                <a
                  className="button button-small button-secondary"
                  href={`/${locale}/admin/stores/${store.id}`}
                >
                  {copy.admin.refresh}
                </a>
              </div>
              <dl className="admin-facts">
                <div>
                  <dt>{copy.admin.owner}</dt>
                  <dd>
                    {activeOwnerCount > 0 ? copy.admin.ownerLinked : copy.admin.ownerMissing}
                  </dd>
                </div>
                <div>
                  <dt>{copy.admin.invitations}</dt>
                  <dd>
                    {pendingInvitationCount > 0
                      ? `${pendingInvitationCount} ${copy.admin.pendingInvitations}`
                      : copy.admin.noPendingInvitations}
                  </dd>
                </div>
                <div>
                  <dt>{copy.admin.storefrontBot}</dt>
                  <dd>
                    {storefrontBotLabel}
                    {bots.storefront.username && bots.storefront.status === "active"
                      ? ` · @${bots.storefront.username}`
                      : ""}
                  </dd>
                </div>
                <div>
                  <dt>{copy.admin.notificationBot}</dt>
                  <dd>
                    {notificationBotLabel}
                    {bots.notifications.username && bots.notifications.status === "active"
                      ? ` · @${bots.notifications.username}`
                      : ""}
                  </dd>
                </div>
                <div>
                  <dt>{copy.admin.subscription}</dt>
                  <dd>{copy.admin.subscriptionUnavailable}</dd>
                </div>
                <div>
                  <dt>{copy.admin.createdAt}</dt>
                  <dd>{dateTime.format(store.createdAt)}</dd>
                </div>
              </dl>
              <p className="form-note">{copy.admin.subscriptionNote}</p>
              <div className="admin-next-step">
                <h3>{copy.admin.nextStep}</h3>
                <p>{nextStep}</p>
                {activeOwnerCount === 0 && pendingInvitationCount === 0 ? (
                  <a className="button button-small" href="#invite-form">
                    {copy.admin.sendInvite}
                  </a>
                ) : null}
              </div>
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
                          {copy.labels.role[invitation.role]} ·{" "}
                          {copy.labels.invitationStatus[invitation.status]} ·{" "}
                          {dateTime.format(invitation.expiresAt)}
                        </span>
                      </div>
                      <span className="inline-action">
                        {invitation.status === "pending" || invitation.status === "expired" ? (
                          <ReplaceInvitationButton
                            invitationId={invitation.id}
                            email={invitation.email}
                            storeId={store.id}
                            locale={locale}
                            csrf={csrf}
                            copy={copy.admin}
                            errors={copy.errors}
                          />
                        ) : null}
                        {invitation.status === "pending" ? (
                          <RevokeInvitationButton
                            invitationId={invitation.id}
                            email={invitation.email}
                            csrf={csrf}
                            copy={copy.admin}
                            errors={copy.errors}
                          />
                        ) : null}
                      </span>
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
          <div id="invite-form">
            <InvitationForm
              key={`${reused?.id ?? "new"}-${replaced ? "replace" : "form"}`}
              storeId={store.id}
              locale={locale}
              csrf={csrf}
              copy={copy.admin}
              common={copy.common}
              labels={copy.labels}
              errors={copy.errors}
              initialEmail={reused?.email}
              initialRole={reused?.role}
              notice={replaced ? copy.admin.replaceReady : undefined}
            />
          </div>
        </div>
      </main>
    </div>
  );
}
