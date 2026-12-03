import { notFound } from "next/navigation";
import { database } from "@/db/client";
import Link from "next/link";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { listStoresForMerchant } from "@/modules/stores";
import { PageHeader } from "@/ui/page-header";
import { pageCsrfToken, requireUserPage } from "../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function MerchantAppPage({ params }: PageProps<"/[locale]/app">) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale);
  const csrf = await pageCsrfToken(locale);
  const stores = await listStoresForMerchant(database(), principal);
  const copy = identityCopy[locale];
  const catalog = catalogCopy[locale];

  return (
    <div className="shell auth-shell">
      <PageHeader
        locale={locale}
        path="/app"
        copy={copy.common}
        errors={copy.errors}
        csrf={csrf}
        isAdmin={principal.isPlatformAdmin}
      />
      <main className="app-main">
        <div className="section-heading">
          <h1>{copy.app.title}</h1>
          <p>{copy.app.description}</p>
        </div>
        {stores.length === 0 ? (
          <section className="panel empty-panel">
            <h2>{copy.app.emptyTitle}</h2>
            <p className="muted">{copy.app.emptyBody}</p>
          </section>
        ) : (
          <ul className="store-grid">
            {stores.map((store) => (
              <li className="panel store-card" key={store.id}>
                <div className="store-card-heading">
                  <h2 dir="auto">{(locale === "ar" ? store.nameAr : store.nameEn) || store.name}</h2>
                  <span className={`badge badge-${store.status}`}>
                    {copy.labels.storeStatus[store.status]}
                  </span>
                </div>
                <p className="muted">
                  {copy.app.role}: {copy.labels.role[store.role]}
                </p>
                {store.status === "suspended" ? (
                  <p className="badge badge-readonly">{copy.app.readOnly}</p>
                ) : null}
                <Link className="button button-secondary" href={`/${locale}/app/stores/${store.id}`}>
                  {catalog.common.open}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
