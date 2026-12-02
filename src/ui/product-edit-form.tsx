"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { MediaUploadField } from "./media-upload";
import { parseMoneyInput } from "./money";
import type { CatalogCopy } from "@/i18n/catalog";

type Category = { id: string; nameAr: string; nameEn: string; enabled: boolean };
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
  const [imageMediaId, setImageMediaId] = useState<string | null>(product.imageMediaId);
  const [imageChanged, setImageChanged] = useState(false);
  const [revision, setRevision] = useState(product.revision);
  const [status, setStatus] = useState(product.status);
  const [saved, setSaved] = useState(() => snapshot(product));
  const [pending, setPending] = useState<"save" | "publish" | "archive" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const current = { categoryId, nameAr, nameEn, slug, descriptionAr, descriptionEn, price, stock, saleEnabled, featuredOffer };
  const dirty = imageChanged || JSON.stringify(current) !== JSON.stringify(saved);
  const archived = status === "archived";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || archived) return;
    const priceMinor = parseMoneyInput(price);
    const onHand = Number(stock);
    if (priceMinor === null || !Number.isInteger(onHand) || onHand < 0) {
      setError(errorMessage(errors, "invalid_input"));
      setFieldError(priceMinor === null ? "priceMinor" : "onHand");
      return;
    }
    setPending("save");
    setError(null);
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
      if (imageChanged) body.imageMediaId = imageMediaId;
      const result = await postJson<{ product: { revision: number; imageMediaId: string | null } }>(
        `/api/stores/${storeId}/products/${product.id}`,
        body,
        { csrf },
      );
      setRevision(result.product.revision);
      setImageMediaId(result.product.imageMediaId);
      setImageChanged(false);
      setSaved(current);
      setNotice(copy.saved);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
    } finally {
      setPending(null);
    }
  }

  async function publish() {
    if (disabled || dirty) {
      setError(dirty ? copy.saveFirst : errorMessage(errors, "forbidden"));
      return;
    }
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
      setPending(null);
    }
  }

  async function archive() {
    if (disabled || dirty) {
      setError(dirty ? copy.saveFirst : errorMessage(errors, "forbidden"));
      return;
    }
    if (!window.confirm(copy.confirmArchive)) return;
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
        <span className={`badge badge-${status}`}>{labels.productStatus[status]}</span>
      </div>
      <p className="muted">{copy.revision}: {revision}</p>
      {status === "archived" ? <p className="form-notice">{copy.archivedHint}</p> : null}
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
              />
            </div>
            <div className="field">
              <label htmlFor="product-category">{copy.category}</label>
              <select
                id="product-category"
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {locale === "ar" ? category.nameAr : category.nameEn}
                    {category.enabled ? "" : locale === "ar" ? " (معطّل)" : " (disabled)"}
                  </option>
                ))}
              </select>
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
          <MediaUploadField
            storeId={storeId}
            kind="product_image"
            currentMediaId={imageMediaId}
            onUploaded={(mediaId) => {
              setImageMediaId(mediaId);
              setImageChanged(true);
            }}
            copy={common}
            errors={errors}
            csrf={csrf}
            label={copy.image}
            hint={common.upload}
            disabled={disabled || archived || pending !== null}
          />
          {imageMediaId ? (
            <button
              className="button button-secondary"
              type="button"
              onClick={() => {
                setImageMediaId(null);
                setImageChanged(true);
              }}
              disabled={disabled || archived || pending !== null}
            >
              {copy.removeImage}
            </button>
          ) : null}
        </fieldset>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        {notice ? <p className="form-success" role="status">{notice}</p> : null}
        <div className="inline-action">
          {archived || disabled ? null : (
            <button className="button" type="submit" disabled={pending !== null}>
              {pending === "save" ? common.saving : copy.save}
            </button>
          )}
          {status === "published" || disabled ? null : (
            <button
              className="button button-secondary"
              type="button"
              onClick={publish}
              disabled={pending !== null || dirty}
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
              disabled={pending !== null || dirty}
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
