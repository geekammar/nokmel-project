"use client";

import { catalogListLocation, type CatalogListContext } from "@/shared/catalog-list-location";
import { localizedCategoryName } from "@/shared/category-name";
import Link from "next/link";
import { useMerchantOnline } from "./merchant-online";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { FieldError } from "./field-error";
import { formatMoneyMinor, parseMoneyInput, parseStockInput } from "./money";
import {
  ProductCategoryDialog,
  type ProductCategory,
  useProductCategoryDialog,
} from "./product-category-dialog";
import { ProductGalleryField } from "./product-gallery-field";
import { changeProductContentLanguage, hasSeparateDescriptionLanguage } from "./product-content-language";
import { type ContentLocale, decodeQuickAttempt, encodeQuickAttempt, explicitQuickIntent, finishQuickProduct, type QuickAttempt } from "./quick-product-workflow";
import { StateMessage } from "./state-message";
import { useProductGallery } from "./use-product-gallery";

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
function readDraft(key: string, language: ContentLocale): Draft | null {
  const stored = readStored<Partial<Draft>>(key);
  if (!stored || typeof stored !== "object") return null;
  const draft = blankDraft(language);
  for (const key of ["name", "description", "slug", "categoryId", "price", "stock"] as const)
    if (typeof stored[key] === "string") draft[key] = stored[key];
  for (const key of ["nameLocale", "descriptionLocale"] as const)
    if (stored[key] === "ar" || stored[key] === "en") draft[key] = stored[key];
  for (const key of ["saleEnabled", "featuredOffer"] as const)
    if (typeof stored[key] === "boolean") draft[key] = stored[key];
  return hasContent(draft) ? draft : null;
}
function hasContent(draft: Draft) {
  return !!(draft.name || draft.description || draft.price || draft.slug || draft.categoryId || draft.stock
    || !draft.saleEnabled || draft.featuredOffer);
}
const advancedFields = ["categoryId", "slug", "description", "descriptionLocale"];

