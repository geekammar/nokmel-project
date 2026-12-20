"use client";

import { localizedCategoryName } from "@/shared/category-name";
import { useMerchantOnline } from "./merchant-online";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { FieldError } from "./field-error";
import {
  ProductCategoryDialog,
  useProductCategoryDialog,
  type ProductCategory,
} from "./product-category-dialog";
import { ProductGalleryField } from "./product-gallery-field";
import { changeProductContentLanguage, hasSeparateDescriptionLanguage } from "./product-content-language";
import { productEditFailure, productEditReceipt, startProductEditOperation, type ProductEditOperation } from "./product-edit-operation";
import { parseMoneyInput, parseStockInput } from "./money";
import { ProductStatusBadge } from "./product-status";
import { useProductGallery } from "./use-product-gallery";
import type { CatalogCopy } from "@/i18n/catalog";
import type { Locale } from "@/i18n/locale";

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
  return code ? (errors[code] ?? errors.invalid_input) : errors.invalid_input;
}

type EditAttempt = {
  operation: ProductEditOperation;
  snapshot?: ReturnType<typeof snapshot>;
  cleanPublishOnHand?: number;
};

type Product = {
  id: string;
  categoryId: string;
  name?: string | null;
  description?: string | null;
  nameLocale?: "ar" | "en" | null;
  descriptionLocale?: "ar" | "en" | null;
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
  currency,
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
  currency: "EGP";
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
  const online = useMerchantOnline();
  const [categoryId, setCategoryId] = useState(product.categoryId);
  const editableName = product.name != null && product.nameLocale != null;
  const editableDescription =
    product.descriptionLocale != null || (editableName && !product.descriptionAr && !product.descriptionEn);
  const [name, setName] = useState(product.name ?? "");
  const [description, setDescription] = useState(product.description ?? "");
  const [nameLocale, setNameLocale] = useState(product.nameLocale ?? primaryLocale);
  const [descriptionLocale, setDescriptionLocale] = useState(
    product.descriptionLocale ?? product.nameLocale ?? primaryLocale,
  );
  const [slug, setSlug] = useState(product.slug);
  const [price, setPrice] = useState((product.priceMinor / 100).toFixed(2));
  const [saleEnabled, setSaleEnabled] = useState(product.saleEnabled);
  const [featuredOffer, setFeaturedOffer] = useState(product.featuredOffer);
  const [stock, setStock] = useState(String(product.onHand));
  const gallery = useProductGallery(product.imageMediaIds, storeId, csrf, mediaAvailable);
  const [savedImages, setSavedImages] = useState(product.imageMediaIds);
  const [revision, setRevision] = useState(product.revision);
  const [status, setStatus] = useState(product.status);
  const [saved, setSaved] = useState(() => snapshot(product, primaryLocale));
  const [pending, setPending] = useState<"save" | "publish" | "archive" | null>(null);
  const [recovery, setRecovery] = useState<{ kind: "unknown"; attempt: EditAttempt } | { kind: "review" } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const {
    dialogRef,
    triggerRef,
    options: categoryOptions,
    hasAddedCategory,
    addCategory,
  } = useProductCategoryDialog(categories, (id) => {
    setCategoryId(id);
    if (fieldError === "categoryId") {
      setFieldError(null);
      setErrorCode(null);
    }
  });
  const [advancedOpen, setAdvancedOpen] = useState(false);
  // Legacy fields retain their existing locks. A shared control is available
  // only when this form is already allowed to author both original fields.
  const canShareContentLanguage = editableName && editableDescription;
  const authoredText = { description, nameLocale, descriptionLocale };
  const separateDescriptionLanguage = canShareContentLanguage && hasSeparateDescriptionLanguage(authoredText);
  const descriptionLanguageDetails = useRef<HTMLDetailsElement>(null);
  const currencyName = new Intl.DisplayNames(locale, { type: "currency" }).of(currency);
  const otherContentLanguage = nameLocale === "ar" ? "en" : "ar";
  const advancedHasError = ["description", "descriptionLocale", "slug", "categoryId"].includes(fieldError ?? "");
  useEffect(() => {
    if ((separateDescriptionLanguage || fieldError === "descriptionLocale") && descriptionLanguageDetails.current) {
      descriptionLanguageDetails.current.open = true;
    }
  }, [separateDescriptionLanguage, fieldError]);

  function setContentLanguage(next: Locale) {
    if (!editableName) return;
    if (canShareContentLanguage) {
      const languages = changeProductContentLanguage(authoredText, next);
      setNameLocale(languages.nameLocale);
      setDescriptionLocale(languages.descriptionLocale);
    } else {
      setNameLocale(next);
    }
    if (fieldError === "nameLocale" || (canShareContentLanguage && fieldError === "descriptionLocale")) {
      setFieldError(null);
      setErrorCode(null);
    }
  }

  function setDescriptionLanguage(next: Locale | "") {
    if (!editableDescription || (!next && !canShareContentLanguage)) return;
    setDescriptionLocale(next || nameLocale);
    if (fieldError === "descriptionLocale") {
      setFieldError(null);
      setErrorCode(null);
    }
    if (!next && descriptionLanguageDetails.current) {
      descriptionLanguageDetails.current.open = false;
      descriptionLanguageDetails.current.querySelector("summary")?.focus();
    }
  }

  const current = {
    categoryId,
    name,
    description,
    nameLocale,
    descriptionLocale,
    slug,
    price,
    stock,
    saleEnabled,
    featuredOffer,
  };
  const dirty =
    gallery.imageIds.join(",") !== savedImages.join(",") || JSON.stringify(current) !== JSON.stringify(saved);
  const archived = status === "archived";
  const productApi = `/api/stores/${storeId}/products/${product.id}`;
  const inlineFieldError = fieldMessage(errors, common.fieldErrors, errorCode, fieldError);
  async function submitAttempt(attempt: EditAttempt, retrying = false) {
    const { action } = attempt.operation;
    setPending(action);
    setError(null);
    setErrorCode(null);
    setFieldError(null);
    setNotice(null);
    const path = action === "save" ? productApi : `${productApi}/${action}`;
    try {
      const result = await postJson<{ product: Pick<Product, "id" | "revision" | "status" | "imageMediaIds" | "onHand"> }>(
        path, attempt.operation.payload, { csrf, timeoutMs: 25_000 },
      );
      const receipt = productEditReceipt(attempt.operation, product.id, result?.product, attempt.cleanPublishOnHand);
      if (receipt === "unknown") {
        setRecovery({ kind: "unknown", attempt });
        return;
      }
      if (receipt === "review") {
        setRecovery({ kind: "review" });
        return;
      }
      setRecovery(null);
      setRevision(result.product.revision);
      setStatus(result.product.status);
      if (attempt.snapshot) {
        setSavedImages(result.product.imageMediaIds);
        setSaved(attempt.snapshot);
      }
      setNotice(action === "save" ? copy.saved : action === "publish" ? copy.publishedNotice : copy.archivedNotice);
      router.refresh();
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "internal";
      const resolution = productEditFailure(code, retrying);
      if (resolution === "unknown") {
        setRecovery({ kind: "unknown", attempt });
      } else if (resolution === "review") {
        setRecovery({ kind: "review" });
        if (code !== "stale_revision" && code !== "conflict") setError(errorMessage(errors, code));
      } else {
        const field = action === "save" && caught instanceof ApiClientError ? (caught.field ?? null) : null;
        setErrorCode(code);
        setFieldError(field);
        setError(field ? null : errorMessage(errors, code));
      }
    } finally {
      gallery.endSave();
      setPending(null);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || archived || pending || recovery || gallery.blocked) return;
    if (editableName && !name.trim()) {
      setFieldError("name");
      setErrorCode("invalid_input");
      setError(null);
      event.currentTarget.querySelector<HTMLInputElement>("#product-name")?.focus();
      return;
    }
    const priceMinor = parseMoneyInput(price);
    const onHand = parseStockInput(stock);
    if (!priceMinor || (trackingEnabled && onHand === null)) {
      setError(null);
      setErrorCode("invalid_input");
      setFieldError(!priceMinor ? "priceMinor" : "onHand");
      return;
    }
    const imageMediaIds = gallery.beginSave();
    if (!imageMediaIds) return;
    await submitAttempt({
      operation: startProductEditOperation("save", revision, crypto.randomUUID(), {
        categoryId,
        ...(editableName && { name, nameLocale }),
        ...(editableDescription && { description, descriptionLocale }),
        slug,
        priceMinor,
        ...(trackingEnabled && onHand !== null && { onHand }),
        saleEnabled,
        featuredOffer,
      }, imageMediaIds.join(",") !== savedImages.join(",") ? imageMediaIds : undefined),
      snapshot: current,
    });
  }

  async function changeVisibility(action: "publish" | "archive") {
    if (!online || pending || recovery || gallery.blocked) return;
    if (disabled || dirty) {
      setError(dirty ? copy.saveFirst : errorMessage(errors, "forbidden"));
      return;
    }
    if (action === "archive" && !window.confirm(copy.confirmArchive)) return;
    const images = gallery.beginSave();
    if (!images) return;
    if (images.join(",") !== savedImages.join(",")) {
      gallery.endSave();
      setError(copy.saveFirst);
      return;
    }
    await submitAttempt({
      operation: startProductEditOperation(action, revision, crypto.randomUUID()),
      cleanPublishOnHand: action === "publish" && trackingEnabled ? parseStockInput(stock) ?? undefined : undefined,
    });
  }

  function retrySameOperation() {
    if (!online || disabled || pending || recovery?.kind !== "unknown" || !gallery.beginSave()) return;
    void submitAttempt(recovery.attempt, true);
  }

  const f = common.productForm;
  const oldContent = (ar: string, en: string) => (
    <div className="form-note">
      <p>{f.oldContent}</p>
      {ar && (
        <p lang="ar" dir="auto">
          {ar}
        </p>
      )}
      {en && en !== ar && (
        <p lang="en" dir="auto">
          {en}
        </p>
      )}
    </div>
  );
  const languageOptions = (
    <>
      <option value="ar">{labels.locale.ar}</option>
      <option value="en">{labels.locale.en}</option>
    </>
  );
  const descriptionLanguageField = (
    <div className={canShareContentLanguage ? "field advanced-options-body" : "field"}>
      <label htmlFor="product-description-locale">{f.descriptionLocale}</label>
      <select
        id="product-description-locale"
        value={canShareContentLanguage && !separateDescriptionLanguage ? nameLocale : descriptionLocale}
        onChange={(e) => {
          const next = e.target.value as Locale;
          setDescriptionLanguage(canShareContentLanguage && next === nameLocale ? "" : next);
        }}
        aria-invalid={fieldError === "descriptionLocale" || undefined}
        aria-describedby={fieldError === "descriptionLocale" ? "product-description-locale-error" : undefined}
      >
        {canShareContentLanguage ? (
          <>
            <option value={nameLocale}>{f.sameAsName}</option>
            <option value={otherContentLanguage}>{labels.locale[otherContentLanguage]}</option>
          </>
        ) : languageOptions}
      </select>
      <FieldError id="product-description-locale-error"
        message={fieldError === "descriptionLocale" ? inlineFieldError : null} />
    </div>
  );
  return (
    <div className="panel product-edit">
      <div className="section-heading-inline">
        <div>
          <h2>{copy.title}</h2>
          <p className="muted">{copy.description}</p>
        </div>
        <ProductStatusBadge status={status} labels={labels} />
      </div>
      <p className="muted">
        {copy.revision}: {revision}
      </p>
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
        <fieldset disabled={disabled || archived || pending !== null || recovery !== null} className="fieldset-reset">
          <div className="field">
            {editableName ? (
              <>
                <label htmlFor="product-name">{f.name}</label>
                <input
                  id="product-name"
                  dir="auto"
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={fieldError === "name" || undefined}
                  aria-describedby={fieldError === "name" ? "product-name-error" : undefined}
                />
                <FieldError
                  id="product-name-error"
                  message={fieldError === "name" ? inlineFieldError : null}
                />
              </>
            ) : (
              oldContent(product.nameAr, product.nameEn)
            )}
          </div>
          {editableName && (
            <div className="field">
              <label htmlFor="product-name-locale">
                {canShareContentLanguage && !separateDescriptionLanguage ? f.contentLocale : f.nameLocale}
              </label>
              <select
                id="product-name-locale"
                value={nameLocale}
                onChange={(e) => setContentLanguage(e.target.value as Locale)}
                aria-invalid={fieldError === "nameLocale" || undefined}
                aria-describedby={fieldError === "nameLocale" ? "product-name-locale-error" : undefined}
              >
                {languageOptions}
              </select>
              <FieldError id="product-name-locale-error"
                message={fieldError === "nameLocale" ? inlineFieldError : null} />
            </div>
          )}
          <div className="field-row">
            <div className="field">
              <label htmlFor="product-price">{copy.price} (<bdi>{currencyName}</bdi>)</label>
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
            {trackingEnabled && (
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
            )}
          </div>
          <details
            className="advanced-options"
            key={advancedHasError ? "invalid" : "additional"}
            open={advancedHasError || undefined}
          >
            <summary>{f.detailsTitle}</summary>
            <div className="advanced-options-body">
              <div className="field">
                {editableDescription ? (
                  <>
                    <label htmlFor="product-description">{f.description}</label>
                    <textarea
                      id="product-description"
                      dir="auto"
                      rows={3}
                      maxLength={1000}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      aria-invalid={fieldError === "description" || undefined}
                      aria-describedby={
                        fieldError === "description" ? "product-description-error" : undefined
                      }
                    />
                    <FieldError
                      id="product-description-error"
                      message={fieldError === "description" ? inlineFieldError : null}
                    />
                  </>
                ) : (
                  oldContent(product.descriptionAr, product.descriptionEn)
                )}
                {editableDescription && (description.trim() || fieldError === "descriptionLocale") ? (
                  canShareContentLanguage ? (
                    <details id="product-description-language" className="advanced-options" ref={descriptionLanguageDetails}>
                      <summary>
                        {separateDescriptionLanguage
                          ? `${f.descriptionLocale}: ${labels.locale[descriptionLocale]}`
                          : f.descriptionLanguageOptions}
                      </summary>
                      {descriptionLanguageField}
                    </details>
                  ) : descriptionLanguageField
                ) : null}
              </div>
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
                    aria-describedby={fieldError === "slug" ? "product-link-hint product-slug-error" : "product-link-hint"}
                  />
                  <p id="product-link-hint" className="muted">{copy.linkChangeHint}</p>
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
                        {localizedCategoryName(category.nameAr, category.nameEn, locale)}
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
          disabled={!online || disabled || archived || pending !== null || recovery !== null}
        />
        <FieldError
          id="product-gallery-error"
          message={fieldError === "imageMediaIds" ? inlineFieldError : null}
        />
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="form-success" role="status">
            {notice}
          </p>
        ) : null}
        {recovery ? (
          <section className="form-notice" aria-labelledby="product-recovery-title">
            <p id="product-recovery-title" role="status">
              {recovery.kind === "unknown" ? copy.operationUnknown : copy.operationReview}
            </p>
            <div className="inline-action">
              {recovery.kind === "unknown" ? (
                <button className="button" type="button" disabled={!online || disabled || pending !== null}
                  onClick={retrySameOperation}>
                  {pending ? common.saving : copy.retryOperation}
                </button>
              ) : null}
              <a className="button button-secondary" href={`/${locale}/app/stores/${storeId}/products/${product.id}`}
                target="_blank" rel="noopener">
                {copy.reviewOperation}
              </a>
            </div>
          </section>
        ) : null}
        {!recovery ? <div className="inline-action">
          {archived || disabled ? null : (
            <button className="button" type="submit" disabled={!online || pending !== null || gallery.blocked}>
              {pending === "save" ? common.saving : copy.save}
            </button>
          )}
          {status === "published" || disabled ? null : (
            <button
              className="button button-secondary"
              type="button"
              onClick={() => void changeVisibility("publish")}
              disabled={!online || pending !== null || dirty || gallery.blocked}
              title={dirty ? copy.saveFirst : undefined}
            >
              {pending === "publish" ? copy.publishing : copy.publish}
            </button>
          )}
          {status === "archived" || disabled ? null : (
            <button
              className="button button-secondary"
              type="button"
              onClick={() => void changeVisibility("archive")}
              disabled={!online || pending !== null || dirty || gallery.blocked}
              title={dirty ? copy.saveFirst : undefined}
            >
              {pending === "archive" ? copy.archiving : copy.archive}
            </button>
          )}
        </div> : null}
        {dirty && !recovery ? <p className="form-note">{copy.saveFirst}</p> : null}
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

function snapshot(product: Product, primaryLocale: "ar" | "en") {
  return {
    categoryId: product.categoryId,
    name: product.name ?? "",
    description: product.description ?? "",
    nameLocale: product.nameLocale ?? primaryLocale,
    descriptionLocale: product.descriptionLocale ?? product.nameLocale ?? primaryLocale,
    slug: product.slug,
    price: (product.priceMinor / 100).toFixed(2),
    stock: String(product.onHand),
    saleEnabled: product.saleEnabled,
    featuredOffer: product.featuredOffer,
  };
}
