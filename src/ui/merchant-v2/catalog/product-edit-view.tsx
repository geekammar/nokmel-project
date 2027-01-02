"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import type { Locale } from "@/i18n/locale";
import { localizedCategoryName } from "@/shared/category-name";
import {
  ApiClientError,
  clearUncertainOperation,
  getUncertainEpoch,
  isUncertainTransportError,
  postJson,
  setUncertainOperation,
} from "@/ui/api";
import { useWorkspaceSlot } from "@/ui/workspace-drafts";
import { errorMessage } from "@/ui/error-message";
import { useMerchantOnline } from "@/ui/merchant-online";
import { parseMoneyInput, parseStockInput } from "@/ui/money";
import { useProductCategoryDialog, type ProductCategory } from "@/ui/product-category-dialog";
import {
  changeProductContentLanguage,
  hasSeparateDescriptionLanguage,
} from "@/ui/product-content-language";
import {
  productEditFailure,
  productEditReceipt,
  startProductEditOperation,
  type ProductEditOperation,
} from "@/ui/product-edit-operation";
import { useProductGallery } from "@/ui/use-product-gallery";
import {
  MerchantButton,
  MerchantCard,
  MerchantIcon,
  MerchantLinkButton,
  MerchantNotice,
  MerchantStatusBadge,
} from "../index";
import { CategoryPickerSheet } from "./category-picker-sheet";
import { ProductArchiveSheet } from "./product-archive-sheet";
import { ProductGalleryFieldV2 } from "./product-gallery-sheet";
import { ProductPreviewSheet } from "./product-preview-sheet";
import {
  evaluatePublishEligibility,
  evaluateSavedBuyerFacts,
  productAvailabilityMeta,
  productPublishStatusMeta,
  type ProductPublishStatus,
} from "./product-status-meta";
import styles from "./catalog.module.css";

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
  return code ? (errors[code] ?? errors.invalid_input) : errors.invalid_input;
}

type EditAttempt = {
  operation: ProductEditOperation;
  snapshot?: ReturnType<typeof snapshot>;
  cleanPublishOnHand?: number;
};

export type EditableProduct = {
  id: string;
  categoryId: string;
  name?: string | null;
  description?: string | null;
  nameLocale?: "ar" | "en" | null;
  descriptionLocale?: "ar" | "en" | null;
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
  status: ProductPublishStatus;
  revision: number;
};

function snapshot(product: EditableProduct, primaryLocale: "ar" | "en") {
  return {
    categoryId: product.categoryId,
    name: product.name ?? "",
    description: product.description ?? "",
    nameLocale: product.nameLocale ?? primaryLocale,
    descriptionLocale: product.descriptionLocale ?? product.nameLocale ?? primaryLocale,
    slug: product.slug,
    price: (product.priceMinor / 100).toFixed(2),
    stock: String(product.onHand),
    saleEnabled: product.saleEnabled,
    featuredOffer: product.featuredOffer,
  };
}

