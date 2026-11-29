"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { MediaUploadField } from "./media-upload";
import { parseMoneyInput } from "./money";
import type { CatalogCopy } from "@/i18n/catalog";

type Category = { id: string; nameAr: string; nameEn: string; enabled: boolean };

export function ProductCreateForm({
  storeId,
  locale,
  categories,
  csrf,
  copy,
  common,
  errors,
  disabled,
}: {
  storeId: string;
  locale: "ar" | "en";
  categories: Category[];
  csrf: string;
  copy: CatalogCopy["products"];
  common: CatalogCopy["common"];
  errors: Record<string, string>;
  disabled: boolean;
}) {
  const router = useRouter();
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [slug, setSlug] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [descriptionEn, setDescriptionEn] = useState("");
  const [price, setPrice] = useState("");
  const [stock, setStock] = useState("0");
  const [imageMediaId, setImageMediaId] = useState<string | null>(null);
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const priceMinor = parseMoneyInput(price);
    const onHand = Number(stock);
    if (priceMinor === null || !Number.isInteger(onHand) || onHand < 0) {
      setError(errorMessage(errors, "invalid_input"));
      setFieldError(priceMinor === null ? "priceMinor" : "onHand");
      return;
    }
    setPending(true);
    setError(null);
    setFieldError(null);
    try {
      const result = await postJson<{ product: { id: string } }>(
        `/api/stores/${storeId}/products`,
        {
          categoryId,
          nameAr,
          nameEn,
          slug,
          descriptionAr,
          descriptionEn,
          priceMinor,
          onHand,
          imageMediaId,
          operationKey,
        },
        { csrf },
      );
      setOperationKey(crypto.randomUUID());
      router.push(`/${locale}/app/stores/${storeId}/products/${result.product.id}`);
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
      setPending(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="new-product-title">
      <h2 id="new-product-title">{copy.createTitle}</h2>
      {categories.length === 0 ? (
        <p className="muted">{copy.noCategory}</p>
      ) : (
        <form className="form-card form-card-flat" onSubmit={submit} noValidate>
          <div className="field-row">
            <div className="field">
              <label htmlFor="new-product-name-ar">{copy.nameAr}</label>
              <input
                id="new-product-name-ar"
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
              <label htmlFor="new-product-name-en">{copy.nameEn}</label>
              <input
                id="new-product-name-en"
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
              <label htmlFor="new-product-slug">{copy.slug}</label>
              <input
                id="new-product-slug"
                dir="ltr"
                maxLength={64}
                required
                placeholder="classic-tea"
                value={slug}
                onChange={(event) => setSlug(event.target.value)}
                aria-invalid={fieldError === "slug" || undefined}
              />
            </div>
            <div className="field">
              <label htmlFor="new-product-category">{copy.category}</label>
              <select
                id="new-product-category"
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
              >
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {locale === "ar" ? category.nameAr : category.nameEn}
                    {category.enabled ? "" : " (disabled)"}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="new-product-description-ar">{copy.descriptionAr}</label>
              <textarea
                id="new-product-description-ar"
                lang="ar"
                dir="rtl"
                rows={3}
                maxLength={1000}
                value={descriptionAr}
                onChange={(event) => setDescriptionAr(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="new-product-description-en">{copy.descriptionEn}</label>
              <textarea
                id="new-product-description-en"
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
              <label htmlFor="new-product-price">{copy.price}</label>
              <input
                id="new-product-price"
                inputMode="decimal"
                dir="ltr"
                required
                placeholder="120.00"
                value={price}
                onChange={(event) => setPrice(event.target.value)}
                aria-invalid={fieldError === "priceMinor" || undefined}
              />
            </div>
            <div className="field">
              <label htmlFor="new-product-stock">{copy.stock}</label>
              <input
                id="new-product-stock"
                inputMode="numeric"
                dir="ltr"
                required
                value={stock}
                onChange={(event) => setStock(event.target.value)}
                aria-invalid={fieldError === "onHand" || undefined}
              />
            </div>
          </div>
          <MediaUploadField
            storeId={storeId}
            kind="product_image"
            currentMediaId={imageMediaId}
            onUploaded={setImageMediaId}
            copy={common}
            errors={errors}
            csrf={csrf}
            label={copy.image}
            hint={common.upload}
            disabled={disabled || pending}
          />
          {error ? <p className="form-error" role="alert">{error}</p> : null}
          <button className="button" type="submit" disabled={pending}>
            {pending ? copy.creating : copy.create}
          </button>
        </form>
      )}
    </section>
  );
}
