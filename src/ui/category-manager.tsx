"use client";

import { useMerchantOnline } from "./merchant-online";
import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { localizedCategoryName } from "@/shared/category-name";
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
  const router = useRouter();
  const online = useMerchantOnline();
  const [arranging, setArranging] = useState(false);
  const [moving, setMoving] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [moveStatus, setMoveStatus] = useState<string | null>(null);
  const [moveError, setMoveError] = useState<string | null>(null);
  const moveLock = useRef(false);
  const uncertain = useRef<{ intent: string; key: string } | null>(null);
  async function move(index: number, delta: -1 | 1) {
    const category = categories[index], neighbor = categories[index + delta];
    if (!online || moveLock.current || refreshing || disabled || !category || !neighbor) return;
    const intent = category.id + ":" + neighbor.id + ":" + delta;
    const command = uncertain.current?.intent === intent ? uncertain.current : { intent, key: crypto.randomUUID() };
    uncertain.current = command;
    moveLock.current = true;
    setMoving(true);
    setMoveStatus(null);
    setMoveError(null);
    try {
      await postJson(`/api/stores/${storeId}/categories/${category.id}/move`, {
        neighborId: neighbor.id, direction: delta === -1 ? "up" : "down", operationKey: command.key,
      }, { csrf });
      uncertain.current = null;
      setMoveStatus(copy.orderSaved);
      startTransition(() => router.refresh());
    } catch (caught) {
      setMoveError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      if (caught instanceof ApiClientError && caught.code === "stale_revision") {
        uncertain.current = null;
        startTransition(() => router.refresh());
      }
    } finally {
      moveLock.current = false;
      setMoving(false);
    }
  }
  return (
    <section className="panel" aria-labelledby="categories-title">
      {!disabled && categories.length > 1 ? (
        <button className="button button-small button-secondary" type="button" aria-pressed={arranging}
          onClick={() => setArranging(!arranging)} disabled={moving || refreshing}>
          {arranging ? copy.doneArranging : copy.arrange}
        </button>
      ) : null}
      {moveError ? <p role="alert" className="form-error">{moveError}</p> : null}
      {moveStatus ? <p role="status" className="inline-status">{moveStatus}</p> : null}
      {categories.length === 0 ? <p className="muted">{copy.noCategories}</p> : (
        <ul className="entity-list">
          {categories.map((category, index) => (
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
              moves={arranging && !disabled ? (
                <div className="button-row">
                  {([-1, 1] as const).map(delta => {
                    const action = delta === -1 ? copy.earlier : copy.later;
                    return <button key={delta} type="button" className="button button-small button-secondary"
                      disabled={!online || moving || refreshing || !categories[index + delta]}
                      aria-label={action + ": " + localizedCategoryName(category.nameAr, category.nameEn, copy.defaultLocale)}
                      onClick={() => void move(index, delta)}>{action}</button>;
                  })}
                </div>
              ) : null}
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
  moves,
}: {
  category: Category;
  storeId: string;
  csrf: string;
  copy: CatalogCopy["categories"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  moves: React.ReactNode;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const [current, setCurrent] = useState(category);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  function onEdited(next: Category) {
    setCurrent(next);
    setEditing(false);
    setStatus(common.saved);
    router.refresh();
  }

  async function toggle() {
    if (!online || pending) return;
    setPending(true);
    setError(null);
    setStatus(null);
    try {
      const result = await postJson<{ category: Category }>(
        `/api/stores/${storeId}/categories/${category.id}`,
        {
          slug: current.slug,
          enabled: !current.enabled,
          expectedRevision: current.revision,
          operationKey: crypto.randomUUID(),
        },
        { csrf },
      );
      setCurrent(result.category);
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
        {current.nameAr ? <span className="entity-title" lang="ar" dir="auto">{current.nameAr}</span> : null}
        {current.nameEn ? <span className="entity-title" lang="en" dir="auto">{current.nameEn}</span> : null}
        <span className="muted" dir="ltr">/{current.slug}</span>
      </div>
      <div className="inline-action">
        <span className={`badge ${current.enabled ? "badge-active" : ""}`}>
          {current.enabled ? labels.enabled : labels.disabled}
        </span>
        {moves ?? (disabled || editing ? null : (
          <>
            <button className="button button-small button-secondary" type="button" disabled={pending}
              onClick={() => { setStatus(null); setEditing(true); }}>
              {copy.edit}
            </button>
            <button className="button button-small button-secondary" type="button" onClick={toggle} disabled={!online || pending}>
              {pending ? common.saving : current.enabled ? copy.disable : copy.enable}
            </button>
          </>
        ))}
        {error ? <span className="inline-error" role="alert">{error}</span> : null}
        {status ? <span className="inline-status" role="status">{status}</span> : null}
      </div>
      {editing && !disabled ? (
        <CategoryForm storeId={storeId} csrf={csrf} copy={copy} common={common} labels={labels}
          errors={errors} category={current} onSaved={onEdited} onDismiss={() => setEditing(false)} />
      ) : null}
    </li>
  );
}

type CategoryFormProps = {
  storeId: string;
  csrf: string;
  copy: CatalogCopy["categories"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  onDismiss?: () => void;
};

export function AddCategoryForm({ onCreated, ...props }: CategoryFormProps & {
  onCreated?: (category: Category) => void;
}) {
  return <CategoryForm {...props} onSaved={onCreated} compact={!!onCreated} />;
}

function CategoryForm({
  storeId,
  csrf,
  copy,
  common,
  labels,
  errors,
  category,
  onSaved,
  onDismiss,
  compact,
}: CategoryFormProps & {
  category?: Category;
  onSaved?: (category: Category) => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const id = useId();
  const [nameAr, setNameAr] = useState(category?.nameAr ?? "");
  const [nameEn, setNameEn] = useState(category?.nameEn ?? "");
  const [primaryLocale, setPrimaryLocale] = useState<"ar" | "en">(() => {
    if (category?.nameAr && !category.nameEn) return "ar";
    if (category?.nameEn && !category.nameAr) return "en";
    return copy.defaultLocale;
  });
  const [slug, setSlug] = useState(category?.slug ?? "");
  const [enabled, setEnabled] = useState(category?.enabled ?? true);
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || pending) return;
    setError(null);
    setFieldError(null);
    if (!nameAr.trim() && !nameEn.trim()) {
      setError(errorMessage(errors, "invalid_input"));
      setFieldError("name");
      return;
    }
    setPending(true);
    try {
      const result = await postJson<{ category: Category }>(
        `/api/stores/${storeId}/categories${category ? `/${category.id}` : ""}`,
        { nameAr, nameEn, ...(category || slug.trim() ? { slug } : {}), enabled, operationKey,
          ...(category ? { expectedRevision: category.revision } : {}) },
        { csrf },
      );
      setNameAr("");
      setNameEn("");
      setSlug("");
      setEnabled(true);
      setOperationKey(crypto.randomUUID());
      if (onSaved) onSaved(result.category);
      else router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
    } finally {
      setPending(false);
    }
  }

  function nameInput(locale: "ar" | "en", required: boolean) {
    const arabic = locale === "ar";
    const field = arabic ? "nameAr" : "nameEn";
    const fieldId = `${id}-${locale}`;
    return (
      <div className="field">
        <label htmlFor={fieldId}>{copy[field]}</label>
        <input id={fieldId} lang={locale} dir="auto" maxLength={80} required={required}
          value={arabic ? nameAr : nameEn}
          onChange={(event) => (arabic ? setNameAr : setNameEn)(event.target.value)}
          aria-invalid={fieldError === field || (required && fieldError === "name") || undefined} />
      </div>
    );
  }

  const linkField = (
    <div className="field">
      <label htmlFor={`${id}-slug`}>{copy.slug}</label>
      <input
        id={`${id}-slug`}
        dir="ltr"
        maxLength={64}
        required={!!category}
        aria-describedby={!category ? id + "-link-hint" : undefined}
        placeholder="drinks"
        value={slug}
        onChange={(event) => setSlug(event.target.value)}
        aria-invalid={fieldError === "slug" || undefined}
      />
      {!category && <p id={id + "-link-hint"} className="muted">{copy.automaticLinkHint}</p>}
    </div>
  );

  return (
    <form className={category ? "subform category-edit-form" : "subform"} onSubmit={submit} noValidate aria-busy={pending}>
      {compact ? null : <h3>{category ? copy.editTitle : copy.addTitle}</h3>}
      {nameInput(primaryLocale, !(primaryLocale === "ar" ? nameEn : nameAr).trim())}
      <details className="subform" open={fieldError === (primaryLocale === "ar" ? "nameEn" : "nameAr") || undefined}>
        <summary>{copy.translationOptional}</summary>
        <p className="muted">{copy.translationHint}</p>
        <div className="field">
          <label htmlFor={`${id}-language`}>{copy.nameLanguage}</label>
          <select id={`${id}-language`} value={primaryLocale}
            onChange={(event) => setPrimaryLocale(event.target.value === "ar" ? "ar" : "en")}>
            <option value="ar" lang="ar">العربية</option>
            <option value="en" lang="en">English</option>
          </select>
        </div>
        {nameInput(primaryLocale === "ar" ? "en" : "ar", false)}
      </details>
      {compact && !category ? (
        <details open={fieldError === "slug" || undefined} className="subform">
          <summary>{copy.customizeLink}</summary>
          {linkField}
        </details>
      ) : linkField}
      {compact ? null : <label className="check-field" htmlFor={`${id}-enabled`}>
        <input
          id={`${id}-enabled`}
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        {labels.enabled}
      </label>}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <div className="button-row">
        <button className="button button-small" type="submit" disabled={!online || pending}>
          {pending ? category ? common.saving : common.adding : category ? common.save : copy.add}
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
