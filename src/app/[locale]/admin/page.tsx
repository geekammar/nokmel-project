import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { identityCopy } from "@/i18n/identity";
import { AppError } from "@/modules/identity";
import { listStoresForAdmin } from "@/modules/stores";
import { PageHeader } from "@/ui/page-header";
import { CreateStoreForm } from "@/ui/create-store-form";
import { pageCsrfToken, requireAdminPage } from "../_lib/page-session";
import { getAdminBotSummaries } from "./_lib/store-bots";

export const dynamic = "force-dynamic";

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
  const bots = await getAdminBotSummaries(
    database(),
    principal,
    page.items.map((store) => store.id),
  );

  const copy = identityCopy[locale];
  return (
    <div className="shell auth-shell">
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
          <h1>{copy.admin.title}</h1>
          <p>{copy.admin.description}</p>
        </div>
        <div className="admin-grid">
          <section className="panel" aria-labelledby="stores-title">
            <h2 id="stores-title">{copy.admin.stores}</h2>
            {page.items.length === 0 ? (
              <p className="muted">{copy.admin.emptyStores}</p>
            ) : (
              <ul className="entity-list">
                {page.items.map((store) => {
                  const bot = bots.get(store.id);
                  const botLabel = copy.labels.storefrontBotStatus[bot?.storefront.status ?? "none"];
                  return (
                    <li key={store.id}>
                      <div className="admin-store-summary">
                        <div>
                          <Link
                            className="entity-title"
                            href={`/${locale}/admin/stores/${store.id}`}
                            dir="auto"
                          >
                            {store.name}
                          </Link>
                          <span className={`badge badge-${store.status}`}>
                            {copy.labels.storeStatus[store.status]}
                          </span>
                        </div>
                        <span className="admin-store-facts">
                          <span>
                            {copy.admin.owner}:{" "}
                            {store.activeOwnerCount > 0
                              ? copy.admin.ownerLinked
                              : copy.admin.ownerMissing}
                          </span>
                          <span>
                            {store.pendingInvitationCount > 0
                              ? `${copy.admin.invitations}: ${store.pendingInvitationCount} ${copy.admin.pendingInvitations}`
                              : copy.admin.noPendingInvitations}
                          </span>
                          <span>
                            {copy.admin.storefrontBot}: {botLabel}
                            {bot?.storefront.username && bot.storefront.status === "active"
                              ? ` · @${bot.storefront.username}`
                              : ""}
                          </span>
                        </span>
                      </div>
                      <Link
                        className="button button-small button-secondary"
                        href={`/${locale}/admin/stores/${store.id}`}
                      >
                        {copy.admin.view}
                      </Link>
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
                {copy.admin.next}
              </Link>
            ) : null}
          </section>
          <CreateStoreForm
            locale={locale}
            csrf={csrf}
            copy={copy.admin}
            errors={copy.errors}
          />
        </div>
      </main>
    </div>
  );
}
