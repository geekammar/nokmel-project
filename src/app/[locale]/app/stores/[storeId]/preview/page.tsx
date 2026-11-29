import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { catalogCopy } from "@/i18n/catalog";
import { identityCopy } from "@/i18n/identity";
import { getBuyerCatalog } from "@/modules/catalog";
import { AppError } from "@/modules/identity";
import { getStoreSettings, listEnabledShippingZones, type StoreSettings } from "@/modules/stores";
import { formatMoneyMinor } from "@/ui/money";
import { PageHeader } from "@/ui/page-header";
import { pageCsrfToken, requireUserPage } from "../../../../_lib/page-session";

export const dynamic = "force-dynamic";

export default async function StorePreviewPage({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/preview">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(locale);
  const csrf = await pageCsrfToken(locale);
  const db = database();

  let settings: StoreSettings;
  let zones;
  let catalog;
  try {
    const result = await getStoreSettings(db, principal, storeId);
    settings = result.settings;
    [zones, catalog] = await Promise.all([
      listEnabledShippingZones(db, storeId),
      getBuyerCatalog(db, storeId, { locale, limit: 50 }),
    ]);
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const copy = catalogCopy[locale];
  const identity = identityCopy[locale];
  const other = locale === "ar" ? "en" : "ar";
  const storeName = locale === "ar" ? settings.nameAr || settings.name : settings.nameEn || settings.name;
  const greeting = locale === "ar" ? settings.greetingAr : settings.greetingEn;

  return (
    <div className="shell auth-shell">
      <PageHeader
        locale={locale}
        path={`/app/stores/${storeId}/preview`}
        copy={identity.common}
        errors={identity.errors}
        csrf={csrf}
        isAdmin={principal.isPlatformAdmin}
      />
      <main className="preview-main">
        <div className="preview-toolbar">
          <Link className="text-link" href={`/${locale}/app/stores/${storeId}`}>
            {copy.preview.back}
          </Link>
          <Link className="text-link" href={`/${other}/app/stores/${storeId}/preview`} hrefLang={other}>
            {copy.preview.localeSwitch}
          </Link>
        </div>
        <p className="form-note">{copy.preview.notice}</p>
        {settings.status === "suspended" ? <p className="form-error">{copy.preview.suspended}</p> : null}
        <article className="storefront" aria-label={copy.preview.title}>
          {settings.coverMediaId ? (
            <img className="storefront-cover" src={`/api/media/${settings.coverMediaId}`} alt="" />
          ) : (
            <div className="storefront-cover storefront-cover-empty" aria-hidden="true" />
          )}
          <header className="storefront-header">
            <h1>{storeName}</h1>
            <p>{greeting}</p>
            <div className="storefront-meta">
              <span>{copy.preview.support}: <a dir="ltr" href={`tel:${settings.supportPhone}`}>{settings.supportPhone}</a></span>
              <span>{settings.currency}</span>
            </div>
          </header>
          <section className="storefront-section" aria-labelledby="shipping-title">
            <h2 id="shipping-title">{copy.preview.zones}</h2>
            {zones.length === 0 ? <p className="muted">{copy.preview.noZones}</p> : (
              <ul className="storefront-zones">
                {zones.map((zone) => (
                  <li key={zone.id}>
                    <span>{locale === "ar" ? zone.nameAr : zone.nameEn}</span>
                    <strong>{formatMoneyMinor(zone.feeMinor, locale, settings.currency)}</strong>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="storefront-section" aria-labelledby="catalog-title">
            <h2 id="catalog-title">{copy.preview.buyerView}</h2>
            {catalog.items.length === 0 ? <p className="muted">{copy.preview.empty}</p> : (
              <ul className="storefront-grid">
                {catalog.items.map((item) => (
                  <li key={item.id} className="storefront-card">
                    {item.imageMediaId ? (
                      <img className="storefront-image" src={`/api/media/${item.imageMediaId}`} alt="" />
                    ) : (
                      <div className="storefront-image storefront-image-empty" aria-hidden="true" />
                    )}
                    <div className="storefront-card-body">
                      <span className="storefront-category">{item.category.name}</span>
                      <h3>{item.name}</h3>
                      {item.description ? <p className="muted">{item.description}</p> : null}
                      <div className="storefront-price-row">
                        <strong>{formatMoneyMinor(item.priceMinor, locale, settings.currency)}</strong>
                        <span className={`badge ${item.inStock ? "badge-active" : ""}`}>
                          {item.inStock ? copy.preview.stock : copy.preview.outOfStock}
                        </span>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </article>
      </main>
    </div>
  );
}
