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
import { RevokeInvitationButton } from "@/ui/revoke-invitation-button";
import { pageCsrfToken, requireAdminPage } from "../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function AdminStorePage({
  params,
}: PageProps<"/[locale]/admin/stores/[storeId]">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireAdminPage(locale, `/${locale}/admin/stores/${storeId}`);
  const csrf = await pageCsrfToken(locale);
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

  const copy = identityCopy[locale];
  const dateTime = new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
    dateStyle: "medium",
    timeStyle: "short",
  });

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
            {copy.admin.status}: <span className={`badge badge-${store.status}`}>{copy.labels.storeStatus[store.status]}</span>
          </p>
        </div>
        <div className="admin-grid">
          <div className="admin-stack">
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
