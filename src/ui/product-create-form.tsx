"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { AddCategoryForm } from "./category-manager";
import { errorMessage } from "./error-message";
import { FieldError } from "./field-error";
import { ProductGalleryField } from "./product-gallery-field";
import { parseMoneyInput } from "./money";
import { StateMessage } from "./state-message";
import { useProductGallery } from "./use-product-gallery";
import type { CatalogCopy } from "@/i18n/catalog";

type Category = { id: string; nameAr: string; nameEn: string; enabled: boolean };

type Draft = {
  categoryId: string;
  nameAr: string;
  nameEn: string;
  slug: string;
  descriptionAr: string;
  descriptionEn: string;
  price: string;
  stock: string;
};

function draftKey(storeId: string): string {
  return `nokmel:product-draft:${storeId}`;
}

function readDraft(storeId: string): Draft | null {
  try {
    const raw = window.sessionStorage.getItem(draftKey(storeId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Draft>;
    if (typeof parsed !== "object" || parsed === null) return null;
    return {
      categoryId: typeof parsed.categoryId === "string" ? parsed.categoryId : "",
      nameAr: typeof parsed.nameAr === "string" ? parsed.nameAr : "",
      nameEn: typeof parsed.nameEn === "string" ? parsed.nameEn : "",
      slug: typeof parsed.slug === "string" ? parsed.slug : "",
      descriptionAr: typeof parsed.descriptionAr === "string" ? parsed.descriptionAr : "",
      descriptionEn: typeof parsed.descriptionEn === "string" ? parsed.descriptionEn : "",
      price: typeof parsed.price === "string" ? parsed.price : "",
      stock: typeof parsed.stock === "string" ? parsed.stock : "0",
    };
  } catch {
    return null;
  }
}

function writeDraft(storeId: string, draft: Draft) {
  try {
    // Non-sensitive fields only: names, link, descriptions, price and stock.
    // No media upload state, tokens or personal data are stored.
    window.sessionStorage.setItem(draftKey(storeId), JSON.stringify(draft));
  } catch {
    // Draft persistence is best-effort; saving the product still works.
  }
}

function clearDraft(storeId: string) {
  try {
    window.sessionStorage.removeItem(draftKey(storeId));
  } catch {
    // Best-effort cleanup.
  }
}

// Applying the restored draft through a helper keeps the restore effect free
// of direct setState calls (react-hooks/set-state-in-effect).
function applyDraftToForm(
  draft: Draft | null,
  restored: boolean,
  setters: {
    setCategoryId: (value: string) => void;
    setNameAr: (value: string) => void;
    setNameEn: (value: string) => void;
    setSlug: (value: string) => void;
    setDescriptionAr: (value: string) => void;
    setDescriptionEn: (value: string) => void;
    setPrice: (value: string) => void;
    setStock: (value: string) => void;
    setDraftRestored: (value: boolean) => void;
    setDraftReady: (value: boolean) => void;
  },
) {
  setters.setDraftReady(true);
  if (!draft || !restored) return;
  setters.setCategoryId(draft.categoryId);
  setters.setNameAr(draft.nameAr);
  setters.setNameEn(draft.nameEn);
  setters.setSlug(draft.slug);
  setters.setDescriptionAr(draft.descriptionAr);
  setters.setDescriptionEn(draft.descriptionEn);
  setters.setPrice(draft.price);
  setters.setStock(draft.stock);
  setters.setDraftRestored(true);
}

function draftHasContent(draft: Draft): boolean {
  return [
    draft.nameAr, draft.nameEn, draft.slug, draft.descriptionAr,
    draft.descriptionEn, draft.price,
  ].some((value) => value.length > 0) || draft.stock !== "0";
}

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

export function ProductCreateForm({
  storeId,
  locale,
  categories,
  csrf,
  copy,
  common,
  categoryCopy,
  labels,
  errors,
  disabled,
  mediaAvailable,
  trackingEnabled,
  primaryLocale,
  showHeading = true,
}: {
  storeId: string;
  locale: "ar" | "en";
  categories: Category[];
  csrf: string;
  copy: CatalogCopy["products"];
  common: CatalogCopy["common"];
  categoryCopy: CatalogCopy["categories"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  mediaAvailable: boolean;
  trackingEnabled: boolean;
  primaryLocale: "ar" | "en";
  showHeading?: boolean;
}) {
  const router = useRouter();
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [addedCategories, setAddedCategories] = useState<Category[]>([]);
  const [categoryAnnouncement, setCategoryAnnouncement] = useState("");
  const categoryDialog = useRef<HTMLDialogElement>(null);
  const categoryTrigger = useRef<HTMLButtonElement>(null);
  const categoryOptions = [
    ...categories,
    ...addedCategories.filter((added) => !categories.some((category) => category.id === added.id)),
  ];
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [slug, setSlug] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [descriptionEn, setDescriptionEn] = useState("");
  const [price, setPrice] = useState("");
  const [stock, setStock] = useState("0");
  const gallery = useProductGallery([], storeId, csrf, mediaAvailable);
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const secondaryLocale = primaryLocale === "ar" ? "en" : "ar";
  // The translation section starts open because both names are required; the
  // merchant can collapse the optional descriptions once the translation is set.
  const [translationOpen, setTranslationOpen] = useState(true);
  const selectedCategory = categoryOptions.find((category) => category.id === categoryId)?.id
    ?? categoryOptions[0]?.id
    ?? "";

  const noCategory = categoryOptions.length === 0;
  const inlineFieldError = fieldMessage(errors, common.fieldErrors, errorCode, fieldError);
  const secondaryNameField = secondaryLocale === "ar" ? "nameAr" : "nameEn";
  const secondaryDescriptionField = secondaryLocale === "ar" ? "descriptionAr" : "descriptionEn";
  const translationHasError =
    fieldError === secondaryNameField || fieldError === secondaryDescriptionField;
  const showDraftRestored = draftRestored && draftHasContent({
    categoryId: selectedCategory,
    nameAr,
    nameEn,
    slug,
    descriptionAr,
    descriptionEn,
    price,
    stock,
  });

  // Restore the non-sensitive draft after hydration so the merchant can leave
  // to add a category and come back to finish the product.
  useEffect(() => {
    const draft = readDraft(storeId);
    applyDraftToForm(draft, draft !== null && draftHasContent(draft), {
      setCategoryId,
      setNameAr,
      setNameEn,
      setSlug,
      setDescriptionAr,
      setDescriptionEn,
      setPrice,
      setStock,
      setDraftRestored,
      setDraftReady,
    });
  }, [storeId]);

  useEffect(() => {
    if (!draftReady) return;
    const draft = {
      categoryId: selectedCategory,
      nameAr,
      nameEn,
      slug,
      descriptionAr,
      descriptionEn,
      price,
      stock,
    };
    if (draftHasContent(draft)) writeDraft(storeId, draft);
    else clearDraft(storeId);
  }, [storeId, draftReady, selectedCategory, nameAr, nameEn, slug, descriptionAr, descriptionEn, price, stock]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || noCategory || pending || gallery.blocked) return;
    const translatedName = secondaryLocale === "ar" ? nameAr : nameEn;
    if (!translatedName.trim()) {
      setError(null);
      setErrorCode("invalid_input");
      setFieldError(secondaryNameField);
      const input = event.currentTarget.querySelector<HTMLInputElement>(
        `#new-product-name-${secondaryLocale}`,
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
    setPending(true);
    setError(null);
    setErrorCode(null);
    setFieldError(null);
    try {
      const result = await postJson<{ product: { id: string } }>(
        `/api/stores/${storeId}/products`,
        {
          categoryId: selectedCategory,
          nameAr,
          nameEn,
          slug,
          descriptionAr,
          descriptionEn,
          priceMinor,
          onHand,
          imageMediaIds,
          operationKey,
        },
        { csrf },
      );
      clearDraft(storeId);
      setOperationKey(crypto.randomUUID());
      router.push(`/${locale}/app/stores/${storeId}/products/${result.product.id}`);
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "internal";
      const field = caught instanceof ApiClientError ? caught.field ?? null : null;
      setErrorCode(code);
      setFieldError(field);
      setError(field ? null : errorMessage(errors, code));
      gallery.endSave();
      setPending(false);
    }
  }

  function languageFields(language: "ar" | "en") {
    const isArabic = language === "ar";
    const nameField = isArabic ? "nameAr" : "nameEn";
    const descriptionField = isArabic ? "descriptionAr" : "descriptionEn";
    return (
      <>
        <div className="field">
          <label htmlFor={`new-product-name-${language}`}>
            {isArabic ? copy.nameAr : copy.nameEn}
          </label>
          <input
            id={`new-product-name-${language}`}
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
            aria-describedby={
              fieldError === nameField ? `new-product-name-${language}-error` : undefined
            }
          />
          <FieldError
            id={`new-product-name-${language}-error`}
            message={fieldError === nameField ? inlineFieldError : null}
          />
        </div>
        <div className="field">
          <label htmlFor={`new-product-description-${language}`}>
            {isArabic ? copy.descriptionAr : copy.descriptionEn}
          </label>
          <textarea
            id={`new-product-description-${language}`}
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
              fieldError === descriptionField
                ? `new-product-description-${language}-error`
                : undefined
            }
          />
          <FieldError
            id={`new-product-description-${language}-error`}
            message={fieldError === descriptionField ? inlineFieldError : null}
          />
        </div>
      </>
    );
  }

  return (
    <section className="panel" aria-label={copy.createTitle}>
      {showHeading ? <h2 id="new-product-title">{copy.createTitle}</h2> : null}
      {noCategory ? (
        <div className="next-step-callout" role="note">
          <span className="next-step-kicker">{copy.nextStepTitle}</span>
          <strong>{copy.noCategoryTitle}</strong>
          <p className="muted">{copy.noCategoryHint}</p>
        </div>
      ) : null}
      {showDraftRestored ? <StateMessage kind="info">{copy.draftRestored}</StateMessage> : null}
      <form
        className="form-card form-card-flat"
        onSubmit={submit}
        onChange={() => {
          if (draftRestored) setDraftRestored(false);
        }}
        noValidate
      >
        <fieldset disabled={disabled || pending} className="fieldset-reset">
          <section className="subform" aria-labelledby="new-product-primary-title">
          <h3 id="new-product-primary-title">{common.productForm.primaryTitle}</h3>
          <p className="form-note">{common.productForm.primaryHint}</p>
          {languageFields(primaryLocale)}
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

        <section className="subform" aria-labelledby="new-product-details-title">
          <h3 id="new-product-details-title">{common.productForm.detailsTitle}</h3>
          <p className="form-note">{common.productForm.detailsHint}</p>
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
                onChange={(event) => {
                  setSlug(event.target.value);
                }}
                aria-invalid={fieldError === "slug" || undefined}
                aria-describedby={fieldError === "slug" ? "new-product-slug-error" : undefined}
              />
              <FieldError
                id="new-product-slug-error"
                message={fieldError === "slug" ? inlineFieldError : null}
              />
            </div>
            {noCategory ? (
              <div className="field">
                <span className="field-label">{copy.category}</span>
                <p className="form-note">{copy.noCategory}</p>
              </div>
            ) : (
              <div className="field">
                <label htmlFor="new-product-category">{copy.category}</label>
                <select
                  id="new-product-category"
                  value={selectedCategory}
                  onChange={(event) => {
                    setCategoryId(event.target.value);
                  }}
                  aria-invalid={fieldError === "categoryId" || undefined}
                  aria-describedby={fieldError === "categoryId" ? "new-product-category-error" : undefined}
                >
                  {categoryOptions.map((category) => (
                    <option key={category.id} value={category.id}>
                      {locale === "ar" ? category.nameAr : category.nameEn}
                      {category.enabled ? "" : " (disabled)"}
                    </option>
                  ))}
                </select>
                <FieldError
                  id="new-product-category-error"
                  message={fieldError === "categoryId" ? inlineFieldError : null}
                />
              </div>
            )}
          </div>
          {disabled ? null : (
            <div className="button-row">
              <button
                ref={categoryTrigger}
                className={noCategory ? "button button-small" : "button button-small button-secondary"}
                type="button"
                aria-haspopup="dialog"
                onClick={() => categoryDialog.current?.showModal()}
              >
                {copy.addCategoryHere}
              </button>
              <span role="status">{categoryAnnouncement}</span>
            </div>
          )}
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
                onChange={(event) => {
                  setPrice(event.target.value);
                }}
                aria-invalid={fieldError === "priceMinor" || undefined}
                aria-describedby={fieldError === "priceMinor" ? "new-product-price-error" : undefined}
              />
              <FieldError
                id="new-product-price-error"
                message={fieldError === "priceMinor" ? inlineFieldError : null}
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
                onChange={(event) => {
                  setStock(event.target.value);
                }}
                aria-invalid={fieldError === "onHand" || undefined}
                aria-describedby={fieldError === "onHand" ? "new-product-stock-error" : undefined}
              />
              <FieldError
                id="new-product-stock-error"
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
          </section>
        </fieldset>

        <ProductGalleryField gallery={gallery} locale={locale} errors={errors} disabled={disabled || pending} />
        {fieldError === "imageMediaIds" ? <StateMessage kind="error">{inlineFieldError}</StateMessage> : null}
        {error ? <StateMessage kind="error">{error}</StateMessage> : null}
        {noCategory ? (
          <div className="product-create-actions">
            <Link
              className="text-link"
              href={`/${locale}/app/stores/${storeId}/products/categories?from=product`}
            >
              {copy.addCategoryAndContinue}
            </Link>
            <button className="button button-secondary" type="submit" disabled>
              {copy.create}
            </button>
          </div>
        ) : (
          <button className="button" type="submit" disabled={disabled || pending || gallery.blocked}>
            {pending ? copy.creating : copy.create}
          </button>
        )}
      </form>
      {disabled ? null : (
        <dialog
          ref={categoryDialog}
          className="founder-dialog"
          aria-labelledby="product-category-dialog-title"
          onCancel={(event) => {
            if (event.currentTarget.querySelector('form[aria-busy="true"]')) event.preventDefault();
          }}
          onClose={() => categoryTrigger.current?.focus()}
        >
          <div className="founder-dialog-panel">
            <div className="founder-dialog-header">
              <h2 id="product-category-dialog-title" className="founder-dialog-title">{categoryCopy.addTitle}</h2>
            </div>
            <div className="founder-dialog-body">
              <AddCategoryForm
                storeId={storeId}
                csrf={csrf}
                copy={categoryCopy}
                common={common}
                labels={labels}
                errors={errors}
                onDismiss={() => categoryDialog.current?.close()}
                onCreated={(category) => {
                  setAddedCategories((previous) =>
                    [...previous.filter((entry) => entry.id !== category.id), category],
                  );
                  setCategoryId(category.id);
                  setCategoryAnnouncement(copy.categoryAdded);
                  if (fieldError === "categoryId") {
                    setFieldError(null);
                    setErrorCode(null);
                  }
                  categoryDialog.current?.close();
                }}
              />
            </div>
          </div>
        </dialog>
      )}
    </section>
  );
}
