"use client";

import { useMemo, useState } from "react";
import { catalogCopy, type CatalogCopy } from "@/i18n/catalog";
import {
  defaultStorefrontOrder,
  isStorefrontOrder,
  storefrontMenuLabels,
  type StorefrontAction,
} from "@/shared/storefront-menu";
import {
  hasStorefrontLabelOverride,
  isolateStorefrontLabel,
  resolveStorefrontLabels,
  storefrontLabelKeys,
  storefrontLabelMaxLength,
  storefrontLabelRegistry,
  type StorefrontLabelKey,
  type StorefrontLabelLocale,
  type StorefrontLabelOverridesByLocale,
} from "@/shared/storefront-labels";
import { formatMoneyMinor } from "./money";

type Surface = "home" | "product" | "cart";

function updateLabel(
  overrides: StorefrontLabelOverridesByLocale,
  locale: StorefrontLabelLocale,
  key: StorefrontLabelKey,
  value: string,
): StorefrontLabelOverridesByLocale {
  return {
    ...overrides,
    [locale]: { ...overrides[locale], [key]: value },
  };
}

function clearLabel(
  overrides: StorefrontLabelOverridesByLocale,
  key: StorefrontLabelKey,
): StorefrontLabelOverridesByLocale {
  return {
    ...overrides,
    ar: { ...overrides.ar, [key]: "" },
    en: { ...overrides.en, [key]: "" },
  };
}

function menuLabel(
  action: StorefrontAction,
  labels: ReturnType<typeof resolveStorefrontLabels>,
  locale: StorefrontLabelLocale,
): string {
  switch (action) {
    case "products": return labels.browse;
    case "cart": return labels.cart;
    case "offers": return labels.offers;
    case "categories": return labels.categories;
    case "contact": return storefrontMenuLabels.contact[locale === "ar" ? 0 : 1];
    case "search": return labels.search;
    case "orders": return labels.orders;
    case "locale": return storefrontMenuLabels.locale[locale === "ar" ? 0 : 1];
  }
}

