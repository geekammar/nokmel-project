"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import { localizedCategoryName } from "@/shared/category-name";
import { ApiClientError } from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { MerchantEditRecovery, useMerchantEditSave } from "@/ui/merchant-edit-save";
import { useMerchantOnline } from "@/ui/merchant-online";
import { useCategoryCreation } from "@/ui/use-category-creation";
import { MerchantButton, MerchantNotice } from "../index";
import styles from "./catalog.module.css";

export type CategoryRecord = {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  enabled: boolean;
  revision: number;
};

export type CategoryFormProps = {
  storeId: string;
  csrf: string;
  copy: CatalogCopy["categories"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  onDismiss?: (requiresFreshRead: boolean) => void;
};

export function AddCategoryFormV2({
  onCreated,
  ...props
}: CategoryFormProps & {
  onCreated?: (category: CategoryRecord) => void;
}) {
  return (
    <CategoryFormV2
      key={`${props.storeId}:${props.csrf}`}
      {...props}
      onSaved={onCreated}
      compact={Boolean(onCreated)}
    />
  );
}

export function CategoryFormV2({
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
  category?: CategoryRecord;
  onSaved?: (category: CategoryRecord) => void;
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
  const creation = useCategoryCreation({ enabled: !category, storeId, csrf });
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const endpoint = `/api/stores/${storeId}/categories${category ? `/${category.id}` : ""}`;
  const mutation = useMerchantEditSave<CategoryRecord & { storeId: string }>({
    endpoint,
    id: category?.id ?? "",
    storeId,
    csrf,
    resultKey: "category",
  });

  const editBody = { nameAr, nameEn, slug, enabled, expectedRevision: category?.revision ?? 0 };
  const editBlocked = mutation.blocked(editBody);
  const pending = creation.pending || mutation.pending;
  const checkingCreate = !category && creation.step === "check";
  const reenteringCreate = !category && (creation.step === "reenter" || creation.step === "mismatch");
  const createBlocked = !category && ["loading", "storage", "review"].includes(creation.step);
  const fieldsLocked = pending || (!category && creation.step !== "ready" && !reenteringCreate);

  function finishSave(saved: CategoryRecord) {
    setNameAr("");
    setNameEn("");
    setSlug("");
    setEnabled(true);
    if (!category && compact && !saved.enabled) {
      setError(copy.createRecovery.disabled);
      return;
    }
    if (onSaved) onSaved(saved);
    else router.refresh();
  }

  function showError(caught: unknown) {
    setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || pending || createBlocked || (category && editBlocked)) return;
    setError(null);
    setFieldError(null);
    if ((category || creation.step === "ready" || reenteringCreate) && !nameAr.trim() && !nameEn.trim()) {
      setError(errorMessage(errors, "invalid_input"));
      setFieldError("name");
      return;
    }
    if (category) {
      const result = await mutation.save(editBody);
      if (result.kind === "saved") finishSave(result.row);
      else if (result.kind === "error") showError(result.error);
      return;
    }
    const result = await creation.run({
      nameAr,
      nameEn,
      ...(slug.trim() ? { slug } : {}),
      enabled,
    });
    if (result.kind === "saved") finishSave(result.category);
    else if (result.kind === "error") showError(result.error);
  }

  function nameInput(locale: "ar" | "en", required: boolean) {
    const arabic = locale === "ar";
    const field = arabic ? "nameAr" : "nameEn";
    const fieldId = `${id}-${locale}`;
    return (
      <div className={styles.fieldGroup}>
        <label className={styles.fieldLabel} htmlFor={fieldId}>
          {copy[field]}
        </label>
        <input
          id={fieldId}
          className={styles.fieldControl}
          lang={locale}
          dir="auto"
          maxLength={80}
          required={required}
          value={arabic ? nameAr : nameEn}
          disabled={fieldsLocked}
          onChange={(event) => (arabic ? setNameAr : setNameEn)(event.target.value)}
          aria-invalid={fieldError === field || (required && fieldError === "name") || undefined}
        />
      </div>
    );
  }

  const linkField = (
    <div className={styles.fieldGroup}>
      <label className={styles.fieldLabel} htmlFor={`${id}-slug`}>
        {copy.slug}
      </label>
      <input
        id={`${id}-slug`}
        className={styles.fieldControl}
        dir="ltr"
        maxLength={64}
        required={Boolean(category)}
        aria-describedby={!category ? `${id}-link-hint` : undefined}
        placeholder="drinks"
        value={slug}
        disabled={fieldsLocked}
        onChange={(event) => setSlug(event.target.value)}
        aria-invalid={fieldError === "slug" || undefined}
      />
      {!category ? (
        <p id={`${id}-link-hint`} className={styles.fieldHint}>
          {copy.automaticLinkHint}
        </p>
      ) : null}
    </div>
  );

  return (
    <form
      className={styles.compactStack}
      onSubmit={submit}
      noValidate
      aria-busy={pending}
      data-merchant-v2={category ? "m24-category-edit-form" : "m22-category-create-form"}
    >
      {compact ? null : (
        <h3 className={styles.galleryTitle}>{category ? copy.editTitle : copy.addTitle}</h3>
      )}

      {nameInput(primaryLocale, !(primaryLocale === "ar" ? nameEn : nameAr).trim())}

      <details
        className={styles.details}
        open={fieldError === (primaryLocale === "ar" ? "nameEn" : "nameAr") || undefined}
      >
        <summary className={styles.detailsSummary}>{copy.translationOptional}</summary>
        <div className={styles.detailsBody}>
          <p className={styles.fieldHint}>{copy.translationHint}</p>
          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel} htmlFor={`${id}-language`}>
              {copy.nameLanguage}
            </label>
            <select
              id={`${id}-language`}
              className={styles.fieldControl}
              value={primaryLocale}
              disabled={fieldsLocked}
              onChange={(event) => setPrimaryLocale(event.target.value === "ar" ? "ar" : "en")}
            >
              <option value="ar" lang="ar">
                العربية
              </option>
              <option value="en" lang="en">
                English
              </option>
            </select>
          </div>
          {nameInput(primaryLocale === "ar" ? "en" : "ar", false)}
        </div>
      </details>

      {compact && !category ? (
        <details className={styles.details} open={fieldError === "slug" || undefined}>
          <summary className={styles.detailsSummary}>{copy.customizeLink}</summary>
          <div className={styles.detailsBody}>{linkField}</div>
        </details>
      ) : (
        linkField
      )}

      {compact ? null : (
        <label className={styles.checkRow} htmlFor={`${id}-enabled`}>
          <input
            id={`${id}-enabled`}
            type="checkbox"
            checked={enabled}
            disabled={fieldsLocked}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <span>{labels.enabled}</span>
        </label>
      )}

      {error ? (
        <MerchantNotice tone="error" icon="error">
          {error}
        </MerchantNotice>
      ) : null}

      <MerchantEditRecovery
        recovery={mutation.recovery}
        blocked={editBlocked}
        copy={common.editRecovery}
        onDismiss={mutation.abandon}
      />

      {!category && creation.step === "check" ? (
        <MerchantNotice tone="warning" icon="warning">
          {copy.createRecovery.uncertain}
        </MerchantNotice>
      ) : null}

      {reenteringCreate ? (
        <MerchantNotice
          tone={creation.step === "mismatch" ? "error" : "info"}
          icon={creation.step === "mismatch" ? "error" : "info"}
        >
          {copy.createRecovery[creation.step === "mismatch" ? "mismatch" : "reenter"]}
        </MerchantNotice>
      ) : null}

      {!category && creation.step === "confirm" && creation.confirmed ? (
        <MerchantNotice tone="info" icon="info">
          {copy.createRecovery.current}{" "}
          <bdi>
            {localizedCategoryName(
              creation.confirmed.nameAr,
              creation.confirmed.nameEn,
              copy.defaultLocale,
            )}
          </bdi>
        </MerchantNotice>
      ) : null}

      {!category && creation.step === "review" ? (
        <MerchantNotice tone="error" icon="error">
          {copy.createRecovery.review}
        </MerchantNotice>
      ) : null}

      {!category && creation.step === "retry" ? (
        <MerchantNotice tone="info" icon="info">
          {copy.createRecovery.checked}
        </MerchantNotice>
      ) : null}

      {!category && creation.step === "storage" ? (
        <MerchantNotice tone="error" icon="error">
          {copy.createRecovery.storage}
        </MerchantNotice>
      ) : null}

      <div className={styles.formActions}>
        <MerchantButton
          type="submit"
          variant="primary"
          loading={pending}
          disabled={!online || pending || createBlocked || Boolean(category && editBlocked)}
        >
          {category
            ? mutation.label(common, common.save)
            : checkingCreate
              ? copy.createRecovery[pending ? "checking" : "check"]
              : reenteringCreate
                ? copy.createRecovery[pending ? "checking" : "verify"]
                : creation.step === "confirm"
                  ? copy.createRecovery[pending ? "checking" : "use"]
                  : creation.step === "retry" && !pending
                    ? copy.createRecovery.retry
                    : pending
                      ? common.adding
                      : copy.add}
        </MerchantButton>
        {onDismiss ? (
          <MerchantButton
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => onDismiss(Boolean(category && mutation.recovery !== null))}
          >
            {common.cancel}
          </MerchantButton>
        ) : null}
      </div>
    </form>
  );
}
