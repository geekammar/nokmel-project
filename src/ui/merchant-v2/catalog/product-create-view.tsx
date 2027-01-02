"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import { catalogListLocation, type CatalogListContext } from "@/shared/catalog-list-location";
import { localizedCategoryName } from "@/shared/category-name";
import { ApiClientError, clearUncertainOperation, getUncertainEpoch, postJson } from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { useMerchantOnline } from "@/ui/merchant-online";
import { formatMoneyMinor, parseMoneyInput, parseStockInput } from "@/ui/money";
import { useProductCategoryDialog, type ProductCategory } from "@/ui/product-category-dialog";
import {
  changeProductContentLanguage,
  hasSeparateDescriptionLanguage,
} from "@/ui/product-content-language";
import {
  decodeQuickAttempt,
  encodeQuickAttempt,
  explicitQuickIntent,
  finishQuickProduct,
  type ContentLocale,
  type QuickAttempt,
} from "@/ui/quick-product-workflow";
import { useProductGallery } from "@/ui/use-product-gallery";
import { MerchantButton, MerchantCard, MerchantIcon, MerchantNotice } from "../index";
import { CategoryPickerSheet } from "./category-picker-sheet";
import { ProductGalleryFieldV2 } from "./product-gallery-sheet";
import styles from "./catalog.module.css";

type Draft = {
  name: string;
  description: string;
  slug: string;
  categoryId: string;
  nameLocale: ContentLocale;
  descriptionLocale: ContentLocale;
  price: string;
  stock: string;
  saleEnabled: boolean;
  featuredOffer: boolean;
};

function blankDraft(language: ContentLocale): Draft {
  return {
    name: "",
    description: "",
    slug: "",
    categoryId: "",
    price: "",
    stock: "",
    saleEnabled: true,
    featuredOffer: false,
    nameLocale: language,
    descriptionLocale: language,
  };
}

function readStored<T>(key: string): T | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}

function writeStored(key: string, value: unknown) {
  try {
    const serialized = value === null ? null : JSON.stringify(value);
    if (serialized === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, serialized);
    return sessionStorage.getItem(key) === serialized;
  } catch {
    return false;
  }
}

function hasContent(draft: Draft) {
  return Boolean(
    draft.name ||
      draft.description ||
      draft.price ||
      draft.slug ||
      draft.categoryId ||
      draft.stock ||
      !draft.saleEnabled ||
      draft.featuredOffer,
  );
}

function readDraft(key: string, language: ContentLocale): Draft | null {
  const stored = readStored<Partial<Draft>>(key);
  if (!stored || typeof stored !== "object") return null;
  const draft = blankDraft(language);
  for (const field of ["name", "description", "slug", "categoryId", "price", "stock"] as const) {
    if (typeof stored[field] === "string") draft[field] = stored[field];
  }
  for (const field of ["nameLocale", "descriptionLocale"] as const) {
    if (stored[field] === "ar" || stored[field] === "en") draft[field] = stored[field];
  }
  for (const field of ["saleEnabled", "featuredOffer"] as const) {
    if (typeof stored[field] === "boolean") draft[field] = stored[field];
  }
  return hasContent(draft) ? draft : null;
}

const advancedFields = ["slug", "description", "descriptionLocale"];

