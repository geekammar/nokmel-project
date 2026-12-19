"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { FieldError } from "./field-error";
import { ProductCategoryDialog, useProductCategoryDialog, type ProductCategory } from "./product-category-dialog";
import { ProductGalleryField } from "./product-gallery-field";
import { parseMoneyInput } from "./money";
import { ProductStatusBadge } from "./product-status";
import { useProductGallery } from "./use-product-gallery";
import type { CatalogCopy } from "@/i18n/catalog";

function fieldMessage(
  errors: Record<string, string>,
  copy: CatalogCopy["common"]["fieldErrors"],
  code: string | null,
  field: string | null,
): string | null {
  if (!field) return null;
  if (code === "slug_taken" || code === "media_invalid" || code === "upload_disabled") {
    return code ? errors[code] : null;
  }
  const known = copy[field as keyof typeof copy];
  if (known) return known;
  return code ? errors[code] ?? errors.invalid_input : errors.invalid_input;
}

type Product = {
  id: string;
  categoryId: string;
  nameAr: string;
  nameEn: string;
  slug: string;
  descriptionAr: string;
  descriptionEn: string;
  priceMinor: number;
  onHand: number;
  saleEnabled: boolean;
  featuredOffer: boolean;
  imageMediaId: string | null;
  imageMediaIds: string[];
  status: "draft" | "published" | "archived";
  revision: number;
};

