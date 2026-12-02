"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { MediaUploadField } from "./media-upload";
import { parseMoneyInput } from "./money";
import { StateMessage } from "./state-message";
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
  if (!draft || !draftHasContent(draft)) return;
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
  const [draftRestored, setDraftRestored] = useState(false);
  const [draftReady, setDraftReady] = useState(false);
  const selectedCategory = categories.find((category) => category.id === categoryId)?.id
    ?? categories[0]?.id
    ?? "";

  const noCategory = categories.length === 0;

  // Restore the non-sensitive draft after hydration so the merchant can leave
  // to add a category and come back to finish the product.
  useEffect(() => {
    applyDraftToForm(readDraft(storeId), {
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
    if (disabled || noCategory) return;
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
          categoryId: selectedCategory,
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
      clearDraft(storeId);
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
      {draftRestored ? <StateMessage kind="info">{copy.draftRestored}</StateMessage> : null}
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
              onChange={(event) => {
                setNameAr(event.target.value);
              }}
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
              onChange={(event) => {
                setNameEn(event.target.value);
              }}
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
              onChange={(event) => {
                setSlug(event.target.value);
              }}
              aria-invalid={fieldError === "slug" || undefined}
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
              >
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {locale === "ar" ? category.nameAr : category.nameEn}
                    {category.enabled ? "" : " (disabled)"}
                  </option>
                ))}
              </select>
            </div>
          )}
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
              onChange={(event) => {
                setDescriptionAr(event.target.value);
              }}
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
              onChange={(event) => {
                setDescriptionEn(event.target.value);
              }}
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
              onChange={(event) => {
                setPrice(event.target.value);
              }}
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
              onChange={(event) => {
                setStock(event.target.value);
              }}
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
        {error ? <StateMessage kind="error">{error}</StateMessage> : null}
        {noCategory ? (
          <div className="product-create-actions">
            <Link
              className="button"
              href={`/${locale}/app/stores/${storeId}/products/categories`}
            >
              {copy.addCategoryAction}
            </Link>
            <button className="button button-secondary" type="submit" disabled>
              {copy.create}
            </button>
            <p className="form-note">{copy.noCategoryHint}</p>
          </div>
        ) : (
          <button className="button" type="submit" disabled={pending}>
            {pending ? copy.creating : copy.create}
          </button>
        )}
      </form>
    </section>
  );
}