export function ProductCreateView({
  digital = false,
  guided,
  listContext,
  storeId,
  userId,
  locale,
  categories,
  csrf,
  currency,
  copy,
  v2Copy,
  visibilityCopy,
  common,
  categoryCopy,
  labels,
  errors,
  disabled,
  mediaAvailable,
  trackingEnabled,
  primaryLocale,
}: {
  digital?: boolean;
  guided?: boolean;
  listContext: CatalogListContext;
  storeId: string;
  userId: string;
  locale: ContentLocale;
  categories: ProductCategory[];
  csrf: string;
  currency: "EGP";
  copy: CatalogCopy["products"];
  v2Copy: MerchantV2CatalogCopy;
  visibilityCopy: Pick<CatalogCopy["product"], "visibilityTitle" | "saleEnabled" | "featured" | "featuredHint">;
  common: CatalogCopy["common"];
  categoryCopy: CatalogCopy["categories"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  mediaAvailable: boolean;
  trackingEnabled: boolean;
  primaryLocale: ContentLocale;
}) {
  const router = useRouter();
  const productsPath = `/${locale}/app/stores/${storeId}/products`;
  const online = useMerchantOnline();
  const draftKey = `nokmel:quick-product:${userId}:${storeId}`;
  const recoveryKey = `${draftKey}:recovery`;
  const draftImagesKey = `${draftKey}:images`;

  const [draft, setDraft] = useState(() => blankDraft(primaryLocale));
  const [ready, setReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const [attempt, setAttempt] = useState<QuickAttempt | null>(null);
  const [corruptRecovery, setCorruptRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<{ code: string; field?: string } | null>(null);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const descLangDetailsRef = useRef<HTMLDetailsElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const gallery = useProductGallery([], storeId, csrf, mediaAvailable, draftImagesKey);
  const separateDescriptionLanguage = hasSeparateDescriptionLanguage(draft);

  useEffect(() => {
    if (separateDescriptionLanguage && descLangDetailsRef.current) {
      descLangDetailsRef.current.open = true;
    }
  }, [separateDescriptionLanguage]);

  function setContentLanguage(next: ContentLocale) {
    setDraft((previous) => ({ ...previous, ...changeProductContentLanguage(previous, next) }));
    setRestored(false);
    if (error?.field === "nameLocale" || error?.field === "descriptionLocale") setError(null);
  }

  function setDescriptionLanguage(next: ContentLocale | "") {
    setDraft((previous) => ({ ...previous, descriptionLocale: next || previous.nameLocale }));
    setRestored(false);
    if (error?.field === "descriptionLocale") setError(null);
    if (!next && descLangDetailsRef.current) {
      descLangDetailsRef.current.open = false;
      descLangDetailsRef.current.querySelector("summary")?.focus();
    }
  }

  function set<Key extends keyof Draft>(key: Key, value: Draft[Key]) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setRestored(false);
    if (
      error?.field === key ||
      (key === "price" && error?.field === "priceMinor") ||
      (key === "stock" && error?.field === "onHand")
    ) {
      setError(null);
    }
  }

  const { dialogRef, triggerRef, options, hasAddedCategory, addCategory } = useProductCategoryDialog(
    categories,
    (id) => set("categoryId", id),
  );

  const f = common.productForm;

  useEffect(() => {
    function hydrate() {
      const previous = readDraft(draftKey, primaryLocale);
      let recovery: string | null = null;
      try {
        recovery = sessionStorage.getItem(recoveryKey);
      } catch {
        /* Optional storage. */
      }
      const pending = recovery === null ? null : decodeQuickAttempt(recovery);
      setCorruptRecovery(recovery !== null && pending === null);
      if (previous) {
        setDraft(previous);
        setRestored(true);
      }
      if (pending) setAttempt(pending);
      setReady(true);
    }
    hydrate();
  }, [draftKey, recoveryKey, primaryLocale]);

  useEffect(() => {
    if (ready) writeStored(draftKey, hasContent(draft) ? draft : null);
  }, [ready, draft, draftKey]);

  const mismatchedPrice = Boolean(
    attempt && draft.price.trim() && parseMoneyInput(draft.price) !== attempt.input.priceMinor,
  );

  function checkpoint(next: QuickAttempt | null) {
    if (!writeStored(recoveryKey, next ? encodeQuickAttempt(next) : null)) return false;
    setAttempt(next);
    return true;
  }

  function notify(code: string, field?: string) {
    setError({ code, field });
    if (field && advancedFields.includes(field) && detailsRef.current) detailsRef.current.open = true;
    if (field === "descriptionLocale" && descLangDetailsRef.current) {
      descLangDetailsRef.current.open = true;
    }
    if (field) {
      formRef.current
        ?.querySelector<HTMLElement>(
          `[data-field="${["name", "nameLocale", "priceMinor", "onHand", ...advancedFields].includes(field) ? field : ""}"]`,
        )
        ?.focus();
    }
  }

  const [checked, setChecked] = useState(false);
  const missing = (field: string) => checked && (
    (field === "name" && !draft.name.trim()) ||
    (field === "priceMinor" && !(Number(parseMoneyInput(draft.price)) > 0)) ||
    (field === "onHand" && trackingEnabled && parseStockInput(draft.stock) === null)
  );

  function errorFor(field: string) {
    if (missing(field)) return common.fieldErrors[field as keyof typeof common.fieldErrors];
    if (error?.field !== field) return null;
    const explicit = ["slug_taken", "media_invalid", "upload_disabled"].includes(error.code);
    return explicit
      ? errorMessage(errors, error.code)
      : (common.fieldErrors[field as keyof typeof common.fieldErrors] ?? errorMessage(errors, error.code));
  }

  function fieldProps(field: string, id: string) {
    return {
      id,
      className: styles.fieldControl,
      "data-field": field,
      "aria-invalid": missing(field) || error?.field === field || undefined,
      "aria-describedby": missing(field) || error?.field === field ? `${id}-error` : undefined,
    };
  }

  function fieldErrorNode(field: string, id: string) {
    const message = errorFor(field);
    return message ? (
      <p id={`${id}-error`} className={`${styles.fieldError} field-error`} role="alert">
        {message}
      </p>
    ) : null;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || !ready || disabled || corruptRecovery || mismatchedPrice || lock.current) return;
    let current = attempt;
    if (!current) {
      setChecked(true);
      const priceMinor = parseMoneyInput(draft.price);
      const onHand = parseStockInput(draft.stock);
      if (!draft.name.trim()) return notify("invalid_input", "name");
      if (!priceMinor || priceMinor < 0) return notify("invalid_input", "priceMinor");
      if (trackingEnabled && onHand === null) return notify("invalid_input", "onHand");
      const button = (event.nativeEvent as SubmitEvent).submitter;
      const intent = explicitQuickIntent(button instanceof HTMLButtonElement ? button.value : null);
      if (!intent) return;
      const imageMediaIds = gallery.beginSave();
      if (!imageMediaIds) return;
      current = {
        intent,
        createKey: crypto.randomUUID(),
        publishKey: crypto.randomUUID(),
        input: {
          name: draft.name,
          nameLocale: draft.nameLocale,
          description: draft.description,
          descriptionLocale: draft.descriptionLocale,
          ...(draft.categoryId && { categoryId: draft.categoryId }),
          ...(draft.slug.trim() && { slug: draft.slug.trim() }),
          priceMinor,
          ...(trackingEnabled && onHand !== null && { onHand }),
          ...(!draft.saleEnabled && { saleEnabled: false }),
          ...(draft.featuredOffer && { featuredOffer: true }),
          imageMediaIds,
        },
      };
      try {
        const stored = sessionStorage.getItem(recoveryKey);
        if (stored !== null) {
          gallery.endSave();
          const recovered = decodeQuickAttempt(stored);
          if (recovered) setAttempt(recovered);
          else setCorruptRecovery(true);
          return;
        }
      } catch {
        gallery.endSave();
        return notify("recovery_storage");
      }
    }

    if (!checkpoint(current)) {
      gallery.endSave();
      return notify("recovery_storage");
    }

    lock.current = true;
    setBusy(true);
    setError(null);
    let latest = current;
    const holdId = `product-create:${storeId}`;
    const startEpoch = getUncertainEpoch();
    try {
      const endpoint = `/api/stores/${storeId}/products`;
      const id = await finishQuickProduct(
        digital && !current.saved ? { ...current, intent: "draft" } : current,
        async (input) => {
          const result = await postJson<{
            product: {
              id: string;
              revision: number;
              status: "draft" | "published" | "archived";
              replayed?: boolean;
              saleEnabled?: boolean;
              featuredOffer?: boolean;
            };
            replayed?: boolean;
          }>(endpoint, input, {
            csrf,
            timeoutMs: 30_000,
            uncertainHold: { id: holdId, scope: storeId, domain: "catalog" },
          });
          return { ...result.product, replayed: result.replayed ?? result.product.replayed };
        },
        async (id, expectedRevision, operationKey) => {
          await postJson(
            `${endpoint}/${encodeURIComponent(id)}/publish`,
            { expectedRevision, operationKey },
            {
              csrf,
              timeoutMs: 30_000,
              uncertainHold: { id: `${holdId}:publish`, scope: storeId, domain: "catalog" },
            },
          );
        },
        (value) => {
          latest = value;
          if (!checkpoint(value)) {
            setAttempt(value);
            throw new ApiClientError("recovery_storage");
          }
        },
      );
      if (startEpoch !== getUncertainEpoch()) return;
      clearUncertainOperation(holdId);
      clearUncertainOperation(`${holdId}:publish`);
      writeStored(draftKey, null);
      writeStored(draftImagesKey, null);
      writeStored(recoveryKey, null);
      if (digital && current.intent === "publish") {
        router.push(`${productsPath}/${encodeURIComponent(id)}?delivery=complete${guided ? "&guided=launch" : ""}#delivery`);
        return;
      }
      router.push(guided && current.intent === "publish" ? `/${locale}/app/stores/${storeId}?setup=guide` : catalogListLocation(`${productsPath}/${encodeURIComponent(id)}`, listContext));
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      const e = caught instanceof ApiClientError ? caught : new ApiClientError("internal");
      if (latest.saved && e.code === "invalid_input" && e.field === "deliveryMessage") {
        clearUncertainOperation(holdId);
        clearUncertainOperation(`${holdId}:publish`);
        writeStored(recoveryKey, null);
        writeStored(draftKey, null);
        writeStored(draftImagesKey, null);
        router.push(`${productsPath}/${encodeURIComponent(latest.saved.id)}?delivery=complete#delivery`);
        return;
      }
      const knownRejection = [
        "invalid_input",
        "slug_taken",
        "forbidden",
        "media_invalid",
        "upload_disabled",
      ].includes(e.code);
      if (!latest.saved && knownRejection) {
        clearUncertainOperation(holdId);
      }
      if (!latest.saved && knownRejection && !checkpoint(null)) notify("recovery_storage");
      else notify(e.code, !latest.saved && knownRejection ? e.field : undefined);
      gallery.endSave();
      lock.current = false;
      setBusy(false);
    }
  }

  const readonly = disabled || busy || Boolean(attempt) || corruptRecovery || !ready;
  const currencyName = new Intl.DisplayNames(locale, { type: "currency" }).of(currency);
  const otherContentLanguage = draft.nameLocale === "ar" ? "en" : "ar";
  const hasFieldError = Boolean(
    error?.field &&
      [
        "name",
        "nameLocale",
        "priceMinor",
        "onHand",
        "categoryId",
        "slug",
        "description",
        "descriptionLocale",
        "imageMediaIds",
      ].includes(error.field),
  );

  return (
    <div className={styles.stack} data-merchant-v2="m19-product-create">
      {restored && !attempt ? (
        <MerchantNotice tone="info" icon="info">
          {copy.draftRestored}
        </MerchantNotice>
      ) : null}

      <MerchantCard>
        <p className={styles.fieldHint}>{locale === "ar" ? "* حقل مطلوب" : "* Required field"}</p>
        <form className={styles.stack} ref={formRef} onSubmit={submit} noValidate aria-label={copy.createTitle}>
          {/* 1. Optional product image gallery (M21) */}
          <ProductGalleryFieldV2
            gallery={gallery}
            locale={locale}
            errors={errors}
            disabled={!online || readonly}
          />
          {fieldErrorNode("imageMediaIds", "new-product-gallery")}

          <fieldset className={styles.fieldsetReset} disabled={readonly}>
            {/* 2. Product name & content language */}
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="new-product-name">
                {f.name}<span aria-hidden="true" className={styles.requiredMark}>*</span>
                </label>
              <input
                {...fieldProps("name", "new-product-name")}
                dir="auto"
                required
                maxLength={80}
                value={draft.name}
                onChange={(e) => set("name", e.target.value)}
              />
              {fieldErrorNode("name", "new-product-name")}
            </div>

            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="new-product-name-locale">
                {separateDescriptionLanguage ? f.nameLocale : f.contentLocale}
              </label>
              <select
                {...fieldProps("nameLocale", "new-product-name-locale")}
                value={draft.nameLocale}
                onChange={(e) => setContentLanguage(e.target.value as ContentLocale)}
              >
                <option value="ar">{labels.locale.ar}</option>
                <option value="en">{labels.locale.en}</option>
              </select>
              {fieldErrorNode("nameLocale", "new-product-name-locale")}
            </div>

            {/* 3. Price & optional tracked stock */}
            <div className={styles.fieldRow}>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="new-product-price">
                  {copy.price} (<bdi>{currencyName}</bdi>)<span aria-hidden="true" className={styles.requiredMark}>*</span>
                </label>
                <input
                  {...fieldProps("priceMinor", "new-product-price")}
                  dir="ltr"
                  inputMode="decimal"
                  required
                  placeholder="120.00"
                  value={draft.price}
                  onChange={(e) => set("price", e.target.value)}
                />
                {fieldErrorNode("priceMinor", "new-product-price")}
              </div>

              {trackingEnabled ? (
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="new-product-stock">
                    {v2Copy.totalOnHandLabel}<span aria-hidden="true" className={styles.requiredMark}>*</span>
                </label>
                  <input
                    {...fieldProps("onHand", "new-product-stock")}
                    dir="ltr"
                    inputMode="numeric"
                    required
                    value={draft.stock}
                    onChange={(e) => set("stock", e.target.value)}
                  />
                  {fieldErrorNode("onHand", "new-product-stock")}
                </div>
              ) : null}
            </div>

            {/* 4. Category selector (default/automatic) + inline M22 */}
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="new-product-category">
                {copy.category}
              </label>
              <select
                {...fieldProps("categoryId", "new-product-category")}
                value={draft.categoryId}
                onChange={(e) => set("categoryId", e.target.value)}
              >
                <option value="">{f.automaticCategory}</option>
                {options.map((c) => (
                  <option key={c.id} value={c.id}>
                    {localizedCategoryName(c.nameAr, c.nameEn, locale)}
                    {!c.enabled ? ` (${labels.disabled})` : ""}
                  </option>
                ))}
              </select>
              <p className={styles.fieldHint}>{v2Copy.defaultCategoryHint}</p>
              {fieldErrorNode("categoryId", "new-product-category")}
            </div>

            {!disabled ? (
              <div className={styles.headingActions}>
                <MerchantButton
                  ref={triggerRef}
                  variant="secondary"
                  compact
                  aria-haspopup="dialog"
                  onClick={() => dialogRef.current?.showModal()}
                  data-merchant-v2="open-m22-category"
                >
                  <MerchantIcon name="add" size={16} />
                  <span>{copy.addCategoryHere}</span>
                </MerchantButton>
                <span role="status" className={styles.inlineStatus}>
                  {hasAddedCategory ? copy.categoryAdded : null}
                </span>
                <Link
                  className={styles.textLink}
                  href={catalogListLocation(`${productsPath}/categories`, listContext, "draft-categories")}
                >
                  {copy.addCategoryAndContinue}
                </Link>
              </div>
            ) : null}

            {/* 5. Sale availability */}
            <label className={styles.checkRow}>
              <input
                type="checkbox"
                checked={attempt ? (attempt.input.saleEnabled ?? true) : draft.saleEnabled}
                onChange={(event) => set("saleEnabled", event.target.checked)}
              />
              <span>{visibilityCopy.saleEnabled}</span>
            </label>

            {/* 6. Optional description & advanced details */}
            <details className={`${styles.details} advanced-options`} ref={detailsRef}>
              <summary className={styles.detailsSummary}>{f.detailsTitle}</summary>
              <div className={styles.detailsBody}>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="new-product-description">
                    {f.description}
                  </label>
                  <textarea
                    {...fieldProps("description", "new-product-description")}
                    className={`${styles.fieldControl} ${styles.textareaControl}`}
                    dir="auto"
                    rows={3}
                    maxLength={1000}
                    value={draft.description}
                    onChange={(e) => set("description", e.target.value)}
                  />
                  {fieldErrorNode("description", "new-product-description")}
                  {draft.description.trim() ? (
                    <details
                      id="new-product-description-language"
                      className={styles.details}
                      ref={descLangDetailsRef}
                    >
                      <summary className={styles.detailsSummary}>
                        {separateDescriptionLanguage
                          ? `${f.descriptionLocale}: ${labels.locale[draft.descriptionLocale]}`
                          : f.descriptionLanguageOptions}
                      </summary>
                      <div className={styles.detailsBody}>
                        <div className={styles.fieldGroup}>
                          <label className={styles.fieldLabel} htmlFor="new-product-description-locale">
                            {f.descriptionLocale}
                          </label>
                          <select
                            {...fieldProps("descriptionLocale", "new-product-description-locale")}
                            value={separateDescriptionLanguage ? draft.descriptionLocale : ""}
                            onChange={(e) =>
                              setDescriptionLanguage(e.target.value as ContentLocale | "")
                            }
                          >
                            <option value="">{f.sameAsName}</option>
                            <option value={otherContentLanguage}>
                              {labels.locale[otherContentLanguage]}
                            </option>
                          </select>
                          {fieldErrorNode("descriptionLocale", "new-product-description-locale")}
                        </div>
                      </div>
                    </details>
                  ) : null}
                </div>

                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="new-product-slug">
                    {copy.slug}
                  </label>
                  <input
                    {...fieldProps("slug", "new-product-slug")}
                    dir="ltr"
                    maxLength={64}
                    placeholder={f.automaticLink}
                    value={draft.slug}
                    onChange={(e) => set("slug", e.target.value)}
                  />
                  {fieldErrorNode("slug", "new-product-slug")}
                </div>

                <div className={styles.compactStack}>
                  <label className={styles.checkRow}>
                    <input
                      type="checkbox"
                      checked={attempt ? (attempt.input.featuredOffer ?? false) : draft.featuredOffer}
                      onChange={(event) => set("featuredOffer", event.target.checked)}
                    />
                    <span>{visibilityCopy.featured}</span>
                  </label>
                  <p className={styles.fieldHint}>{visibilityCopy.featuredHint}</p>
                </div>
              </div>
            </details>
          </fieldset>

          {error && !hasFieldError ? (
            <MerchantNotice tone="error" icon="error">
              {error.code === "recovery_storage"
                ? f.recoveryStorage
                : errorMessage(errors, error.code)}
            </MerchantNotice>
          ) : null}

          {attempt && !busy ? (
            <MerchantNotice
              tone={mismatchedPrice ? "warning" : "info"}
              icon={mismatchedPrice ? "warning" : "info"}
            >
              {mismatchedPrice
                ? locale === "ar"
                  ? "سعر المحاولة السابقة مختلف عن إدخالك. لن نكرر الحفظ أو النشر. راجع المنتج أولًا."
                  : "The previous attempt used a different price. We won’t retry or publish it. Review the product first."
                : attempt.saved
                  ? f.publishRecovery
                  : f.saveRecovery}{" "}
              {copy.price}: <bdi>{formatMoneyMinor(attempt.input.priceMinor, locale, currency)}</bdi>
              {mismatchedPrice ? (
                <>
                  {" · "}
                  {locale === "ar" ? "إدخالك" : "Your input"}: <bdi>{draft.price}</bdi>
                </>
              ) : null}
            </MerchantNotice>
          ) : null}

          {corruptRecovery || mismatchedPrice ? (
            <div className={styles.compactStack}>
              {corruptRecovery ? (
                <MerchantNotice tone="error" icon="error">
                  {f.recoveryDamaged}
                </MerchantNotice>
              ) : null}
              <div className={styles.formActions}>
                <Link
                  className={styles.textLink}
                  href={catalogListLocation(productsPath, listContext)}
                >
                  {copy.backToProducts}
                </Link>
                <MerchantButton
                  variant="secondary"
                  onClick={() => {
                    if (writeStored(recoveryKey, null)) {
                      setCorruptRecovery(false);
                      setAttempt(null);
                    } else {
                      notify("recovery_storage");
                    }
                  }}
                >
                  {f.reviewedRecovery}
                </MerchantButton>
              </div>
            </div>
          ) : null}

          <div
            className={`${styles.formActions} product-create-actions`}
            data-merchant-v2="product-create-actions"
          >
            {attempt && !busy ? (
              <>
                <MerchantButton
                  type="submit"
                  variant="primary"
                  disabled={!online || disabled || !ready || mismatchedPrice}
                >
                  {f.retry}
                </MerchantButton>
                {attempt.saved ? (
                  <Link
                    className={styles.textLink}
                    href={catalogListLocation(
                      `${productsPath}/${encodeURIComponent(attempt.saved.id)}`,
                      listContext,
                    )}
                    onClick={() => {
                      writeStored(recoveryKey, null);
                      writeStored(draftKey, null);
                      writeStored(draftImagesKey, null);
                    }}
                  >
                    {copy.openProduct}
                  </Link>
                ) : null}
              </>
            ) : (
              <>
                <MerchantButton
                  type="submit"
                  value="publish"
                  variant="primary"
                  loading={busy && attempt?.intent === "publish"}
                  disabled={!online || readonly || gallery.blocked}
                >
                  {busy && attempt?.intent === "publish" ? common.saving : digital ? (locale === "ar" ? "حفظ ومتابعة للتسليم" : "Save and continue to delivery") : f.addPublish}
                </MerchantButton>
                <MerchantButton
                  type="submit"
                  value="draft"
                  variant="secondary"
                  loading={busy && attempt?.intent === "draft"}
                  disabled={!online || readonly || gallery.blocked}
                >
                  {busy && attempt?.intent === "draft" ? common.saving : f.saveDraft}
                </MerchantButton>
              </>
            )}
          </div>
        </form>
      </MerchantCard>

      {!readonly ? (
        <CategoryPickerSheet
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
      ) : null}
    </div>
  );
}