export function ProductCreateForm({
  listContext,
  storeId,
  userId,
  locale,
  categories,
  csrf,
  currency,
  copy,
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
  listContext: CatalogListContext;
  storeId: string;
  userId: string;
  locale: ContentLocale;
  categories: ProductCategory[];
  csrf: string;
  currency: "EGP";
  copy: CatalogCopy["products"];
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
  const recoveryKey = draftKey + ":recovery";
  const draftImagesKey = draftKey + ":images";
  const [draft, setDraft] = useState(() => blankDraft(primaryLocale));
  const [ready, setReady] = useState(false);
  const [restored, setRestored] = useState(false);
  const [attempt, setAttempt] = useState<QuickAttempt | null>(null);
  const [corruptRecovery, setCorruptRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState<{ code: string; field?: string } | null>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const descriptionLanguageOptions = useRef<HTMLDetailsElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const gallery = useProductGallery([], storeId, csrf, mediaAvailable, draftImagesKey);
  const separateDescriptionLanguage = hasSeparateDescriptionLanguage(draft);
  useEffect(() => {
    if (separateDescriptionLanguage && descriptionLanguageOptions.current) {
      descriptionLanguageOptions.current.open = true;
    }
  }, [separateDescriptionLanguage]);

  function setContentLanguage(next: ContentLocale) {
    setDraft(previous => ({ ...previous, ...changeProductContentLanguage(previous, next) }));
    setRestored(false);
    if (error?.field === "nameLocale" || error?.field === "descriptionLocale") setError(null);
  }
  function setDescriptionLanguage(next: ContentLocale | "") {
    setDraft(previous => ({ ...previous, descriptionLocale: next || previous.nameLocale }));
    setRestored(false);
    if (error?.field === "descriptionLocale") setError(null);
    if (!next && descriptionLanguageOptions.current) {
      descriptionLanguageOptions.current.open = false;
      descriptionLanguageOptions.current.querySelector("summary")?.focus();
    }
  }
  const set = <Key extends keyof Draft,>(key: Key, value: Draft[Key]) => {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setRestored(false);
    if (
      error?.field === key ||
      (key === "price" && error?.field === "priceMinor") ||
      (key === "stock" && error?.field === "onHand")
    )
      setError(null);
  };
  const { dialogRef, triggerRef, options, hasAddedCategory, addCategory } = useProductCategoryDialog(
    categories,
    (id) => set("categoryId", id),
  );
  const f = common.productForm;
  useEffect(() => {
    function hydrate() {
      const previous = readDraft(draftKey, primaryLocale);
      let recovery: string | null = null;
      try { recovery = sessionStorage.getItem(recoveryKey); } catch { /* No browser storage. */ }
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
  // Old versions stripped commas before checkpointing. An uncertain create
  // may already exist: never replay a different price or rewrite its key.
  const mismatchedPrice = Boolean(attempt && draft.price.trim() &&
    parseMoneyInput(draft.price) !== attempt.input.priceMinor);
  function checkpoint(next: QuickAttempt | null) {
    if (!writeStored(recoveryKey, next ? encodeQuickAttempt(next) : null)) return false;
    setAttempt(next);
    return true;
  }
  function notify(code: string, field?: string) {
    setError({ code, field });
    if (field && advancedFields.includes(field) && details.current) details.current.open = true;
    if (field === "descriptionLocale" && descriptionLanguageOptions.current) {
      descriptionLanguageOptions.current.open = true;
    }
    if (field)
      form.current
        ?.querySelector<HTMLElement>(
          `[data-field="${["name", "nameLocale", "priceMinor", "onHand", ...advancedFields].includes(field) ? field : ""}"]`,
        )
        ?.focus();
  }
  function errorFor(field: string) {
    if (error?.field !== field) return null;
    const explicit = ["slug_taken", "media_invalid", "upload_disabled"].includes(error.code);
    return explicit
      ? errorMessage(errors, error.code)
      : (common.fieldErrors[field as keyof typeof common.fieldErrors] ?? errorMessage(errors, error.code));
  }
  function props(field: string, id: string) {
    return {
      id,
      "data-field": field,
      "aria-invalid": error?.field === field || undefined,
      "aria-describedby": error?.field === field ? id + "-error" : undefined,
    };
  }
  function fieldError(field: string, id: string) {
    return <FieldError id={id + "-error"} message={errorFor(field)} />;
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || !ready || disabled || corruptRecovery || mismatchedPrice || lock.current) return;
    let current = attempt;
    if (!current) {
      const priceMinor = parseMoneyInput(draft.price);
      const onHand = parseStockInput(draft.stock);
      if (!draft.name.trim()) return notify("invalid_input", "name");
      if (!priceMinor || priceMinor < 0) return notify("invalid_input", "priceMinor");
      if (trackingEnabled && onHand === null)
        return notify("invalid_input", "onHand");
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
      // Do not overwrite an earlier attempt that initial hydration could not read.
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
    // Without a verified persistent key, a reload after an uncertain response
    // could produce a second product. This also covers restored retries.
    if (!checkpoint(current)) {
      gallery.endSave();
      return notify("recovery_storage");
    }
    lock.current = true;
    setBusy(true);
    setError(null);
    let latest = current;
    try {
      const endpoint = `/api/stores/${storeId}/products`;
      const id = await finishQuickProduct(
        current,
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
          }>(endpoint, input, { csrf, timeoutMs: 30_000 });
          return { ...result.product, replayed: result.replayed ?? result.product.replayed };
        },
        async (id, expectedRevision, operationKey) => {
          await postJson(
            `${endpoint}/${encodeURIComponent(id)}/publish`,
            { expectedRevision, operationKey },
            { csrf, timeoutMs: 30_000 },
          );
        },
        (value) => {
          latest = value;
          // Keep the original durable create key if the larger saved checkpoint
          // exceeds the quota. Stop before publish; the same draft can be resumed.
          if (!checkpoint(value)) {
            setAttempt(value);
            throw new ApiClientError("recovery_storage");
          }
        },
      );
      writeStored(draftKey, null);
      writeStored(draftImagesKey, null);
      writeStored(recoveryKey, null);
      router.push(catalogListLocation(`${productsPath}/${encodeURIComponent(id)}`, listContext));
    } catch (caught) {
      const e = caught instanceof ApiClientError ? caught : new ApiClientError("internal");
      // If the create result was uncertain, keep the same payload and keys until resolved.
      const knownRejection = [
        "invalid_input",
        "slug_taken",
        "forbidden",
        "media_invalid",
        "upload_disabled",
      ].includes(e.code);
      if (!latest.saved && knownRejection && !checkpoint(null)) notify("recovery_storage");
      else notify(e.code, !latest.saved && knownRejection ? e.field : undefined);
      gallery.endSave();
      lock.current = false;
      setBusy(false);
    }
  }
  const readonly = disabled || busy || !!attempt || corruptRecovery || !ready;
  const currencyName = new Intl.DisplayNames(locale, { type: "currency" }).of(currency);
  const otherContentLanguage = draft.nameLocale === "ar" ? "en" : "ar";
  const languageOptions = (
    <>
      <option value="ar">{labels.locale.ar}</option>
      <option value="en">{labels.locale.en}</option>
    </>
  );
  return (
    <section className="panel" aria-label={copy.createTitle}>
      {restored && !attempt && <StateMessage kind="info">{copy.draftRestored}</StateMessage>}
      <form className="form-card form-card-flat" ref={form} onSubmit={submit} noValidate>
        <fieldset className="fieldset-reset" disabled={readonly}>
          <div className="field">
            <label htmlFor="new-product-name">{f.name}</label>
            <input
              {...props("name", "new-product-name")}
              dir="auto"
              required
              maxLength={80}
              value={draft.name}
              onChange={(e) => set("name", e.target.value)}
            />
            {fieldError("name", "new-product-name")}
          </div>
          <div className="field">
            <label htmlFor="new-product-name-locale">{separateDescriptionLanguage ? f.nameLocale : f.contentLocale}</label>
            <select
              {...props("nameLocale", "new-product-name-locale")}
              value={draft.nameLocale}
              onChange={(e) => setContentLanguage(e.target.value as ContentLocale)}
            >
              {languageOptions}
            </select>
            {fieldError("nameLocale", "new-product-name-locale")}
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="new-product-price">{copy.price} (<bdi>{currencyName}</bdi>)</label>
              <input
                {...props("priceMinor", "new-product-price")}
                dir="ltr"
                inputMode="decimal"
                required
                placeholder="120.00"
                value={draft.price}
                onChange={(e) => set("price", e.target.value)}
              />
              {fieldError("priceMinor", "new-product-price")}
            </div>
            {trackingEnabled && (
              <div className="field">
                <label htmlFor="new-product-stock">{copy.stock}</label>
                <input
                  {...props("onHand", "new-product-stock")}
                  dir="ltr"
                  inputMode="numeric"
                  required
                  value={draft.stock}
                  onChange={(e) => set("stock", e.target.value)}
                />
                {fieldError("onHand", "new-product-stock")}
              </div>
            )}
          </div>
        </fieldset>
        <ProductGalleryField gallery={gallery} locale={locale} errors={errors} disabled={!online || readonly} />
        {fieldError("imageMediaIds", "new-product-gallery")}
        <details className="advanced-options" ref={details}>
          <summary>{f.detailsTitle}</summary>
          <fieldset className="advanced-options-body fieldset-reset" disabled={readonly}>
            <div className="field">
              <label htmlFor="new-product-description">{f.description}</label>
              <textarea
                {...props("description", "new-product-description")}
                dir="auto"
                rows={3}
                maxLength={1000}
                value={draft.description}
                onChange={(e) => set("description", e.target.value)}
              />
              {fieldError("description", "new-product-description")}
              {draft.description.trim() && (
                <details id="new-product-description-language" className="advanced-options" ref={descriptionLanguageOptions}>
                  <summary>
                    {separateDescriptionLanguage
                      ? `${f.descriptionLocale}: ${labels.locale[draft.descriptionLocale]}`
                      : f.descriptionLanguageOptions}
                  </summary>
                  <div className="field advanced-options-body">
                    <label htmlFor="new-product-description-locale">{f.descriptionLocale}</label>
                    <select
                      {...props("descriptionLocale", "new-product-description-locale")}
                      value={separateDescriptionLanguage ? draft.descriptionLocale : ""}
                      onChange={(e) => setDescriptionLanguage(e.target.value as ContentLocale | "")}
                    >
                      <option value="">{f.sameAsName}</option>
                      <option value={otherContentLanguage}>{labels.locale[otherContentLanguage]}</option>
                    </select>
                    {fieldError("descriptionLocale", "new-product-description-locale")}
                  </div>
                </details>
              )}
            </div>
            <div className="field-row">
              <div className="field">
                <label htmlFor="new-product-category">{copy.category}</label>
                <select
                  {...props("categoryId", "new-product-category")}
                  value={draft.categoryId}
                  onChange={(e) => set("categoryId", e.target.value)}
                >
                  <option value="">{f.automaticCategory}</option>
                  {options.map((c) => (
                    <option key={c.id} value={c.id}>
                      {localizedCategoryName(c.nameAr, c.nameEn, locale)}
                      {!c.enabled && ` (${labels.disabled})`}
                    </option>
                  ))}
                </select>
                {fieldError("categoryId", "new-product-category")}
              </div>
              <div className="field">
                <label htmlFor="new-product-slug">{copy.slug}</label>
                <input
                  {...props("slug", "new-product-slug")}
                  dir="ltr"
                  maxLength={64}
                  placeholder={f.automaticLink}
                  value={draft.slug}
                  onChange={(e) => set("slug", e.target.value)}
                />
                {fieldError("slug", "new-product-slug")}
              </div>
            </div>
            <fieldset className="storefront-menu-settings">
              <legend>{visibilityCopy.visibilityTitle}</legend>
              <label className="storefront-menu-option">
                <input type="checkbox" checked={attempt ? attempt.input.saleEnabled ?? true : draft.saleEnabled}
                  onChange={(event) => set("saleEnabled", event.target.checked)} />
                {visibilityCopy.saleEnabled}
              </label>
              <label className="storefront-menu-option">
                <input type="checkbox" checked={attempt ? attempt.input.featuredOffer ?? false : draft.featuredOffer}
                  onChange={(event) => set("featuredOffer", event.target.checked)} />
                {visibilityCopy.featured}
              </label>
              <p className="form-note">{visibilityCopy.featuredHint}</p>
            </fieldset>
            {!disabled && (
              <div className="button-row">
                <button
                  ref={triggerRef}
                  type="button"
                  className="button button-secondary button-small"
                  aria-haspopup="dialog"
                  onClick={() => dialogRef.current?.showModal()}
                >
                  {copy.addCategoryHere}
                </button>
                <span role="status">{hasAddedCategory && copy.categoryAdded}</span>
                <Link
                  className="text-link"
                  href={catalogListLocation(`${productsPath}/categories`, listContext, "draft-categories")}
                >
                  {copy.addCategoryAndContinue}
                </Link>
              </div>
            )}
          </fieldset>
        </details>
        {error &&
          (!error.field ||
            !["name", "nameLocale", "priceMinor", "onHand", "categoryId", "slug", "description", "descriptionLocale", "imageMediaIds"].includes(
              error.field,
            )) && <StateMessage kind="error">{error.code === "recovery_storage" ? f.recoveryStorage : errorMessage(errors, error.code)}</StateMessage>}
        {attempt && !busy && (
          <StateMessage kind={mismatchedPrice ? "warning" : "info"}>
            {mismatchedPrice ? (locale === "ar" ? "سعر المحاولة السابقة مختلف عن إدخالك. لن نكرر الحفظ أو النشر. راجع المنتج أولًا." : "The previous attempt used a different price. We won’t retry or publish it. Review the product first.") : attempt.saved ? f.publishRecovery : f.saveRecovery}
            {" "}{copy.price}: <bdi>{formatMoneyMinor(attempt.input.priceMinor, locale, currency)}</bdi>
            {mismatchedPrice && <> · {locale === "ar" ? "إدخالك" : "Your input"}: <bdi>{draft.price}</bdi></>}
          </StateMessage>
        )}
        {(corruptRecovery || mismatchedPrice) && <div>
          {corruptRecovery && <StateMessage kind="error">{f.recoveryDamaged}</StateMessage>}
          <div className="button-row">
            <Link className="text-link" href={catalogListLocation(productsPath, listContext)}>{copy.backToProducts}</Link>
            <button type="button" className="button button-secondary" onClick={() => {
              if (writeStored(recoveryKey, null)) { setCorruptRecovery(false); setAttempt(null); }
              else notify("recovery_storage");
            }}>{f.reviewedRecovery}</button>
          </div>
        </div>}
        <div className="button-row product-create-actions">
          {attempt && !busy ? (
            <>
              <button className="button" type="submit" disabled={!online || disabled || !ready || mismatchedPrice}>
                {f.retry}
              </button>
              {attempt.saved && (
                <Link
                  className="text-link"
                  href={catalogListLocation(`${productsPath}/${encodeURIComponent(attempt.saved.id)}`, listContext)}
                  onClick={() => {
                    writeStored(recoveryKey, null);
                    writeStored(draftKey, null);
                    writeStored(draftImagesKey, null);
                  }}
                >
                  {copy.openProduct}
                </Link>
              )}
            </>
          ) : (
            <>
              <button className="button" type="submit" value="publish" disabled={!online || readonly || gallery.blocked}>
                {busy && attempt?.intent === "publish" ? common.saving : f.addPublish}
              </button>
              <button
                className="button button-secondary"
                type="submit"
                value="draft"
                disabled={!online || readonly || gallery.blocked}
              >
                {busy && attempt?.intent === "draft" ? common.saving : f.saveDraft}
              </button>
            </>
          )}
        </div>
      </form>
      {!readonly && (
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
    </section>
  );
}
