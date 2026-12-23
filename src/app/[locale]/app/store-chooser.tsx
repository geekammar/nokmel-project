import { redirect } from "next/navigation";
import { database } from "@/db/client";
import Link from "next/link";
import type { Locale } from "@/i18n/locale";
import { conversationsEnabled } from "@/modules/conversations";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { listStoresForMerchant } from "@/modules/stores";
import { MerchantInstallAction } from "@/ui/merchant-platform";
import { PageHeader } from "@/ui/page-header";
import { pageCsrfToken, requireUserPage } from "../_lib/page-session";

export async function MerchantStoreChooser({ locale, destination }: {
  locale: Locale; destination?: "orders" | "conversations";
}) {
  const path = destination ? `/app/shortcuts/${destination}` : "/app";
  const principal = await requireUserPage(locale, destination ? `/${locale}${path}` : undefined);
  const csrf = await pageCsrfToken(locale);
  const allStores = await listStoresForMerchant(database(), principal);
  const stores = destination === "conversations" ? allStores.filter(store => conversationsEnabled(store.id)) : allStores;
  function href(id: string) { return `/${locale}/app/stores/${id}${destination ? "/" + destination : ""}`; }
  if (destination && stores.length === 1) redirect(href(stores[0].id));
  if (destination && !stores.length) redirect(`/${locale}/app`);
  const destinationTitle = destination === "orders" ? (locale === "ar" ? "الطلبات" : "Orders")
    : (locale === "ar" ? "المحادثات" : "Conversations");
  const copy = identityCopy[locale];
  const catalog = catalogCopy[locale];

  return (
    <div className="shell auth-shell merchant-chooser">
      <PageHeader
        locale={locale}
        path={path}
        copy={copy.common}
        errors={copy.errors}
        csrf={csrf}
        isAdmin={principal.isPlatformAdmin}
      />
      <main className="app-main">
        <div className="section-heading">
          <h1>{destination ? destinationTitle : copy.app.title}</h1>
          <p>{destination ? (locale === "ar" ? "اختر المتجر الذي تريد فتحه." : "Choose the store you want to open.") : copy.app.description}</p>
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
                <Link className="button button-secondary" href={href(store.id)}>
                  {catalog.common.open}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {!destination && stores.some(store => store.status === "active") ? (
          <div className="merchant-install-entry"><MerchantInstallAction locale={locale} /></div>
        ) : null}
      </main>
    </div>
  );
}
