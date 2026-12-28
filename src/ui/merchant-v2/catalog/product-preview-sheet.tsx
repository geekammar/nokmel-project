"use client";

import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import { localizedCategoryName } from "@/shared/category-name";
import { formatMoneyMinor, parseMoneyInput } from "@/ui/money";
import {
  MerchantBottomSheet,
  MerchantButton,
  MerchantIcon,
  MerchantLinkButton,
  MerchantNotice,
  MerchantStatusBadge,
} from "../index";
import {
  evaluateSavedBuyerFacts,
  productPublishStatusMeta,
  type ProductPublishStatus,
  type PublishDisabledReason,
} from "./product-status-meta";
import styles from "./catalog.module.css";

export function ProductPreviewSheet({
  open,
  onClose,
  locale,
  storeId,
  storeStatus,
  preview,
  saved,
  trackingEnabled,
  dirty,
  publishState,
  publishing,
  publishLabel,
  onPublish,
  error,
  recovery,
  onRetry,
  reviewHref,
  retryLabel,
  reviewLabel,
  labels,
  copy,
}: {
  open: boolean;
  onClose: () => void;
  locale: "ar" | "en";
  storeId: string;
  storeStatus: "draft" | "active" | "paused" | "suspended";
  /** Local form values shown for preview only (never used for saved server availability!). */
  preview: {
    name: string;
    nameLocale?: "ar" | "en" | null;
    description: string;
    descriptionLocale?: "ar" | "en" | null;
    priceInput: string;
    currency: "EGP";
    category: { nameAr: string; nameEn: string; enabled: boolean } | null;
    primaryImageMediaId: string | null;
  };
  /** Confirmed server state strictly driving buyer visibility & order readiness. */
  saved: {
    status: ProductPublishStatus;
    saleEnabled: boolean;
    categoryEnabled: boolean;
    onHand: number;
    reservedQuantity: number | null;
    availableQuantity: number | null;
  };
  trackingEnabled: boolean;
  dirty: boolean;
  publishState: {
    canShow: boolean;
    disabled: boolean;
    reason: PublishDisabledReason | null;
    isRepublish: boolean;
  };
  publishing: boolean;
  publishLabel: string;
  onPublish: () => void;
  error?: string | null;
  recovery?: { kind: "unknown" | "review"; title: string } | null;
  onRetry?: () => void;
  reviewHref?: string;
  retryLabel?: string;
  reviewLabel?: string;
  labels: CatalogCopy["labels"];
  copy: MerchantV2CatalogCopy["preview"];
}) {
  const number = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en");
  const parsedPrice = parseMoneyInput(preview.priceInput);
  const priceIsValid = parsedPrice !== null && parsedPrice > 0;
  const publishMeta = productPublishStatusMeta(saved.status);

  const facts = evaluateSavedBuyerFacts({
    status: saved.status,
    categoryEnabled: saved.categoryEnabled,
    saleEnabled: saved.saleEnabled,
    storeStatus,
    trackingEnabled,
    onHand: saved.onHand,
    availableQuantity: saved.availableQuantity,
    reservedQuantity: saved.reservedQuantity,
  });

  const reasonMessage = publishState.reason ? copy.publishReasons[publishState.reason] : null;
  const resolvedPublishLabel = publishState.isRepublish ? copy.republishLabel : publishLabel;

  return (
    <MerchantBottomSheet
      open={open}
      onClose={() => {
        if (!publishing) onClose();
      }}
      title={copy.sheetTitle}
      closeLabel={copy.close}
      footer={
        <div className={styles.compactStack}>
          {recovery ? (
            <>
              {recovery.kind === "unknown" && onRetry && retryLabel ? (
                <MerchantButton
                  variant="primary"
                  fullWidth
                  loading={publishing}
                  disabled={publishing}
                  onClick={onRetry}
                  data-merchant-v2="preview-retry-button"
                >
                  <MerchantIcon name="refresh" size={18} />
                  <span>{retryLabel}</span>
                </MerchantButton>
              ) : null}
              {reviewHref && reviewLabel ? (
                <MerchantLinkButton
                  variant="secondary"
                  fullWidth
                  href={reviewHref}
                  target="_blank"
                  rel="noopener"
                >
                  {reviewLabel}
                </MerchantLinkButton>
              ) : null}
            </>
          ) : publishState.canShow ? (
            <MerchantButton
              variant="primary"
              fullWidth
              loading={publishing}
              disabled={publishState.disabled || publishing}
              onClick={onPublish}
              data-merchant-v2="preview-publish-button"
            >
              <MerchantIcon name="checkCircle" size={18} />
              <span>{resolvedPublishLabel}</span>
            </MerchantButton>
          ) : null}
          <MerchantLinkButton
            variant="secondary"
            fullWidth
            href={`/${locale}/app/stores/${storeId}/preview`}
          >
            <MerchantIcon name="eye" size={18} />
            <span>{copy.openStorePreview}</span>
          </MerchantLinkButton>
        </div>
      }
    >
      <div className={styles.compactStack} data-merchant-v2="m25-preview-sheet">
        {dirty ? (
          <MerchantNotice
            tone="warning"
            icon="warning"
            title={copy.dirtyBannerTitle}
            data-merchant-v2="preview-dirty-notice"
          >
            {copy.dirtyHint}
          </MerchantNotice>
        ) : null}

        {error ? (
          <MerchantNotice
            tone="error"
            icon="error"
            data-merchant-v2="preview-error-notice"
          >
            {error}
          </MerchantNotice>
        ) : null}

        {recovery ? (
          <MerchantNotice
            tone="warning"
            icon="warning"
            title={recovery.title}
            data-merchant-v2="preview-recovery-notice"
          />
        ) : null}

        {publishState.canShow && publishState.disabled && reasonMessage && !dirty && !recovery ? (
          <MerchantNotice tone="info" icon="info" data-merchant-v2="preview-disabled-reason">
            {reasonMessage}
          </MerchantNotice>
        ) : null}

        {/* Local content preview */}
        <section className={styles.compactStack} aria-label={copy.localPreviewHeading}>
          {dirty ? <h3 className={styles.sectionSubheading}>{copy.localPreviewHeading}</h3> : null}

          {preview.primaryImageMediaId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className={styles.previewHeroImage}
              src={`/api/media/${preview.primaryImageMediaId}`}
              alt={preview.name}
            />
          ) : (
            <div className={styles.previewPlaceholder} role="img" aria-label={copy.noImage}>
              <MerchantIcon name="image" size={28} />
              <span>{copy.noImage}</span>
            </div>
          )}

          <div className={styles.compactStack} style={{ gap: 4 }}>
            <h3 className={styles.previewTitle}>
              <bdi lang={preview.nameLocale ?? undefined} dir="auto">
                {preview.name}
              </bdi>
            </h3>
            {preview.category ? (
              <p className={styles.fieldHint}>
                <bdi dir="auto">
                  {localizedCategoryName(preview.category.nameAr, preview.category.nameEn, locale)}
                </bdi>
              </p>
            ) : null}
            {priceIsValid ? (
              <p className={styles.previewPrice}>
                <bdi dir="auto">{formatMoneyMinor(parsedPrice, locale, preview.currency)}</bdi>
              </p>
            ) : (
              <p className={styles.fieldError} role="alert" data-merchant-v2="preview-invalid-price">
                {copy.invalidPriceLabel}
              </p>
            )}
            <p className={styles.previewDescription}>
              {preview.description.trim() ? (
                <bdi lang={preview.descriptionLocale ?? undefined} dir="auto">
                  {preview.description}
                </bdi>
              ) : (
                <span className={styles.fieldHint}>{copy.noDescription}</span>
              )}
            </p>
          </div>
        </section>

        {saved.status === "draft" ? (
          <MerchantNotice tone="info" icon="clock">
            {copy.draftNotLive}
          </MerchantNotice>
        ) : saved.status === "archived" ? (
          <MerchantNotice tone="neutral" icon="archive">
            {copy.archivedNotLive}
          </MerchantNotice>
        ) : null}

        {/* Saved server facts (never mixed with dirty local preview edits) */}
        <section
          className={styles.compactStack}
          aria-label={copy.savedStateHeading}
          data-merchant-v2="preview-saved-facts"
        >
          <h3 className={styles.sectionSubheading}>{copy.savedStateHeading}</h3>
          <dl className={styles.metaGrid}>
            <div className={styles.metaRow}>
              <dt className={styles.metaTerm}>{copy.publishStatusLabel}</dt>
              <dd className={styles.metaValue}>
                <MerchantStatusBadge tone={publishMeta.tone} icon={publishMeta.icon}>
                  {labels.productStatus[saved.status]}
                </MerchantStatusBadge>
              </dd>
            </div>

            <div className={styles.metaRow}>
              <dt className={styles.metaTerm}>{copy.saleStatusLabel}</dt>
              <dd className={styles.metaValue}>
                <MerchantStatusBadge
                  tone={saved.saleEnabled ? "success" : "error"}
                  icon={saved.saleEnabled ? "checkCircle" : "pauseCircle"}
                >
                  {saved.saleEnabled ? copy.saleEnabled : copy.saleDisabled}
                </MerchantStatusBadge>
              </dd>
            </div>

            <div className={styles.metaRow}>
              <dt className={styles.metaTerm}>{copy.categoryStatusLabel}</dt>
              <dd className={styles.metaValue}>
                <MerchantStatusBadge
                  tone={saved.categoryEnabled ? "success" : "warning"}
                  icon={saved.categoryEnabled ? "checkCircle" : "warning"}
                >
                  {saved.categoryEnabled ? copy.categoryEnabled : copy.categoryDisabled}
                </MerchantStatusBadge>
              </dd>
            </div>

            <div className={styles.metaRow}>
              <dt className={styles.metaTerm}>{copy.totalStockLabel}</dt>
              <dd className={styles.metaValue}>
                {trackingEnabled ? (
                  <span dir="ltr">{number.format(saved.onHand)}</span>
                ) : (
                  <span className={styles.fieldHint}>{copy.stockNotTracked}</span>
                )}
              </dd>
            </div>

            {trackingEnabled ? (
              <>
                <div className={styles.metaRow}>
                  <dt className={styles.metaTerm}>{copy.reservedStockLabel}</dt>
                  <dd className={styles.metaValue}>
                    {saved.reservedQuantity !== null ? (
                      <span dir="ltr">{number.format(saved.reservedQuantity)}</span>
                    ) : (
                      <span className={styles.fieldHint}>{copy.stockAvailableUnknown}</span>
                    )}
                  </dd>
                </div>

                <div className={styles.metaRow}>
                  <dt className={styles.metaTerm}>{copy.availableStockLabel}</dt>
                  <dd className={styles.metaValue} data-merchant-v2="preview-available-stock">
                    {saved.onHand <= 0 ? (
                      <MerchantStatusBadge tone="error" icon="warning">
                        {copy.outOfStock}
                      </MerchantStatusBadge>
                    ) : saved.availableQuantity === null ? (
                      <span className={styles.fieldHint}>{copy.stockAvailableUnknown}</span>
                    ) : saved.availableQuantity <= 0 ? (
                      <MerchantStatusBadge tone="error" icon="warning">
                        {copy.fullyReserved}
                      </MerchantStatusBadge>
                    ) : (
                      <MerchantStatusBadge tone="success" icon="checkCircle">
                        {copy.inStockTemplate.replace("{count}", number.format(saved.availableQuantity))}
                      </MerchantStatusBadge>
                    )}
                  </dd>
                </div>
              </>
            ) : null}

            <div className={styles.metaRow}>
              <dt className={styles.metaTerm}>{copy.storeIntakeLabel}</dt>
              <dd className={styles.metaValue}>
                <MerchantStatusBadge
                  tone={
                    storeStatus === "active"
                      ? "success"
                      : storeStatus === "paused"
                        ? "warning"
                        : storeStatus === "suspended"
                          ? "error"
                          : "info"
                  }
                  icon={
                    storeStatus === "active"
                      ? "checkCircle"
                      : storeStatus === "paused"
                        ? "pauseCircle"
                        : storeStatus === "suspended"
                          ? "lock"
                          : "clock"
                  }
                >
                  {copy.storeIntake[storeStatus]}
                </MerchantStatusBadge>
              </dd>
            </div>

            <div className={styles.metaRow}>
              <dt className={styles.metaTerm}>{copy.buyerVisibilityLabel}</dt>
              <dd className={styles.metaValue} data-merchant-v2="preview-buyer-visibility">
                <MerchantStatusBadge
                  tone={facts.visibleInCatalog ? "success" : "neutral"}
                  icon={facts.visibleInCatalog ? "eye" : "archive"}
                >
                  {facts.visibleInCatalog
                    ? copy.buyerVisibleInCatalog
                    : copy.buyerHiddenFromCatalog}
                </MerchantStatusBadge>
              </dd>
            </div>

            <div className={styles.metaRow}>
              <dt className={styles.metaTerm}>{copy.buyerAvailabilityLabel}</dt>
              <dd className={styles.metaValue} data-merchant-v2="preview-buyer-readiness">
                <MerchantStatusBadge
                  tone={
                    facts.orderReadiness === "ready"
                      ? "success"
                      : facts.orderReadiness === "unverified"
                        ? "info"
                        : "error"
                  }
                  icon={
                    facts.orderReadiness === "ready"
                      ? "checkCircle"
                      : facts.orderReadiness === "unverified"
                        ? "info"
                        : "warning"
                  }
                >
                  {facts.orderReadiness === "ready"
                    ? copy.buyerAvailable
                    : facts.orderReadiness === "unverified"
                      ? copy.buyerAvailabilityUnverified
                      : copy.buyerNotAvailable}
                </MerchantStatusBadge>
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </MerchantBottomSheet>
  );
}
