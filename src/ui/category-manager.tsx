"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import type { CatalogCopy } from "@/i18n/catalog";

type Category = {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  enabled: boolean;
  revision: number;
};

export function CategoryManager({
  storeId,
  categories,
  csrf,
  copy,
  common,
  labels,
  errors,
  disabled,
}: {
  storeId: string;
  categories: Category[];
  csrf: string;
  copy: CatalogCopy["categories"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
}) {
  return (
    <section className="panel" aria-labelledby="categories-title">
      {categories.length === 0 ? <p className="muted">{copy.noCategories}</p> : (
        <ul className="entity-list">
          {categories.map((category) => (
            <CategoryRow
              key={category.id}
              category={category}
              storeId={storeId}
              csrf={csrf}
              copy={copy}
              common={common}
              labels={labels}
              errors={errors}
              disabled={disabled}
            />
          ))}
        </ul>
      )}
      {disabled ? null : (
        <AddCategoryForm
          storeId={storeId}
          csrf={csrf}
          copy={copy}
          common={common}
          labels={labels}
          errors={errors}
        />
      )}
    </section>
  );
}

function CategoryRow({
  category,
  storeId,
  csrf,
  copy,
  common,
  labels,
  errors,
  disabled,
}: {
  category: Category;
  storeId: string;
  csrf: string;
  copy: CatalogCopy["categories"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(category.enabled);
  const [revision, setRevision] = useState(category.revision);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function toggle() {
    setPending(true);
    setError(null);
    setStatus(null);
    try {
      const result = await postJson<{ category: { enabled: boolean; revision: number } }>(
        `/api/stores/${storeId}/categories/${category.id}`,
        {
          slug: category.slug,
          nameAr: category.nameAr,
          nameEn: category.nameEn,
          enabled: !enabled,
          expectedRevision: revision,
          operationKey: crypto.randomUUID(),
        },
        { csrf },
      );
      setEnabled(result.category.enabled);
      setRevision(result.category.revision);
      setStatus(copy.statusChanged);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
    }
  }

  return (
    <li>
      <div>
        <span className="entity-title" lang="ar">{category.nameAr}</span>
        <span className="entity-title" lang="en" dir="ltr">{category.nameEn}</span>
        <span className="muted" dir="ltr">/{category.slug}</span>
      </div>
      <div className="inline-action">
        <span className={`badge ${enabled ? "badge-active" : ""}`}>
          {enabled ? labels.enabled : labels.disabled}
        </span>
        {disabled ? null : (
          <button className="button button-small button-secondary" type="button" onClick={toggle} disabled={pending}>
            {pending ? common.saving : enabled ? copy.disable : copy.enable}
          </button>
        )}
        {error ? <span className="inline-error" role="alert">{error}</span> : null}
        {status ? <span className="inline-status" role="status">{status}</span> : null}
      </div>
    </li>
  );
}

export function AddCategoryForm({
  storeId,
  csrf,
  copy,
  common,
  labels,
  errors,
  onCreated,
  onDismiss,
}: {
  storeId: string;
  csrf: string;
  copy: CatalogCopy["categories"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  onCreated?: (category: Category) => void;
  onDismiss?: () => void;
}) {
  const router = useRouter();
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [slug, setSlug] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    setFieldError(null);
    try {
      const result = await postJson<{ category: Category }>(
        `/api/stores/${storeId}/categories`,
        { nameAr, nameEn, slug, enabled, operationKey },
        { csrf },
      );
      setNameAr("");
      setNameEn("");
      setSlug("");
      setEnabled(true);
      setOperationKey(crypto.randomUUID());
      if (onCreated) onCreated(result.category);
      else router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="subform" onSubmit={submit} noValidate aria-busy={pending}>
      {onCreated ? null : <h3>{copy.addTitle}</h3>}
      <div className="field-row">
        <div className="field">
          <label htmlFor="new-category-ar">{copy.nameAr}</label>
          <input
            id="new-category-ar"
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
          <label htmlFor="new-category-en">{copy.nameEn}</label>
          <input
            id="new-category-en"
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
      <div className="field">
        <label htmlFor="new-category-slug">{copy.slug}</label>
        <input
          id="new-category-slug"
          dir="ltr"
          maxLength={64}
          required
          placeholder="drinks"
          value={slug}
          onChange={(event) => setSlug(event.target.value)}
          aria-invalid={fieldError === "slug" || undefined}
        />
      </div>
      {onCreated ? null : <label className="check-field" htmlFor="new-category-enabled">
        <input
          id="new-category-enabled"
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        {labels.enabled}
      </label>}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="button-row">
        <button className="button button-small" type="submit" disabled={pending}>
          {pending ? common.adding : copy.add}
        </button>
        {onDismiss ? (
          <button className="button button-small button-secondary" type="button" disabled={pending} onClick={onDismiss}>
            {common.cancel}
          </button>
        ) : null}
      </div>
    </form>
  );
}
