import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { catalogCopy } from "@/i18n/catalog";
import { isLocale, type Locale } from "@/i18n/locale";
import { merchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import { getBuyerCatalog } from "@/modules/catalog";
import { getStoreSettings, listEnabledShippingZones, type StoreSettings } from "@/modules/stores";
import { authoredLanguageNote } from "@/shared/product-name-snapshot";
import { MerchantIcon, MerchantLinkButton, MerchantNotice, MerchantStatusBadge } from "@/ui/merchant-v2";
import settingsStyles from "@/ui/merchant-v2/settings/settings.module.css";
import { formatMoneyMinor } from "@/ui/money";
import { requireUserPage } from "../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../_lib/store-route-unavailable";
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
      <bdi lang={authored} dir="auto">
        {text}
      </bdi>
      {note && (
        <>
          {" "}
          <bdi lang={previewLocale} dir={previewLocale === "ar" ? "rtl" : "ltr"}>
            {note}
          </bdi>
        </>
      )}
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
  const v2Copy = merchantV2SettingsCopy[locale];
  const other = previewLocale === "ar" ? "en" : "ar";
  const storeName =
    previewLocale === "ar" ? settings.nameAr || settings.name : settings.nameEn || settings.name;
  const greeting = previewLocale === "ar" ? settings.greetingAr : settings.greetingEn;
  const supportPhone = settings.supportPhone.trim();
  const catalogRows = catalog.items.map((item) => ({
    item,
    availability: previewAvailability(item),
  }));

  return (
    <div className={`preview-main ${settingsStyles.workspace}`} data-merchant-v2="m48-store-preview">
      <div className={`preview-toolbar ${settingsStyles.previewToolbar}`}>
        <Link className={`text-link ${settingsStyles.backLink}`} href={`/${locale}/app/stores/${storeId}`}>
          <MerchantIcon name={locale === "ar" ? "chevronEnd" : "chevronStart"} size={18} />
          <span>{copy.preview.back}</span>
        </Link>
        <div className={`preview-locale-controls ${settingsStyles.actionRow}`}>
          <MerchantStatusBadge tone="neutral" className={settingsStyles.badgeIsolate}>
            {copy.preview.language}: {copy.labels.locale[previewLocale]}
          </MerchantStatusBadge>
          <MerchantLinkButton
            href={`?lang=${other}`}
            hrefLang={other}
            lang={other}
            variant="secondary"
            compact
          >
            {copy.preview.switchLanguage[other]}
          </MerchantLinkButton>
        </div>
      </div>

      <MerchantNotice className={settingsStyles.noticeIsolate} tone="info" icon="info" role="status">
        {v2Copy.previewSavedBanner} {v2Copy.previewNotTelegramNote}
      </MerchantNotice>
      <p className={`preview-note ${settingsStyles.noteText}`}>
        {copy.preview.notice} {copy.preview.storeLanguage}: {copy.labels.locale[settings.defaultLocale]}.{" "}
        {copy.preview.languageNote}
      </p>
      <div className={settingsStyles.actionRow}>
        <MerchantLinkButton
          href={`/${locale}/app/stores/${storeId}/settings/storefront`}
          variant="secondary"
          compact
        >
          {v2Copy.previewEditSettings}
        </MerchantLinkButton>
      </div>

      {settings.status === "suspended" ? (
        <MerchantNotice className={`form-error ${settingsStyles.noticeIsolate}`} tone="error" icon="lock">
          {copy.preview.suspended}
        </MerchantNotice>
      ) : null}

      <article
        className={`storefront ${settingsStyles.previewFrame}`}
        aria-label={copy.preview.title}
        lang={previewLocale}
        dir={previewLocale === "ar" ? "rtl" : "ltr"}
      >
        {settings.coverMediaId ? (
          /* Authenticated tenant media route; next/image cannot proxy private cookies */
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            className={`storefront-cover ${settingsStyles.previewCover}`}
            src={`/api/media/${settings.coverMediaId}`}
            alt=""
            decoding="async"
          />
        ) : (
          <div
            className={`storefront-cover storefront-cover-empty ${settingsStyles.previewCoverEmpty}`}
            aria-hidden="true"
          />
        )}

        <header className={`storefront-header ${settingsStyles.previewHeader}`}>
          <h1 className={settingsStyles.previewTitle}>{storeName}</h1>
          {greeting ? <p className={settingsStyles.noteText}>{greeting}</p> : null}
          <div className={settingsStyles.actionRow}>
            {supportPhone ? (
              <span className={settingsStyles.readonlyChip}>
                <span>{previewCopy.preview.support}</span>
                <a
                  dir="ltr"
                  href={`tel:${supportPhone}`}
                  style={{
                    color: "var(--mv2-link)",
                    display: "inline-flex",
                    alignItems: "center",
                    minBlockSize: "44px",
                    paddingInline: "0.25rem",
                  }}
                >
                  <bdi dir="ltr">{supportPhone}</bdi>
                </a>
              </span>
            ) : null}
            <span className={settingsStyles.readonlyChip}>
              <span>{previewCopy.preview.currency}</span>{" "}
              <span>
                {previewCopy.preview.currencyName} (<bdi dir="ltr">{settings.currency}</bdi>)
              </span>
            </span>
          </div>
        </header>

        <section className={`storefront-section ${settingsStyles.previewSection}`} aria-labelledby="shipping-title">
          <h2 id="shipping-title" className={settingsStyles.sectionTitle}>
            {previewCopy.preview.zones}
          </h2>
          {zones.length === 0 ? (
            <p className={settingsStyles.noteText}>{previewCopy.preview.noZones}</p>
          ) : (
            <ul className={`storefront-zones ${settingsStyles.zoneList}`}>
              {zones.map((zone) => (
                <li key={zone.id} className={settingsStyles.zoneRow}>
                  <span>{previewLocale === "ar" ? zone.nameAr : zone.nameEn}</span>
                  <strong>{formatMoneyMinor(zone.feeMinor, previewLocale, settings.currency)}</strong>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={`storefront-section ${settingsStyles.previewSection}`} aria-labelledby="catalog-title">
          <h2 id="catalog-title" className={settingsStyles.sectionTitle}>
            {previewCopy.preview.buyerView}
          </h2>
          {catalog.items.length === 0 ? (
            <p className={settingsStyles.noteText}>{previewCopy.preview.empty}</p>
          ) : (
            <ul className={`storefront-grid ${settingsStyles.previewGrid}`}>
              {catalogRows.map(({ item, availability }) => (
                <li key={item.id} className={`storefront-card ${settingsStyles.previewProductCard}`}>
                  {item.imageMediaId ? (
                    /* Authenticated tenant media route; next/image cannot proxy private cookies */
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      className={`storefront-image ${settingsStyles.previewProductImg}`}
                      src={`/api/media/${item.imageMediaId}`}
                      alt=""
                      decoding="async"
                    />
                  ) : (
                    <div
                      className={`storefront-image storefront-image-empty ${settingsStyles.previewProductImg}`}
                      aria-hidden="true"
                    />
                  )}
                  <div className={`storefront-card-body ${settingsStyles.previewProductBody}`}>
                    <span className={settingsStyles.noteText}>{item.category.name}</span>
                    <h3 className={settingsStyles.sectionTitle}>
                      <PreviewAuthoredText
                        text={item.name}
                        authored={item.nameLocale}
                        previewLocale={previewLocale}
                      />
                    </h3>
                    {item.description ? (
                      <p className={`muted ${settingsStyles.noteText}`}>
                        <PreviewAuthoredText
                          text={item.description}
                          authored={item.descriptionLocale}
                          previewLocale={previewLocale}
                        />
                      </p>
                    ) : null}
                    <div className={`storefront-price-row ${settingsStyles.previewPriceRow}`}>
                      <strong>{formatMoneyMinor(item.priceMinor, previewLocale, settings.currency)}</strong>
                      <span
                        className={`badge ${availability === "stock" ? "badge-active" : ""}`}
                      >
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