function DraftPreview({
  overrides,
  order,
  hiddenEntries,
  defaultLocale,
  copy,
}: {
  overrides: StorefrontLabelOverridesByLocale;
  order: StorefrontAction[];
  hiddenEntries: string[];
  defaultLocale: StorefrontLabelLocale;
  copy: CatalogCopy["labelEditor"];
}) {
  const [surface, setSurface] = useState<Surface>("home");
  const [locale, setLocale] = useState<StorefrontLabelLocale>(defaultLocale);
  const previewCopy = catalogCopy[locale].preview;
  const labels = useMemo(() => resolveStorefrontLabels(overrides, locale), [overrides, locale]);
  const cartCustomized = hasStorefrontLabelOverride(overrides, locale, "cart");
  const cartTitle = cartCustomized ? labels.cart : previewCopy.cartTitle;
  const visibleActions = order.filter((action) =>
    action === "products" || action === "cart" || !hiddenEntries.includes(action));
  const money = (minor: number) => formatMoneyMinor(minor, locale, "EGP");
  const label = (key: StorefrontLabelKey) => isolateStorefrontLabel(labels[key], locale);

  return (
    <section className="label-preview" aria-labelledby="label-preview-title">
      <div className="label-preview-heading">
        <div>
          <h3 id="label-preview-title">{copy.previewTitle}</h3>
          <p className="form-note">{copy.previewHint}</p>
        </div>
        <div className="label-preview-controls">
          <div className="segmented" role="group" aria-label={copy.previewTitle}>
            {(["home", "product", "cart"] as const).map((item) => (
              <button
                key={item}
                type="button"
                className="button button-secondary"
                aria-pressed={surface === item}
                onClick={() => setSurface(item)}
              >
                {copy.surfaces[item]}
              </button>
            ))}
          </div>
          <div className="segmented" role="group" aria-label={copy.languages.ar}>
            {(["ar", "en"] as const).map((item) => (
              <button
                key={item}
                type="button"
                className="button button-secondary"
                aria-pressed={locale === item}
                lang={item}
                onClick={() => setLocale(item)}
              >
                {copy.languages[item]}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="label-preview-surface" dir={locale === "ar" ? "rtl" : "ltr"} lang={locale}>
        {surface === "home" ? (
          <div className="label-preview-card">
            <strong>Nokmel</strong>
            <p className="muted">{previewCopy.menuTitle}</p>
            <div className="label-preview-actions">
              {visibleActions.map((action) => (
                <span key={action} className="label-preview-button">
                  <bdi>{menuLabel(action, labels, locale)}</bdi>
                </span>
              ))}
            </div>
          </div>
        ) : null}
        {surface === "product" ? (
          <div className="label-preview-card">
            <span className="badge badge-neutral">{previewCopy.stock}</span>
            <h4>{locale === "ar" ? "اسم المنتج" : "Product name"}</h4>
            <p className="label-preview-price">{money(12_500)}</p>
            <div className="label-preview-actions">
              <span className="label-preview-button label-preview-primary">
                <bdi>{label("addToCart")}</bdi>
              </span>
              <span className="label-preview-button">
                <bdi>{label("cart")} (2)</bdi>
              </span>
              <span className="label-preview-button">
                <bdi>{label("fullDescription")}</bdi>
              </span>
              <span className="label-preview-button">
                <bdi>{label("askSeller")}</bdi>
              </span>
              <span className="label-preview-button">
                <bdi>{previewCopy.back}</bdi>
              </span>
            </div>
          </div>
        ) : null}
        {surface === "cart" ? (
          <div className="label-preview-card">
            <h4>{cartTitle}</h4>
            <p>{locale === "ar" ? "منتج تجريبي × 2" : "Sample product × 2"}</p>
            <p className="label-preview-price">{money(25_000)}</p>
            <div className="label-preview-actions">
              <span className="label-preview-button label-preview-primary">
                <bdi>{label("checkoutStart")}</bdi>
              </span>
              <span className="label-preview-button">
                <bdi>
                  {cartCustomized
                    ? `${locale === "ar" ? "تعديل" : "Edit"} ${labels.cart}`
                    : locale === "ar" ? "تعديل السلة" : "Edit cart"}
                </bdi>
              </span>
              <span className="label-preview-button">
                <bdi>{label("orders")}</bdi>
              </span>
              <span className="label-preview-button">
                <bdi>{previewCopy.back}</bdi>
              </span>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function StorefrontLabelsEditor({
  locale,
  defaults,
  overrides,
  onChange,
  order,
  hiddenEntries,
  copy,
  disabled,
  fieldError,
}: {
  locale: StorefrontLabelLocale;
  defaults: StorefrontLabelLocale;
  overrides: StorefrontLabelOverridesByLocale;
  onChange: (next: StorefrontLabelOverridesByLocale) => void;
  order: string[];
  hiddenEntries: string[];
  copy: CatalogCopy["labelEditor"];
  disabled: boolean;
  fieldError: string | null;
}) {
  const [restored, setRestored] = useState(false);
  const safeOrder = isStorefrontOrder(order) ? order : [...defaultStorefrontOrder];

  function change(language: StorefrontLabelLocale, key: StorefrontLabelKey, value: string) {
    setRestored(false);
    onChange(updateLabel(overrides, language, key, value));
  }

  function restore(key: StorefrontLabelKey) {
    setRestored(false);
    onChange(clearLabel(overrides, key));
  }

  function restoreAll() {
    onChange({});
    setRestored(true);
  }

  return (
    <section className="storefront-label-editor" aria-labelledby="storefront-labels-title">
      <div className="section-heading">
        <h2 id="storefront-labels-title">{copy.title}</h2>
        <p className="muted">{copy.description}</p>
        <p className="form-note">{copy.hint}</p>
      </div>
      <fieldset className="label-editor-fields" disabled={disabled}>
        <legend className="visually-hidden">{copy.title}</legend>
        {storefrontLabelKeys.map((key) => {
          const fieldClass = fieldError?.startsWith(`storefrontLabelOverrides.`)
            && fieldError.includes(`.${key}`) ? "field field-error" : "field";
          return (
            <div key={key} className="label-editor-item">
              <div className="label-editor-item-heading">
                <strong>{copy.names[key]}</strong>
                <button className="text-link" type="button" onClick={() => restore(key)} disabled={disabled}>
                  {copy.restore}
                </button>
              </div>
              <div className="field-row">
                {(["ar", "en"] as const).map((language) => (
                  <div className={fieldClass} key={language}>
                    <label htmlFor={`storefront-label-${key}-${language}`}>
                      {copy.languages[language]}
                    </label>
                    <input
                      id={`storefront-label-${key}-${language}`}
                      name={`storefrontLabelOverrides.${language}.${key}`}
                      lang={language}
                      dir={language === "ar" ? "rtl" : "ltr"}
                      maxLength={storefrontLabelMaxLength}
                      autoComplete="off"
                      value={overrides[language]?.[key] ?? ""}
                      placeholder={storefrontLabelRegistry[key][language]}
                      onChange={(event) => change(language, key, event.target.value)}
                      aria-invalid={fieldError?.includes(`.${key}`) ? true : undefined}
                    />
                    <small className="form-note">
                      {copy.defaultLabel}: <bdi>{storefrontLabelRegistry[key][language]}</bdi>
                    </small>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </fieldset>
      <div className="label-editor-actions">
        <button className="button button-secondary" type="button" onClick={restoreAll} disabled={disabled}>
          {copy.restoreAll}
        </button>
        {restored ? <p className="form-note" role="status">{copy.restored}</p> : null}
      </div>
      <DraftPreview
        overrides={overrides}
        order={safeOrder}
        hiddenEntries={hiddenEntries}
        defaultLocale={defaults}
        copy={copy}
      />
      <p className="form-note">{locale === "ar" ? "الحفظ صريح ويستخدم صلاحيات المتجر ونسخة الإعدادات الحالية." : "Saving is explicit and uses store permissions and the current settings revision."}</p>
    </section>
  );
}
