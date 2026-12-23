import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { isLocale, type Locale } from "@/i18n/locale";
import { authoredLanguageNote } from "@/shared/product-name-snapshot";
import { catalogCopy } from "@/i18n/catalog";
import { getBuyerCatalog } from "@/modules/catalog";
import { isStoreRouteUnavailable } from "../../../../_lib/store-route-unavailable";
import { getStoreSettings, listEnabledShippingZones, type StoreSettings } from "@/modules/stores";
import { formatMoneyMinor } from "@/ui/money";
import { requireUserPage } from "../../../../_lib/page-session";
import { previewAvailability } from "./availability";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/app/stores/[storeId]/preview">): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return {
    title: catalogCopy[locale].preview.title,
    robots: { index: false, follow: false, nocache: true },
  };
}

export default async function StorePreviewPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/preview">) {
  const { locale, storeId } = await params;
  const { lang } = await searchParams;
  if (!isLocale(locale)) notFound();
  const requestedLocale = typeof lang === "string" && isLocale(lang) ? lang : null;
  const previewQuery = requestedLocale ? `?lang=${requestedLocale}` : "";
  const principal = await requireUserPage(
    locale,
    `/${locale}/app/stores/${storeId}/preview${previewQuery}`,
  );
  const db = database();

  let settings: StoreSettings;
  let zones;
  let catalog;
  try {
    const result = await getStoreSettings(db, principal, storeId);
    settings = result.settings;
    // The preview language is intentionally separate from the dashboard
    // language. It defaults to the store language and only the customer view
    // changes when the merchant tests the other language.
    const previewLocale = requestedLocale ?? settings.defaultLocale;
    [zones, catalog] = await Promise.all([
      listEnabledShippingZones(db, storeId, { includeFlatRate: true }),
      getBuyerCatalog(db, storeId, { locale: previewLocale, limit: 50 }),
    ]);
    if (settings.telegramDefaultZoneId) {
      zones = zones.filter((zone) => zone.id === settings.telegramDefaultZoneId);
    }
    return renderPreview({ locale, storeId, settings, zones, catalog, previewLocale });
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }
}

function PreviewAuthoredText({
  text,
  authored,
  previewLocale,
}: {
  text: string;
  authored?: Locale;
  previewLocale: Locale;
}) {
  const note = authoredLanguageNote(authored, previewLocale);
  return (
    <>
      <bdi lang={authored} dir="auto">{text}</bdi>
      {note && <>{" "}<bdi lang={previewLocale} dir={previewLocale === "ar" ? "rtl" : "ltr"}>{note}</bdi></>}
    </>
  );
}