export function ProductEditForm({
  storeId,
  locale,
  product,
  categories,
  csrf,
  copy,
  common,
  categoryCopy,
  categoryAction,
  labels,
  errors,
  disabled,
  mediaAvailable,
  trackingEnabled,
  primaryLocale,
}: {
  storeId: string;
  locale: "ar" | "en";
  product: Product;
  categories: ProductCategory[];
  csrf: string;
  copy: CatalogCopy["product"];
  common: CatalogCopy["common"];
  categoryCopy: CatalogCopy["categories"];
  categoryAction: Pick<CatalogCopy["products"], "addCategoryHere" | "categoryAdded">;
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  mediaAvailable: boolean;
  trackingEnabled: boolean;
  primaryLocale: "ar" | "en";
}) {
  const router = useRouter();
  const [categoryId, setCategoryId] = useState(product.categoryId);
  const [nameAr, setNameAr] = useState(product.nameAr);
  const [nameEn, setNameEn] = useState(product.nameEn);
  const [slug, setSlug] = useState(product.slug);
  const [descriptionAr, setDescriptionAr] = useState(product.descriptionAr);
  const [descriptionEn, setDescriptionEn] = useState(product.descriptionEn);
  const [price, setPrice] = useState((product.priceMinor / 100).toFixed(2));
  const [saleEnabled, setSaleEnabled] = useState(product.saleEnabled);
  const [featuredOffer, setFeaturedOffer] = useState(product.featuredOffer);
  const [stock, setStock] = useState(String(product.onHand));
  const gallery = useProductGallery(product.imageMediaIds, storeId, csrf, mediaAvailable);
  const [savedImages, setSavedImages] = useState(product.imageMediaIds);
  const [revision, setRevision] = useState(product.revision);
  const [status, setStatus] = useState(product.status);
  const [saved, setSaved] = useState(() => snapshot(product));
  const [pending, setPending] = useState<"save" | "publish" | "archive" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { dialogRef, triggerRef, options: categoryOptions, hasAddedCategory, addCategory } = useProductCategoryDialog(categories, (id) => {
    setCategoryId(id);
    if (fieldError === "categoryId") {
      setFieldError(null);
      setErrorCode(null);
    }
  });
  const secondaryLocale = primaryLocale === "ar" ? "en" : "ar";
  // Keep the required translated name discoverable; the section can be
  // collapsed once the translation is complete.
  const [translationOpen, setTranslationOpen] = useState(true);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const current = { categoryId, nameAr, nameEn, slug, descriptionAr, descriptionEn, price, stock, saleEnabled, featuredOffer };
  const dirty = gallery.imageIds.join(",") !== savedImages.join(",") || JSON.stringify(current) !== JSON.stringify(saved);
  const archived = status === "archived";
  const inlineFieldError = fieldMessage(errors, common.fieldErrors, errorCode, fieldError);
  const secondaryNameField = secondaryLocale === "ar" ? "nameAr" : "nameEn";
  const secondaryDescriptionField = secondaryLocale === "ar" ? "descriptionAr" : "descriptionEn";
  const translationHasError =
    fieldError === secondaryNameField || fieldError === secondaryDescriptionField;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || archived || pending || gallery.blocked) return;
    const translatedName = secondaryLocale === "ar" ? nameAr : nameEn;
    if (!translatedName.trim()) {
      setError(null);
      setErrorCode("invalid_input");
      setFieldError(secondaryNameField);
      const input = event.currentTarget.querySelector<HTMLInputElement>(
        `#product-name-${secondaryLocale}`,
      );
      const section = input?.closest("details");
      if (section) section.open = true;
      input?.focus();
      return;
    }
    const priceMinor = parseMoneyInput(price);
    const onHand = Number(stock);
    if (priceMinor === null || !Number.isInteger(onHand) || onHand < 0) {
      setError(null);
      setErrorCode("invalid_input");
      setFieldError(priceMinor === null ? "priceMinor" : "onHand");
      return;
    }
    const imageMediaIds = gallery.beginSave();
    if (!imageMediaIds) return;
    setPending("save");
    setError(null);
    setErrorCode(null);
    setFieldError(null);
    setNotice(null);
    try {
      const body: Record<string, unknown> = {
        categoryId,
        nameAr,
        nameEn,
        slug,
        descriptionAr,
        descriptionEn,
        priceMinor,
        onHand,
        saleEnabled,
        featuredOffer,
        expectedRevision: revision,
        operationKey: crypto.randomUUID(),
      };
      if (imageMediaIds.join(",") !== savedImages.join(",")) body.imageMediaIds = imageMediaIds;
      const result = await postJson<{ product: { revision: number; imageMediaIds: string[] } }>(
        `/api/stores/${storeId}/products/${product.id}`,
        body,
        { csrf },
      );
      setRevision(result.product.revision);
      setSavedImages(result.product.imageMediaIds);
      setSaved(current);
      setNotice(copy.saved);
      router.refresh();
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "internal";
      const field = caught instanceof ApiClientError ? caught.field ?? null : null;
      setErrorCode(code);
      setFieldError(field);
      setError(field ? null : errorMessage(errors, code));
    } finally {
      gallery.endSave();
      setPending(null);
    }
  }

  function lockSavedGallery() {
    const imageMediaIds = gallery.beginSave();
    if (!imageMediaIds) return false;
    if (imageMediaIds.join(",") === savedImages.join(",")) return true;
    gallery.endSave();
    setError(copy.saveFirst);
    return false;
  }

  async function publish() {
    if (pending || gallery.blocked) return;
    if (disabled || dirty) {
      setError(dirty ? copy.saveFirst : errorMessage(errors, "forbidden"));
      return;
    }
    if (!lockSavedGallery()) return;
    setPending("publish");
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<{ product: { revision: number; status: "draft" | "published" | "archived" } }>(
        `/api/stores/${storeId}/products/${product.id}/publish`,
        { expectedRevision: revision, operationKey: crypto.randomUUID() },
        { csrf },
      );
      setRevision(result.product.revision);
      setStatus(result.product.status);
      setNotice(copy.publishedNotice);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      gallery.endSave();
      setPending(null);
    }
  }

  async function archive() {
    if (pending || gallery.blocked) return;
    if (disabled || dirty) {
      setError(dirty ? copy.saveFirst : errorMessage(errors, "forbidden"));
      return;
    }
    if (!window.confirm(copy.confirmArchive)) return;
    if (!lockSavedGallery()) return;
    setPending("archive");
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<{ product: { revision: number; status: "draft" | "published" | "archived" } }>(
        `/api/stores/${storeId}/products/${product.id}/archive`,
        { expectedRevision: revision, operationKey: crypto.randomUUID() },
        { csrf },
      );
      setRevision(result.product.revision);
      setStatus(result.product.status);
      setNotice(copy.archivedNotice);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      gallery.endSave();
      setPending(null);
    }
  }

  function languageFields(language: "ar" | "en") {
    const isArabic = language === "ar";
    const nameField = isArabic ? "nameAr" : "nameEn";
    const descriptionField = isArabic ? "descriptionAr" : "descriptionEn";
    return (
      <>
        <div className="field">
          <label htmlFor={`product-name-${language}`}>
            {isArabic ? copy.nameAr : copy.nameEn}
          </label>
          <input
            id={`product-name-${language}`}
            lang={language}
            dir={isArabic ? "rtl" : "ltr"}
            maxLength={80}
            required
            onInvalid={(event) => {
              // Open the translation before the browser focuses the invalid input.
              const section = event.currentTarget.closest("details");
              if (section && !section.open) {
                section.open = true;
                event.currentTarget.focus();
              }
            }}
            value={isArabic ? nameAr : nameEn}
            onChange={(event) => {
              if (isArabic) setNameAr(event.target.value);
              else setNameEn(event.target.value);
            }}
            aria-invalid={fieldError === nameField || undefined}
            aria-describedby={fieldError === nameField ? `product-name-${language}-error` : undefined}
          />
          <FieldError
            id={`product-name-${language}-error`}
            message={fieldError === nameField ? inlineFieldError : null}
          />
        </div>
        <div className="field">
          <label htmlFor={`product-description-${language}`}>
            {isArabic ? copy.descriptionAr : copy.descriptionEn}
          </label>
          <textarea
            id={`product-description-${language}`}
            lang={language}
            dir={isArabic ? "rtl" : "ltr"}
            rows={3}
            maxLength={1000}
            value={isArabic ? descriptionAr : descriptionEn}
            onChange={(event) => {
              if (isArabic) setDescriptionAr(event.target.value);
              else setDescriptionEn(event.target.value);
            }}
            aria-invalid={fieldError === descriptionField || undefined}
            aria-describedby={
              fieldError === descriptionField ? `product-description-${language}-error` : undefined
            }
          />
          <FieldError
            id={`product-description-${language}-error`}
            message={fieldError === descriptionField ? inlineFieldError : null}
          />
        </div>
      </>
    );
  }

  return (
    <div className="panel product-edit">
      <div className="section-heading-inline">
        <div>
          <h2>{copy.title}</h2>
          <p className="muted">{copy.description}</p>
        </div>
        <ProductStatusBadge status={status} labels={labels} />
      </div>
      <p className="muted">{copy.revision}: {revision}</p>
      <div className={`product-status-summary product-status-summary-${status}`}>
        <strong>{copy.statusTitle}</strong>
        <p>
          {status === "draft"
            ? copy.draftVisibility
            : status === "published"
              ? copy.publishedVisibility
              : copy.archivedHint}
        </p>
        {status === "draft" ? <p className="form-note">{copy.nextActionDraft}</p> : null}
        <p>
          <Link className="text-link" href={`/${locale}/app/stores/${storeId}/preview`}>
            {copy.previewAction}
          </Link>
        </p>
      </div>
      <form className="form-card form-card-flat" onSubmit={save} noValidate>
        <fieldset disabled={disabled || archived || pending !== null} className="fieldset-reset">
          <section className="subform" aria-labelledby="product-primary-title">
            <h3 id="product-primary-title">{common.productForm.primaryTitle}</h3>
            <p className="form-note">{common.productForm.primaryHint}</p>
            {languageFields(primaryLocale)}
          </section>

          <section className="subform" aria-labelledby="product-details-title">
            <h3 id="product-details-title">{common.productForm.detailsTitle}</h3>
            <p className="form-note">{common.productForm.detailsHint}</p>
            <div className="field-row">
              <div className="field">
                <label htmlFor="product-slug">{copy.slug}</label>
                <input
                  id="product-slug"
                  dir="ltr"
                  maxLength={64}
                  required
                  value={slug}
                  onChange={(event) => setSlug(event.target.value)}
                  aria-invalid={fieldError === "slug" || undefined}
                  aria-describedby={fieldError === "slug" ? "product-slug-error" : undefined}
                />
                <FieldError
                  id="product-slug-error"
                  message={fieldError === "slug" ? inlineFieldError : null}
                />
              </div>
              <div className="field">
                <label htmlFor="product-category">{copy.category}</label>
                <select
                  id="product-category"
                  value={categoryId}
                  onChange={(event) => setCategoryId(event.target.value)}
                  aria-invalid={fieldError === "categoryId" || undefined}
                  aria-describedby={fieldError === "categoryId" ? "product-category-error" : undefined}
                >
                  {categoryOptions.map((category) => (
                    <option key={category.id} value={category.id}>
                      {locale === "ar" ? category.nameAr : category.nameEn}
                      {category.enabled ? "" : locale === "ar" ? " (معطّل)" : " (disabled)"}
                    </option>
                  ))}
                </select>
                <FieldError
                  id="product-category-error"
                  message={fieldError === "categoryId" ? inlineFieldError : null}
                />
              </div>
            </div>
            {archived || disabled ? null : (
              <div className="button-row">
                <button
                  ref={triggerRef}
                  className="button button-small button-secondary"
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => dialogRef.current?.showModal()}
                >
                  {categoryAction.addCategoryHere}
                </button>
                <span role="status">{hasAddedCategory ? categoryAction.categoryAdded : null}</span>
              </div>
            )}
            <div className="field-row">
              <div className="field">
                <label htmlFor="product-price">{copy.price}</label>
                <input
                  id="product-price"
                  inputMode="decimal"
                  dir="ltr"
                  required
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                  aria-invalid={fieldError === "priceMinor" || undefined}
                  aria-describedby={fieldError === "priceMinor" ? "product-price-error" : undefined}
                />
                <FieldError
                  id="product-price-error"
                  message={fieldError === "priceMinor" ? inlineFieldError : null}
                />
              </div>
              <div className="field">
                <label htmlFor="product-stock">{copy.stock}</label>
                <input
                  id="product-stock"
                  inputMode="numeric"
                  dir="ltr"
                  required
                  value={stock}
                  onChange={(event) => setStock(event.target.value)}
                  aria-invalid={fieldError === "onHand" || undefined}
                  aria-describedby={fieldError === "onHand" ? "product-stock-error" : undefined}
                />
                <FieldError
                  id="product-stock-error"
                  message={fieldError === "onHand" ? inlineFieldError : null}
                />
              </div>
            </div>
            {trackingEnabled ? null : (
              <>
                <p className="form-notice">{common.productForm.stockUntracked}</p>
                <p className="form-note">{common.productForm.stockUntrackedHint}</p>
              </>
            )}
            <fieldset className="storefront-menu-settings">
              <legend>{copy.visibilityTitle}</legend>
              <label className="storefront-menu-option">
                <input
                  type="checkbox"
                  checked={saleEnabled}
                  onChange={(event) => setSaleEnabled(event.target.checked)}
                />
                {copy.saleEnabled}
              </label>
            </fieldset>
          </section>

          <details
            className="advanced-options"
            open={translationOpen || translationHasError}
            onToggle={(event) => setTranslationOpen(event.currentTarget.open)}
          >
            <summary>{common.productForm.translationTitle}</summary>
            <div className="advanced-options-body">
              <p className="form-note">{common.productForm.translationHint}</p>
              {languageFields(secondaryLocale)}
            </div>
          </details>

          <details
            className="advanced-options"
            open={advancedOpen}
            onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
          >
            <summary>{common.productForm.advancedTitle}</summary>
            <div className="advanced-options-body">
              <p className="form-note">{common.productForm.advancedHint}</p>
              <label className="storefront-menu-option">
                <input
                  type="checkbox"
                  checked={featuredOffer}
                  onChange={(event) => setFeaturedOffer(event.target.checked)}
                />
                {copy.featured}
              </label>
              <p className="form-note">{copy.featuredHint}</p>
            </div>
          </details>
        </fieldset>
        <ProductGalleryField
          gallery={gallery}
          locale={locale}
          errors={errors}
          disabled={disabled || archived || pending !== null}
        />
        <FieldError id="product-gallery-error" message={fieldError === "imageMediaIds" ? inlineFieldError : null} />
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {notice ? <p className="form-success" role="status">{notice}</p> : null}
        <div className="inline-action">
          {archived || disabled ? null : (
            <button className="button" type="submit" disabled={pending !== null || gallery.blocked}>
              {pending === "save" ? common.saving : copy.save}
            </button>
          )}
          {status === "published" || disabled ? null : (
            <button
              className="button button-secondary"
              type="button"
              onClick={publish}
              disabled={pending !== null || dirty || gallery.blocked}
              title={dirty ? copy.saveFirst : undefined}
            >
              {pending === "publish" ? copy.publishing : copy.publish}
            </button>
          )}
          {status === "archived" || disabled ? null : (
            <button
              className="button button-secondary"
              type="button"
              onClick={archive}
              disabled={pending !== null || dirty || gallery.blocked}
              title={dirty ? copy.saveFirst : undefined}
            >
              {pending === "archive" ? copy.archiving : copy.archive}
            </button>
          )}
        </div>
        {dirty ? <p className="form-note">{copy.saveFirst}</p> : null}
      </form>
      {archived || disabled ? null : (
        <ProductCategoryDialog
          dialogRef={dialogRef}
          triggerRef={triggerRef}
          onCreated={addCategory}
          storeId={storeId}
          csrf={csrf}
          copy={categoryCopy}
          common={common}
          labels={labels}
          errors={errors}
        />
      )}
    </div>
  );
}

function snapshot(product: Product) {
  return {
    categoryId: product.categoryId,
    nameAr: product.nameAr,
    nameEn: product.nameEn,
    slug: product.slug,
    descriptionAr: product.descriptionAr,
    descriptionEn: product.descriptionEn,
    price: (product.priceMinor / 100).toFixed(2),
    stock: String(product.onHand),
    saleEnabled: product.saleEnabled,
    featuredOffer: product.featuredOffer,
  };
}
