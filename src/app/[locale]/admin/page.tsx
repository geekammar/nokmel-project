import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { founderConsoleCopy } from "@/i18n/founder-console";
import { merchantDiscoveryCopy } from "@/i18n/merchant-discovery";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { AppError } from "@/modules/identity";
import { listStoresForAdmin } from "@/modules/stores";
import { PageHeader } from "@/ui/page-header";
import { CreateStoreForm } from "@/ui/create-store-form";
import { effectiveAcceptance } from "@/ui/founder-console-view";
import { formatFounderDateTime } from "@/ui/founder-format";
import { pageCsrfToken, requireAdminPage } from "../_lib/page-session";

export const dynamic = "force-dynamic";

function acceptanceClass(acceptance: ReturnType<typeof effectiveAcceptance>): string {
  if (acceptance === "accepting") return "badge-tone-success";
  if (acceptance === "paused") return "badge-tone-warning";
  if (acceptance === "suspended") return "badge-tone-error";
  return "badge-tone-neutral";
}

export default async function AdminPage({ params, searchParams }: PageProps<"/[locale]/admin">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireAdminPage(locale);
  const csrf = await pageCsrfToken(locale);
  const query = await searchParams;
  const cursor = typeof query.cursor === "string" ? query.cursor : undefined;

  let page;
  try {
    page = await listStoresForAdmin(database(), principal, { limit: 20, cursor });
  } catch (error) {
    if (error instanceof AppError && error.code === "invalid_input") {
      page = await listStoresForAdmin(database(), principal, { limit: 20 });
    } else {
      throw error;
    }
  }

  const copy = identityCopy[locale];
  const founder = founderConsoleCopy[locale];
  const merchants = merchantDiscoveryCopy[locale];
  return (
    <div className="shell auth-shell founder-shell">
      <PageHeader
        locale={locale}
        path="/admin"
        copy={copy.common}
        errors={copy.errors}
        csrf={csrf}
        isAdmin
      />
      <main className="admin-main">
        <div className="section-heading">
          <p className="console-eyebrow">{founder.common.founderConsole}</p>
          <h1>{founder.list.title}</h1>
          <p>{founder.list.description}</p>
          <div className="console-heading-actions">
            <Link className="text-link" href={`/${locale}/admin/merchants`}>
              {merchants.common.merchants}
            </Link>
            <Link className="text-link" href={`/${locale}/admin/audit?scope=platform`}>
              {founder.list.auditLink}
            </Link>
            <span className="form-note">{founder.list.auditHint}</span>
          </div>
        </div>
        <div className="admin-grid">
          <section className="panel" aria-labelledby="stores-title">
            <h2 id="stores-title">{founder.list.stores}</h2>
            {page.items.length === 0 ? (
              <div className="empty-panel">
                <h3>{founder.list.emptyTitle}</h3>
                <p className="muted">{founder.list.emptyBody}</p>
              </div>
            ) : (
              <ul className="entity-list store-admin-list">
                {page.items.map((store) => {
                  const acceptance = effectiveAcceptance(store.status, store.orderIntakeEnabled);
                  const acceptanceLabel = acceptance === "accepting"
                    ? founder.list.accepting
                    : acceptance === "paused"
                      ? founder.list.paused
                      : acceptance === "suspended"
                        ? founder.list.suspended
                        : founder.list.notActive;
                  return (
                    <li key={store.id}>
                      <div className="store-admin-main">
                        <Link className="entity-title" href={`/${locale}/admin/stores/${store.id}`} dir="auto">
                          {store.name}
                        </Link>
                        <div className="store-admin-badges">
                          <span className={`badge badge-${store.status}`}>
                            {founder.common.storeStatus[store.status]}
                          </span>
                          <span className={`badge ${store.orderIntakeEnabled ? "badge-tone-info" : "badge-tone-neutral"}`}>
                            {store.orderIntakeEnabled ? founder.list.intakeOn : founder.list.intakeOff}
                          </span>
                          <span className={`badge ${acceptanceClass(acceptance)}`}>{acceptanceLabel}</span>
                        </div>
                        <span className="muted">
                          {founder.list.created} {formatFounderDateTime(locale, store.createdAt)} UTC
                        </span>
                      </div>
                      <div className="store-admin-actions">
                        <Link className="button button-small button-secondary" href={`/${locale}/admin/stores/${store.id}`}>
                          {founder.list.open}
                        </Link>
                        <Link
                          className="text-link"
                          href={`/${locale}/admin/audit?scope=store&storeId=${encodeURIComponent(store.id)}`}
                        >
                          {founder.common.activity}
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {page.nextCursor ? (
              <Link
                className="text-link"
                href={`/${locale}/admin?cursor=${encodeURIComponent(page.nextCursor)}`}
              >
                {founder.list.next}
              </Link>
            ) : null}
          </section>
          <CreateStoreForm locale={locale} csrf={csrf} copy={copy.admin} errors={copy.errors} />
        </div>
      </main>
    </div>
  );
}