function renderPreview({
  locale,
  storeId,
  settings,
  zones,
  catalog,
  previewLocale,
}: {
  locale: "ar" | "en";
  storeId: string;
  settings: StoreSettings;
  zones: Awaited<ReturnType<typeof listEnabledShippingZones>>;
  catalog: Awaited<ReturnType<typeof getBuyerCatalog>>;
  previewLocale: "ar" | "en";
}) {
  const copy = catalogCopy[locale];
  const previewCopy = catalogCopy[previewLocale];
  const other = previewLocale === "ar" ? "en" : "ar";
  const storeName = previewLocale === "ar"
    ? settings.nameAr || settings.name
    : settings.nameEn || settings.name;
  const greeting = previewLocale === "ar" ? settings.greetingAr : settings.greetingEn;
  const supportPhone = settings.supportPhone.trim();
  const catalogRows = catalog.items.map((item) => ({
    item,
    availability: previewAvailability(item),
  }));

  return (
    <div className="preview-main">
      <div className="preview-toolbar">
        <Link className="text-link" href={`/${locale}/app/stores/${storeId}`}>
          {copy.preview.back}
        </Link>
        <div className="preview-locale-controls">
          <span className="badge badge-neutral">
            {copy.preview.language}: {copy.labels.locale[previewLocale]}
          </span>
          <Link
            className="text-link"
            href={`?lang=${other}`}
            hrefLang={other}
            lang={other}
          >
            {copy.preview.switchLanguage[other]}
          </Link>
        </div>
      </div>
      <p className="form-note preview-note">{copy.preview.notice}</p>
      <p className="form-note preview-note">
        {copy.preview.storeLanguage}: {copy.labels.locale[settings.defaultLocale]}.{" "}
        {copy.preview.languageNote}
      </p>
      {settings.status === "suspended" ? <p className="form-error">{copy.preview.suspended}</p> : null}
      <article
        className="storefront"
        aria-label={copy.preview.title}
        lang={previewLocale}
        dir={previewLocale === "ar" ? "rtl" : "ltr"}
      >
        {settings.coverMediaId ? (
          <img
            className="storefront-cover"
            src={`/api/media/${settings.coverMediaId}`}
            alt=""
            decoding="async"
          />
        ) : (
          <div className="storefront-cover storefront-cover-empty" aria-hidden="true" />
        )}
        <header className="storefront-header">
          <h1>{storeName}</h1>
          {greeting ? <p>{greeting}</p> : null}
          <div className="storefront-meta">
            {supportPhone ? (
              <span className="storefront-meta-item">
                <span className="storefront-meta-label">{previewCopy.preview.support}</span>
                <a dir="ltr" href={`tel:${supportPhone}`}>{supportPhone}</a>
              </span>
            ) : null}
            <span className="storefront-meta-item">
              <span className="storefront-meta-label">{previewCopy.preview.currency}</span>
              <span>
                {previewCopy.preview.currencyName} (<bdi dir="ltr">{settings.currency}</bdi>)
              </span>
            </span>
          </div>
        </header>
        <section className="storefront-section" aria-labelledby="shipping-title">
          <h2 id="shipping-title">{previewCopy.preview.zones}</h2>
          {zones.length === 0 ? <p className="muted">{previewCopy.preview.noZones}</p> : (
            <ul className="storefront-zones">
              {zones.map((zone) => (
                <li key={zone.id}>
                  <span>{previewLocale === "ar" ? zone.nameAr : zone.nameEn}</span>
                  <strong>{formatMoneyMinor(zone.feeMinor, previewLocale, settings.currency)}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="storefront-section" aria-labelledby="catalog-title">
          <h2 id="catalog-title">{previewCopy.preview.buyerView}</h2>
          {catalog.items.length === 0 ? <p className="muted">{previewCopy.preview.empty}</p> : (
            <ul className="storefront-grid">
              {catalogRows.map(({ item, availability }) => (
                <li key={item.id} className="storefront-card">
                  {item.imageMediaId ? (
                    <img
                      className="storefront-image"
                      src={`/api/media/${item.imageMediaId}`}
                      alt=""
                      decoding="async"
                    />
                  ) : (
                    <div className="storefront-image storefront-image-empty" aria-hidden="true" />
                  )}
                  <div className="storefront-card-body">
                    <span className="storefront-category">{item.category.name}</span>
                    <h3><PreviewAuthoredText text={item.name} authored={item.nameLocale} previewLocale={previewLocale} /></h3>
                    {item.description ? (
                      <p className="muted">
                        <PreviewAuthoredText text={item.description} authored={item.descriptionLocale} previewLocale={previewLocale} />
                      </p>
                    ) : null}
                    <div className="storefront-price-row">
                      <strong>{formatMoneyMinor(item.priceMinor, previewLocale, settings.currency)}</strong>
                      <span className={`badge ${availability === "stock" ? "badge-active" : ""}`}>
                        {availability === "stock"
                          ? previewCopy.preview.stock
                          : availability === "notForSale"
                            ? previewCopy.products.availability.notForSale
                            : previewCopy.preview.outOfStock}
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </article>
    </div>
  );
}