export function ProductEditView({
  storeId,
  storeStatus,
  locale,
  product,
  categories,
  csrf,
  currency,
  copy,
  v2Copy,
  common,
  categoryCopy,
  categoryAction,
  labels,
  errors,
  disabled,
  mediaAvailable,
  trackingEnabled,
  reservedQuantity = null,
  availableQuantity = null,
  primaryLocale,
}: {
  storeId: string;
  storeStatus: "draft" | "active" | "paused" | "suspended";
  locale: "ar" | "en";
  product: EditableProduct;
  categories: ProductCategory[];
  csrf: string;
  currency: "EGP";
  copy: CatalogCopy["product"];
  v2Copy: MerchantV2CatalogCopy;
  common: CatalogCopy["common"];
  categoryCopy: CatalogCopy["categories"];
  categoryAction: Pick<CatalogCopy["products"], "addCategoryHere" | "categoryAdded">;
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  mediaAvailable: boolean;
  trackingEnabled: boolean;
  reservedQuantity?: number | null;
  availableQuantity?: number | null;
  primaryLocale: "ar" | "en";
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const holdId = `product-edit:${storeId}:${product.id}`;
  const slot = useWorkspaceSlot<{ kind: "unknown" | "review" }>(`product-hold:${product.id}`);
  const [recovery, setRecovery] = useState<
    { kind: "unknown"; attempt: EditAttempt } | { kind: "review" } | null
  >(() => {
    const retained = slot.read();
    return retained ? { kind: "review" } : null;
  });

  const [categoryId, setCategoryId] = useState(product.categoryId);
  const editableName = product.name != null && product.nameLocale != null;
  const editableDescription =
    product.descriptionLocale != null ||
    (editableName && !product.descriptionAr && !product.descriptionEn);
  const [name, setName] = useState(product.name ?? "");
  const [description, setDescription] = useState(product.description ?? "");
  const [nameLocale, setNameLocale] = useState(product.nameLocale ?? primaryLocale);
  const [descriptionLocale, setDescriptionLocale] = useState(
    product.descriptionLocale ?? product.nameLocale ?? primaryLocale,
  );
  const [slug, setSlug] = useState(product.slug);
  const [price, setPrice] = useState((product.priceMinor / 100).toFixed(2));
  const [saleEnabled, setSaleEnabled] = useState(product.saleEnabled);
  const [featuredOffer, setFeaturedOffer] = useState(product.featuredOffer);
  const [stock, setStock] = useState(String(product.onHand));

  const gallery = useProductGallery(product.imageMediaIds, storeId, csrf, mediaAvailable);
  const [savedImages, setSavedImages] = useState(product.imageMediaIds);
  const [revision, setRevision] = useState(product.revision);
  const [status, setStatus] = useState<ProductPublishStatus>(product.status);
  const [saved, setSaved] = useState(() => snapshot(product, primaryLocale));
  const [confirmedOnHand, setConfirmedOnHand] = useState(product.onHand);
  const [pending, setPending] = useState<"save" | "publish" | "archive" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const {
    dialogRef,
    triggerRef,
    options: categoryOptions,
    hasAddedCategory,
    addCategory,
  } = useProductCategoryDialog(categories, (id) => {
    setCategoryId(id);
    if (fieldError === "categoryId") {
      setFieldError(null);
      setErrorCode(null);
    }
  });

  const canShareContentLanguage = editableName && editableDescription;
  const authoredText = { description, nameLocale, descriptionLocale };
  const separateDescriptionLanguage =
    canShareContentLanguage && hasSeparateDescriptionLanguage(authoredText);
  const descLangDetailsRef = useRef<HTMLDetailsElement>(null);
  const currencyName = new Intl.DisplayNames(locale, { type: "currency" }).of(currency);
  const otherContentLanguage = nameLocale === "ar" ? "en" : "ar";
  const advancedHasError = ["description", "descriptionLocale", "slug"].includes(fieldError ?? "");

  useEffect(() => {
    if ((separateDescriptionLanguage || fieldError === "descriptionLocale") && descLangDetailsRef.current) {
      descLangDetailsRef.current.open = true;
    }
  }, [separateDescriptionLanguage, fieldError]);

  function setContentLanguage(next: Locale) {
    if (!editableName) return;
    if (canShareContentLanguage) {
      const languages = changeProductContentLanguage(authoredText, next);
      setNameLocale(languages.nameLocale);
      setDescriptionLocale(languages.descriptionLocale);
    } else {
      setNameLocale(next);
    }
    if (fieldError === "nameLocale" || (canShareContentLanguage && fieldError === "descriptionLocale")) {
      setFieldError(null);
      setErrorCode(null);
    }
  }

  function setDescriptionLanguage(next: Locale | "") {
    if (!editableDescription || (!next && !canShareContentLanguage)) return;
    setDescriptionLocale(next || nameLocale);
    if (fieldError === "descriptionLocale") {
      setFieldError(null);
      setErrorCode(null);
    }
    if (!next && descLangDetailsRef.current) {
      descLangDetailsRef.current.open = false;
      descLangDetailsRef.current.querySelector("summary")?.focus();
    }
  }

  const current = {
    categoryId,
    name,
    description,
    nameLocale,
    descriptionLocale,
    slug,
    price,
    stock,
    saleEnabled,
    featuredOffer,
  };
  const dirty =
    gallery.imageIds.join(",") !== savedImages.join(",") ||
    JSON.stringify(current) !== JSON.stringify(saved);
  const archived = status === "archived";
  const productApi = `/api/stores/${storeId}/products/${product.id}`;
  const inlineFieldError = fieldMessage(errors, common.fieldErrors, errorCode, fieldError);
  const selectedCategory = categoryOptions.find((cat) => cat.id === categoryId) ?? null;
  const savedCategory = categoryOptions.find((cat) => cat.id === saved.categoryId) ?? null;
  const savedCategoryEnabled = savedCategory?.enabled ?? true;
  const savedOnHand = confirmedOnHand;
  const effectiveAvailable = trackingEnabled
    ? reservedQuantity !== null
      ? Math.max(0, savedOnHand - reservedQuantity)
      : availableQuantity
    : null;
  const displayName =
    editableName && name.trim() ? name : locale === "ar" ? product.nameAr : product.nameEn;
  const publishMeta = productPublishStatusMeta(status);

  // Strictly derived from confirmed server state (never dirty local form values!)
  const savedFacts = evaluateSavedBuyerFacts({
    status,
    categoryEnabled: savedCategoryEnabled,
    saleEnabled: saved.saleEnabled,
    storeStatus,
    trackingEnabled,
    onHand: savedOnHand,
    reservedQuantity,
    availableQuantity: effectiveAvailable,
  });
  const availabilityMeta = productAvailabilityMeta(savedFacts.availability);

  // Single publish eligibility contract shared identically by M20 and M25.
  const publishState = evaluatePublishEligibility({
    status,
    readOnly: disabled,
    online,
    pending: pending !== null,
    hasRecovery: recovery !== null,
    dirty,
    galleryBlocked: gallery.blocked,
    categoryEnabled: savedCategoryEnabled,
  });

  async function submitAttempt(attempt: EditAttempt, retrying = false) {
    const { action } = attempt.operation;
    setPending(action);
    setError(null);
    setErrorCode(null);
    setFieldError(null);
    setNotice(null);
    const path = action === "save" ? productApi : `${productApi}/${action}`;
    const startEpoch = getUncertainEpoch();
    try {
      const result = await postJson<{
        product: Pick<EditableProduct, "id" | "revision" | "status" | "imageMediaIds" | "onHand">;
      }>(path, attempt.operation.payload, {
        csrf,
        timeoutMs: 25_000,
        uncertainHold: { id: holdId, scope: storeId, domain: "catalog" },
      });
      if (startEpoch !== getUncertainEpoch()) return;
      const receipt = productEditReceipt(
        attempt.operation,
        product.id,
        result?.product,
        attempt.cleanPublishOnHand,
      );
      if (receipt === "unknown") {
        slot.write({ kind: "unknown" });
        // HTTP 200 with malformed/unknown receipt does not trigger postJson's catch block.
        setUncertainOperation({ id: holdId, scope: storeId, domain: "catalog" }, startEpoch);
        setRecovery({ kind: "unknown", attempt });
        return;
      }
      if (receipt === "review") {
        slot.write({ kind: "review" });
        clearUncertainOperation(holdId, startEpoch);
        setRecovery({ kind: "review" });
        return;
      }
      slot.clear();
      clearUncertainOperation(holdId, startEpoch);
      setRecovery(null);
      setRevision(result.product.revision);
      setStatus(result.product.status);
      if (typeof result.product.onHand === "number") {
        setConfirmedOnHand(result.product.onHand);
      }
      if (attempt.snapshot) {
        setSavedImages(result.product.imageMediaIds);
        setSaved(attempt.snapshot);
      }
      if (action === "archive") setArchiveOpen(false);
      if (action === "publish") setPreviewOpen(false);
      setNotice(
        action === "save"
          ? copy.saved
          : action === "publish"
            ? copy.publishedNotice
            : copy.archivedNotice,
      );
      router.refresh();
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      const code = caught instanceof Error ? caught.message : "internal";
      if (action === "publish" && caught instanceof ApiClientError && caught.field === "deliveryMessage" && code === "invalid_input") {
        slot.clear();
        clearUncertainOperation(holdId, startEpoch);
        setPreviewOpen(false);
        setError(locale === "ar" ? "أضف رسالة التسليم واحفظها قبل النشر." : "Add and save a delivery message before publishing.");
        document.getElementById("delivery")?.dispatchEvent(new Event("delivery-required"));
        return;
      }
      const resolution = productEditFailure(code, retrying);
      if (resolution === "unknown") {
        slot.write({ kind: "unknown" });
        setUncertainOperation({ id: holdId, scope: storeId, domain: "catalog" }, startEpoch);
        setRecovery({ kind: "unknown", attempt });
      } else if (resolution === "review") {
        slot.write({ kind: "review" });
        clearUncertainOperation(holdId, startEpoch);
        setRecovery({ kind: "review" });
        if (code !== "stale_revision" && code !== "conflict") setError(errorMessage(errors, code));
      } else {
        if (!isUncertainTransportError(caught) && !retrying) {
          slot.clear();
          clearUncertainOperation(holdId, startEpoch);
        }
        const field = action === "save" && caught instanceof ApiClientError ? (caught.field ?? null) : null;
        setErrorCode(code);
        setFieldError(field);
        setError(field ? null : errorMessage(errors, code));
      }
    } finally {
      gallery.endSave();
      setPending(null);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || archived || pending || recovery || gallery.blocked) return;
    if (editableName && !name.trim()) {
      setFieldError("name");
      setErrorCode("invalid_input");
      setError(null);
      event.currentTarget.querySelector<HTMLInputElement>("#product-name")?.focus();
      return;
    }
    const priceMinor = parseMoneyInput(price);
    const onHand = parseStockInput(stock);
    if (!priceMinor || (trackingEnabled && onHand === null)) {
      setError(null);
      setErrorCode("invalid_input");
      setFieldError(!priceMinor ? "priceMinor" : "onHand");
      event.currentTarget.querySelector<HTMLInputElement>(!priceMinor ? "#product-price" : "#product-stock")?.focus();
      return;
    }
    const imageMediaIds = gallery.beginSave();
    if (!imageMediaIds) return;
    await submitAttempt({
      operation: startProductEditOperation(
        "save",
        revision,
        crypto.randomUUID(),
        {
          categoryId,
          ...(editableName && { name, nameLocale }),
          ...(editableDescription && { description, descriptionLocale }),
          slug,
          priceMinor,
          ...(trackingEnabled && onHand !== null && { onHand }),
          saleEnabled,
          featuredOffer,
        },
        imageMediaIds.join(",") !== savedImages.join(",") ? imageMediaIds : undefined,
      ),
      snapshot: current,
    });
  }

  async function changeVisibility(action: "publish" | "archive") {
    if (action === "publish" && (!publishState.canShow || publishState.disabled)) {
      if (publishState.reason) setError(v2Copy.preview.publishReasons[publishState.reason]);
      return;
    }
    if (!online || pending || recovery || gallery.blocked) return;
    if (disabled || dirty) {
      setError(dirty ? copy.saveFirst : errorMessage(errors, "forbidden"));
      return;
    }
    const images = gallery.beginSave();
    if (!images) return;
    if (images.join(",") !== savedImages.join(",")) {
      gallery.endSave();
      setError(copy.saveFirst);
      return;
    }
    await submitAttempt({
      operation: startProductEditOperation(action, revision, crypto.randomUUID()),
      cleanPublishOnHand:
        action === "publish" && trackingEnabled ? savedOnHand : undefined,
    });
  }

  function retrySameOperation() {
    if (!online || disabled || pending || recovery?.kind !== "unknown" || !gallery.beginSave()) return;
    void submitAttempt(recovery.attempt, true);
  }

  function abandonRecovery() {
    slot.clear();
    clearUncertainOperation(holdId);
    setRecovery(null);
    setError(null);
    setErrorCode(null);
    setFieldError(null);
    router.refresh();
  }

  const f = common.productForm;

  const oldContent = (ar: string, en: string) => (
    <div className={styles.legacyContentBox}>
      <p>{f.oldContent}</p>
      {ar ? (
        <p lang="ar" dir="auto">
          {ar}
        </p>
      ) : null}
      {en && en !== ar ? (
        <p lang="en" dir="auto">
          {en}
        </p>
      ) : null}
    </div>
  );

  const descriptionLanguageField = (
    <div className={styles.fieldGroup}>
      <label className={styles.fieldLabel} htmlFor="product-description-locale">
        {f.descriptionLocale}
      </label>
      <select
        id="product-description-locale"
        className={styles.fieldControl}
        value={canShareContentLanguage && !separateDescriptionLanguage ? nameLocale : descriptionLocale}
        onChange={(e) => {
          const next = e.target.value as Locale;
          setDescriptionLanguage(canShareContentLanguage && next === nameLocale ? "" : next);
        }}
        aria-invalid={fieldError === "descriptionLocale" || undefined}
        aria-describedby={
          fieldError === "descriptionLocale" ? "product-description-locale-error" : undefined
        }
      >
        {canShareContentLanguage ? (
          <>
            <option value={nameLocale}>{f.sameAsName}</option>
            <option value={otherContentLanguage}>{labels.locale[otherContentLanguage]}</option>
          </>
        ) : (
          <>
            <option value="ar">{labels.locale.ar}</option>
            <option value="en">{labels.locale.en}</option>
          </>
        )}
      </select>
      {fieldError === "descriptionLocale" && inlineFieldError ? (
        <p id="product-description-locale-error" className={styles.fieldError} role="alert">
          {inlineFieldError}
        </p>
      ) : null}
    </div>
  );

  const reviewHref = `/${locale}/app/stores/${storeId}/products/${product.id}`;
  const sheetRecovery = recovery
    ? {
        kind: recovery.kind,
        title: recovery.kind === "unknown" ? copy.operationUnknown : copy.operationReview,
      }
    : null;
  const resolvedPublishButtonLabel =
    pending === "publish"
      ? copy.publishing
      : publishState.isRepublish
        ? v2Copy.preview.republishLabel
        : copy.publish;

  return (
    <div className={`${styles.stack} product-edit`} data-merchant-v2="m20-product-edit">
      {/* Status Summary Card (strictly derived from saved server state) */}
      <MerchantCard>
        <div className={`${styles.statusSummary} product-status-summary product-status-summary-${status}`}>
          <div className={styles.statusRow}>
            <div className={styles.facts}>
              <MerchantStatusBadge
                tone={publishMeta.tone}
                icon={publishMeta.icon}
                className={`badge-${status}`}
              >
                {labels.productStatus[status]}
              </MerchantStatusBadge>
              <MerchantStatusBadge tone={availabilityMeta.tone} icon={availabilityMeta.icon}>
                {savedFacts.availability === "fullyReserved"
                  ? v2Copy.preview.fullyReserved
                  : savedFacts.orderReadiness === "ready"
                    ? v2Copy.preview.buyerAvailable
                    : savedFacts.orderReadiness === "unverified"
                      ? v2Copy.preview.buyerAvailabilityUnverified
                      : v2Copy.preview.buyerNotAvailable}
              </MerchantStatusBadge>
            </div>
            <span className={styles.fieldHint} dir="ltr">
              {copy.revision}: {revision}
            </span>
          </div>

          {trackingEnabled && reservedQuantity !== null ? (
            <p className={styles.fieldHint} data-merchant-v2="m20-stock-breakdown">
              {v2Copy.preview.totalStockLabel}: <span dir="ltr">{savedOnHand}</span>
              {" · "}
              {v2Copy.preview.reservedStockLabel}: <span dir="ltr">{reservedQuantity}</span>
              {" · "}
              {v2Copy.preview.availableStockLabel}:{" "}
              <span dir="ltr">{effectiveAvailable ?? 0}</span>
            </p>
          ) : null}

          <p className={styles.fieldHint}>
            {status === "draft"
              ? copy.draftVisibility
              : status === "published"
                ? copy.publishedVisibility
                : copy.archivedHint}
          </p>
          {status === "draft" ? <p className={styles.fieldHint}>{copy.nextActionDraft}</p> : null}
          {dirty ? (
            <MerchantNotice tone="warning" icon="warning">
              {v2Copy.preview.dirtyHint}
            </MerchantNotice>
          ) : null}

          <div className={styles.headingActions}>
            <MerchantButton
              variant="secondary"
              compact
              onClick={() => setPreviewOpen(true)}
              data-merchant-v2="open-m25-preview"
            >
              <MerchantIcon name="eye" size={16} />
              <span>{v2Copy.preview.openSheet}</span>
            </MerchantButton>
            <Link className={styles.textLink} href={`/${locale}/app/stores/${storeId}/preview`}>
              {copy.previewAction}
            </Link>
          </div>
        </div>
      </MerchantCard>

      {/* Main Edit Form */}
      <MerchantCard>
        <form
          className={styles.stack}
          onSubmit={save}
          noValidate
          aria-label={copy.title}
        >
          <fieldset
            disabled={disabled || archived || pending !== null || recovery !== null}
            className={styles.fieldsetReset}
          >
            {/* Name */}
            <div className={styles.fieldGroup}>
              {editableName ? (
                <>
                  <label className={styles.fieldLabel} htmlFor="product-name">
                    {f.name}<span aria-hidden="true" className={styles.requiredMark}>*</span>
                </label>
                  <input
                    id="product-name"
                    className={styles.fieldControl}
                    dir="auto"
                    required
                    maxLength={80}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-invalid={fieldError === "name" || undefined}
                    aria-describedby={fieldError === "name" ? "product-name-error" : undefined}
                  />
                  {fieldError === "name" && inlineFieldError ? (
                    <p id="product-name-error" className={`${styles.fieldError} field-error`} role="alert">
                      {inlineFieldError}
                    </p>
                  ) : null}
                </>
              ) : (
                oldContent(product.nameAr, product.nameEn)
              )}
            </div>

            {editableName ? (
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="product-name-locale">
                  {canShareContentLanguage && !separateDescriptionLanguage
                    ? f.contentLocale
                    : f.nameLocale}
                </label>
                <select
                  id="product-name-locale"
                  className={styles.fieldControl}
                  value={nameLocale}
                  onChange={(e) => setContentLanguage(e.target.value as Locale)}
                  aria-invalid={fieldError === "nameLocale" || undefined}
                  aria-describedby={fieldError === "nameLocale" ? "product-name-locale-error" : undefined}
                >
                  <option value="ar">{labels.locale.ar}</option>
                  <option value="en">{labels.locale.en}</option>
                </select>
                {fieldError === "nameLocale" && inlineFieldError ? (
                  <p id="product-name-locale-error" className={styles.fieldError} role="alert">
                    {inlineFieldError}
                  </p>
                ) : null}
              </div>
            ) : null}

            {/* Price & optional store-tracked stock */}
            <div className={styles.fieldRow}>
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="product-price">
                  {copy.price} (<bdi>{currencyName}</bdi>)<span aria-hidden="true" className={styles.requiredMark}>*</span>
                </label>
                <input
                  id="product-price"
                  className={styles.fieldControl}
                  inputMode="decimal"
                  dir="ltr"
                  required
                  value={price}
                  onChange={(event) => setPrice(event.target.value)}
                  aria-invalid={fieldError === "priceMinor" || undefined}
                  aria-describedby={fieldError === "priceMinor" ? "product-price-error" : undefined}
                />
                {fieldError === "priceMinor" && inlineFieldError ? (
                  <p id="product-price-error" className={`${styles.fieldError} field-error`} role="alert">
                    {inlineFieldError}
                  </p>
                ) : null}
              </div>

              {trackingEnabled ? (
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="product-stock">
                    {v2Copy.totalOnHandLabel}<span aria-hidden="true" className={styles.requiredMark}>*</span>
                </label>
                  <input
                    id="product-stock"
                    className={styles.fieldControl}
                    inputMode="numeric"
                    dir="ltr"
                    required
                    value={stock}
                    onChange={(event) => setStock(event.target.value)}
                    aria-invalid={fieldError === "onHand" || undefined}
                    aria-describedby={fieldError === "onHand" ? "product-stock-error" : undefined}
                  />
                  {fieldError === "onHand" && inlineFieldError ? (
                    <p id="product-stock-error" className={styles.fieldError} role="alert">
                      {inlineFieldError}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>

            {!trackingEnabled ? (
              <p className={styles.fieldHint}>{v2Copy.preview.stockNotTracked}</p>
            ) : null}

            {/* Category */}
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="product-category">
                {copy.category}
              </label>
              <select
                id="product-category"
                className={styles.fieldControl}
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
                aria-invalid={fieldError === "categoryId" || undefined}
                aria-describedby={fieldError === "categoryId" ? "product-category-error" : undefined}
              >
                {categoryOptions.map((category) => (
                  <option key={category.id} value={category.id}>
                    {localizedCategoryName(category.nameAr, category.nameEn, locale)}
                    {category.enabled ? "" : locale === "ar" ? " (معطّل)" : " (disabled)"}
                  </option>
                ))}
              </select>
              {fieldError === "categoryId" && inlineFieldError ? (
                <p id="product-category-error" className={styles.fieldError} role="alert">
                  {inlineFieldError}
                </p>
              ) : null}
            </div>

            {archived || disabled ? null : (
              <div className={styles.headingActions}>
                <MerchantButton
                  ref={triggerRef}
                  variant="secondary"
                  compact
                  aria-haspopup="dialog"
                  onClick={() => dialogRef.current?.showModal()}
                >
                  <MerchantIcon name="add" size={16} />
                  <span>{categoryAction.addCategoryHere}</span>
                </MerchantButton>
                <span role="status" className={styles.inlineStatus}>
                  {hasAddedCategory ? categoryAction.categoryAdded : null}
                </span>
              </div>
            )}

            {/* Sale availability (separate from publish status!) */}
            <label className={styles.checkRow}>
              <input
                type="checkbox"
                checked={saleEnabled}
                onChange={(event) => setSaleEnabled(event.target.checked)}
              />
              <span>{copy.saleEnabled}</span>
            </label>

            {/* Expandable details: description + slug */}
            <details
              className={`${styles.details} advanced-options`}
              key={advancedHasError ? "invalid" : "additional"}
              open={advancedHasError || undefined}
            >
              <summary className={styles.detailsSummary}>{f.detailsTitle}</summary>
              <div className={styles.detailsBody}>
                <div className={styles.fieldGroup}>
                  {editableDescription ? (
                    <>
                      <label className={styles.fieldLabel} htmlFor="product-description">
                        {f.description}
                      </label>
                      <textarea
                        id="product-description"
                        className={`${styles.fieldControl} ${styles.textareaControl}`}
                        dir="auto"
                        rows={3}
                        maxLength={1000}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        aria-invalid={fieldError === "description" || undefined}
                        aria-describedby={
                          fieldError === "description" ? "product-description-error" : undefined
                        }
                      />
                      {fieldError === "description" && inlineFieldError ? (
                        <p id="product-description-error" className={styles.fieldError} role="alert">
                          {inlineFieldError}
                        </p>
                      ) : null}
                    </>
                  ) : (
                    oldContent(product.descriptionAr, product.descriptionEn)
                  )}

                  {editableDescription && (description.trim() || fieldError === "descriptionLocale") ? (
                    canShareContentLanguage ? (
                      <details
                        id="product-description-language"
                        className={styles.details}
                        ref={descLangDetailsRef}
                      >
                        <summary className={styles.detailsSummary}>
                          {separateDescriptionLanguage
                            ? `${f.descriptionLocale}: ${labels.locale[descriptionLocale]}`
                            : f.descriptionLanguageOptions}
                        </summary>
                        <div className={styles.detailsBody}>{descriptionLanguageField}</div>
                      </details>
                    ) : (
                      descriptionLanguageField
                    )
                  ) : null}
                </div>

                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="product-slug">
                    {copy.slug}<span aria-hidden="true" className={styles.requiredMark}>*</span>
                </label>
                  <input
                    id="product-slug"
                    className={styles.fieldControl}
                    dir="ltr"
                    maxLength={64}
                    required
                    value={slug}
                    onChange={(event) => setSlug(event.target.value)}
                    aria-invalid={fieldError === "slug" || undefined}
                    aria-describedby={
                      fieldError === "slug"
                        ? "product-link-hint product-slug-error"
                        : "product-link-hint"
                    }
                  />
                  <p id="product-link-hint" className={styles.fieldHint}>
                    {copy.linkChangeHint}
                  </p>
                  {fieldError === "slug" && inlineFieldError ? (
                    <p id="product-slug-error" className={styles.fieldError} role="alert">
                      {inlineFieldError}
                    </p>
                  ) : null}
                </div>
              </div>
            </details>

            {/* Advanced featured offer */}
            <details
              className={`${styles.details} advanced-options`}
              open={advancedOpen}
              onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
            >
              <summary className={styles.detailsSummary}>{common.productForm.advancedTitle}</summary>
              <div className={styles.detailsBody}>
                <p className={styles.fieldHint}>{common.productForm.advancedHint}</p>
                <label className={styles.checkRow}>
                  <input
                    type="checkbox"
                    checked={featuredOffer}
                    onChange={(event) => setFeaturedOffer(event.target.checked)}
                  />
                  <span>{copy.featured}</span>
                </label>
                <p className={styles.fieldHint}>{copy.featuredHint}</p>
              </div>
            </details>
          </fieldset>

          {/* M21 Product Gallery */}
          <ProductGalleryFieldV2
            gallery={gallery}
            locale={locale}
            errors={errors}
            disabled={!online || disabled || archived || pending !== null || recovery !== null}
          />
          {fieldError === "imageMediaIds" && inlineFieldError ? (
            <p id="product-gallery-error" className={styles.fieldError} role="alert">
              {inlineFieldError}
            </p>
          ) : null}

          {error && !previewOpen && !archiveOpen ? (
            <MerchantNotice tone="error" icon="error">
              {error}
            </MerchantNotice>
          ) : null}

          {notice ? (
            <MerchantNotice tone="success" icon="checkCircle">
              {notice}
            </MerchantNotice>
          ) : null}

          {recovery && !previewOpen && !archiveOpen ? (
            <MerchantNotice
              tone="warning"
              icon="warning"
              title={recovery.kind === "unknown" ? copy.operationUnknown : copy.operationReview}
            >
              <div className={styles.formActions}>
                {recovery.kind === "unknown" ? (
                  <MerchantButton
                    variant="primary"
                    disabled={!online || disabled || pending !== null}
                    onClick={retrySameOperation}
                  >
                    {pending ? common.saving : copy.retryOperation}
                  </MerchantButton>
                ) : null}
                <MerchantLinkButton
                  variant="secondary"
                  href={`/${locale}/app/stores/${storeId}/products/${product.id}`}
                  target="_blank"
                  rel="noopener"
                >
                  {copy.reviewOperation}
                </MerchantLinkButton>
                <MerchantButton
                  variant="secondary"
                  disabled={pending !== null}
                  onClick={abandonRecovery}
                  data-merchant-v2="product-recovery-abandon"
                >
                  {locale === "ar" ? "راجعت الحالة — متابعة وتحديث" : "Reviewed — dismiss & refresh"}
                </MerchantButton>
              </div>
            </MerchantNotice>
          ) : null}

          {!recovery ? (
            <div className={styles.formActions}>
              {archived || disabled ? null : (
                <MerchantButton
                  type="submit"
                  variant="primary"
                  loading={pending === "save"}
                  disabled={!online || pending !== null || gallery.blocked}
                >
                  {pending === "save" ? common.saving : copy.save}
                </MerchantButton>
              )}
              {publishState.canShow ? (
                <MerchantButton
                  variant="secondary"
                  loading={pending === "publish"}
                  disabled={publishState.disabled}
                  title={
                    publishState.reason ? v2Copy.preview.publishReasons[publishState.reason] : undefined
                  }
                  onClick={() => void changeVisibility("publish")}
                  data-merchant-v2="m20-publish-button"
                >
                  {resolvedPublishButtonLabel}
                </MerchantButton>
              ) : null}
            </div>
          ) : null}

          {dirty && !recovery ? <p className={styles.fieldHint}>{copy.saveFirst}</p> : null}

          {!recovery && status !== "archived" && !disabled ? (
            <div className={styles.dangerZone}>
              <MerchantButton
                variant="secondary"
                className={styles.destructiveButton}
                disabled={!online || pending !== null || dirty || gallery.blocked}
                title={dirty ? copy.saveFirst : undefined}
                onClick={() => setArchiveOpen(true)}
                data-merchant-v2="open-m26-archive"
              >
                <MerchantIcon name="archive" size={18} />
                <span>{pending === "archive" ? copy.archiving : copy.archive}</span>
              </MerchantButton>
            </div>
          ) : null}
        </form>
      </MerchantCard>

      {/* M22 Inline Category Picker/Create Sheet */}
      {archived || disabled ? null : (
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
      )}

      {/* M25 Product Preview & Publish Sheet */}
      <ProductPreviewSheet
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        locale={locale}
        storeId={storeId}
        storeStatus={storeStatus}
        preview={{
          name: displayName,
          nameLocale: editableName ? nameLocale : product.nameLocale,
          description: editableDescription
            ? description
            : locale === "ar"
              ? product.descriptionAr
              : product.descriptionEn,
          descriptionLocale: editableDescription ? descriptionLocale : product.descriptionLocale,
          priceInput: price,
          currency,
          category: selectedCategory,
          primaryImageMediaId: gallery.imageIds[0] ?? null,
        }}
        saved={{
          status,
          saleEnabled: saved.saleEnabled,
          categoryEnabled: savedCategoryEnabled,
          onHand: savedOnHand,
          reservedQuantity,
          availableQuantity: effectiveAvailable,
        }}
        trackingEnabled={trackingEnabled}
        dirty={dirty}
        publishState={publishState}
        publishing={pending === "publish"}
        publishLabel={pending === "publish" ? copy.publishing : copy.publish}
        onPublish={() => void changeVisibility("publish")}
        error={previewOpen ? error : null}
        recovery={previewOpen ? sheetRecovery : null}
        onRetry={retrySameOperation}
        reviewHref={reviewHref}
        retryLabel={pending ? common.saving : copy.retryOperation}
        reviewLabel={copy.reviewOperation}
        labels={labels}
        copy={v2Copy.preview}
      />

      {/* M26 Archive Product Confirmation Sheet */}
      <ProductArchiveSheet
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        onConfirm={() => void changeVisibility("archive")}
        productName={displayName}
        productNameLocale={editableName ? nameLocale : product.nameLocale}
        imageMediaId={gallery.imageIds[0] ?? product.imageMediaId}
        pending={pending === "archive"}
        disabled={!online || disabled || gallery.blocked}
        dirty={dirty}
        error={archiveOpen ? error : null}
        recovery={archiveOpen ? sheetRecovery : null}
        onRetry={retrySameOperation}
        reviewHref={reviewHref}
        retryLabel={pending ? common.saving : copy.retryOperation}
        reviewLabel={copy.reviewOperation}
        copy={v2Copy.archive}
      />
    </div>
  );
}
