"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import Link from "next/link";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { FieldError } from "./field-error";
import { ProductGalleryField } from "./product-gallery-field";
import { parseMoneyInput } from "./money";
import { ProductStatusBadge } from "./product-status";
import { useProductGallery } from "./use-product-gallery";
import type { CatalogCopy } from "@/i18n/catalog";

type Category = { id: string; nameAr: string; nameEn: string; enabled: boolean };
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
  labels,
  errors,
  disabled,
  mediaAvailable,
}: {
  storeId: string;
  locale: "ar" | "en";
  product: Product;
  categories: Category[];
  csrf: string;
  copy: CatalogCopy["product"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  mediaAvailable: boolean;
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

  const current = { categoryId, nameAr, nameEn, slug, descriptionAr, descriptionEn, price, stock, saleEnabled, featuredOffer };
  const dirty = gallery.imageIds.join(",") !== savedImages.join(",") || JSON.stringify(current) !== JSON.stringify(saved);
  const archived = status === "archived";
  const inlineFieldError = fieldMessage(errors, common.fieldErrors, errorCode, fieldError);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || archived || pending || gallery.blocked) return;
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
          <div className="field-row">
            <div className="field">
              <label htmlFor="product-name-ar">{copy.nameAr}</label>
              <input
                id="product-name-ar"
                lang="ar"
                dir="rtl"
                maxLength={80}
                required
                value={nameAr}
                onChange={(event) => setNameAr(event.target.value)}
                aria-invalid={fieldError === "nameAr" || undefined}
                aria-describedby={fieldError === "nameAr" ? "product-name-ar-error" : undefined}
              />
              <FieldError
                id="product-name-ar-error"
                message={fieldError === "nameAr" ? inlineFieldError : null}
              />
            </div>
            <div className="field">
              <label htmlFor="product-name-en">{copy.nameEn}</label>
              <input
                id="product-name-en"
                lang="en"
                dir="ltr"
                maxLength={80}
                required
                value={nameEn}
                onChange={(event) => setNameEn(event.target.value)}
                aria-invalid={fieldError === "nameEn" || undefined}
                aria-describedby={fieldError === "nameEn" ? "product-name-en-error" : undefined}
              />
              <FieldError
                id="product-name-en-error"
                message={fieldError === "nameEn" ? inlineFieldError : null}
              />
            </div>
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
                {categories.map((category) => (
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
          <div className="field-row">
            <div className="field">
              <label htmlFor="product-description-ar">{copy.descriptionAr}</label>
              <textarea
                id="product-description-ar"
                lang="ar"
                dir="rtl"
                rows={3}
                maxLength={1000}
                value={descriptionAr}
                onChange={(event) => setDescriptionAr(event.target.value)}
                aria-invalid={fieldError === "descriptionAr" || undefined}
                aria-describedby={fieldError === "descriptionAr" ? "product-description-ar-error" : undefined}
              />
              <FieldError
                id="product-description-ar-error"
                message={fieldError === "descriptionAr" ? inlineFieldError : null}
              />
            </div>
            <div className="field">
              <label htmlFor="product-description-en">{copy.descriptionEn}</label>
              <textarea
                id="product-description-en"
                lang="en"
                dir="ltr"
                rows={3}
                maxLength={1000}
                value={descriptionEn}
                onChange={(event) => setDescriptionEn(event.target.value)}
                aria-invalid={fieldError === "descriptionEn" || undefined}
                aria-describedby={fieldError === "descriptionEn" ? "product-description-en-error" : undefined}
              />
              <FieldError
                id="product-description-en-error"
                message={fieldError === "descriptionEn" ? inlineFieldError : null}
              />
            </div>
          </div>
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
          <fieldset className="storefront-menu-settings">
            <legend>{locale === "ar" ? "ظهور المنتج وبيعه" : "Visibility and sale"}</legend>
            <label className="storefront-menu-option">
              <input type="checkbox" checked={saleEnabled} onChange={(event) => setSaleEnabled(event.target.checked)} />
              {locale === "ar" ? "متاح للبيع" : "Available for sale"}
            </label>
            <label className="storefront-menu-option">
              <input type="checkbox" checked={featuredOffer} onChange={(event) => setFeaturedOffer(event.target.checked)} />
              {locale === "ar" ? "أبرز المنتج في العروض" : "Feature in Offers"}
            </label>
            <p className="form-note">{locale === "ar" ? "الإبراز لا يغيّر سعر المنتج." : "Featuring a product keeps its current price."}</p>
          </fieldset>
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
