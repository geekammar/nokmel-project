"use client";

import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import { localizedCategoryName } from "@/shared/category-name";
import { formatMoneyMinor, parseMoneyInput, parseStockInput } from "@/ui/money";
import {
  MerchantBottomSheet,
  MerchantButton,
  MerchantIcon,
  MerchantLinkButton,
  MerchantNotice,
  MerchantStatusBadge,
} from "../index";
import {
  productAvailabilityMeta,
  productAvailabilityOf,
  productPublishStatusMeta,
  type ProductPublishStatus,
} from "./product-status-meta";
import styles from "./catalog.module.css";

export function ProductPreviewSheet({
  open,
  onClose,
  locale,
  storeId,
  storeStatus,
  productName,
  productNameLocale,
  description,
  descriptionLocale,
  priceInput,
  priceMinorFallback,
  currency,
  category,
  stockInput,
  trackingEnabled,
  saleEnabled,
  status,
  primaryImageMediaId,
  dirty,
  canPublish,
  publishing,
  publishLabel,
  onPublish,
  labels,
  copy,
}: {
  open: boolean;
  onClose: () => void;
  locale: "ar" | "en";
  storeId: string;
  storeStatus: "draft" | "active" | "paused" | "suspended";
  productName: string;
  productNameLocale?: "ar" | "en" | null;
  description: string;
  descriptionLocale?: "ar" | "en" | null;
  priceInput: string;
  priceMinorFallback: number;
  currency: "EGP";
  category: { nameAr: string; nameEn: string; enabled: boolean } | null;
  stockInput: string;
  trackingEnabled: boolean;
  saleEnabled: boolean;
  status: ProductPublishStatus;
  primaryImageMediaId: string | null;
  dirty: boolean;
  canPublish: boolean;
  publishing: boolean;
  publishLabel: string;
  onPublish: () => void;
  labels: CatalogCopy["labels"];
  copy: MerchantV2CatalogCopy["preview"];
}) {
  const number = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en");
  const parsedPrice = parseMoneyInput(priceInput);
  const priceMinor = parsedPrice && parsedPrice > 0 ? parsedPrice : priceMinorFallback;
  const parsedStock = parseStockInput(stockInput);
  const onHand = parsedStock ?? 0;
  const publishMeta = productPublishStatusMeta(status);
  const categoryEnabled = category ? category.enabled : true;
  const availability = productAvailabilityOf(
    { status, categoryEnabled, saleEnabled, onHand },
    trackingEnabled,
  );
  const availabilityMeta = productAvailabilityMeta(availability);
  const buyerCanOrderNow =
    status === "published" &&
    storeStatus === "active" &&
    categoryEnabled &&
    saleEnabled &&
    (!trackingEnabled || onHand > 0);

  return (
    <MerchantBottomSheet
      open={open}
      onClose={onClose}
      title={copy.sheetTitle}
      closeLabel={copy.close}
      footer={
        <div className={styles.compactStack}>
          {canPublish ? (
            <MerchantButton
              variant="primary"
              fullWidth
              loading={publishing}
              disabled={dirty || publishing}
              onClick={onPublish}
              data-merchant-v2="preview-publish-button"
            >
              <MerchantIcon name="checkCircle" size={18} />
              <span>{publishLabel}</span>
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
        {primaryImageMediaId ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            className={styles.previewHeroImage}
            src={`/api/media/${primaryImageMediaId}`}
            alt={productName}
          />
        ) : (
          <div className={styles.previewPlaceholder} role="img" aria-label={copy.noImage}>
            <MerchantIcon name="image" size={28} />
            <span>{copy.noImage}</span>
          </div>
        )}

        <div className={styles.compactStack} style={{ gap: 4 }}>
          <h3 className={styles.previewTitle}>
            <bdi lang={productNameLocale ?? undefined} dir="auto">
              {productName}
            </bdi>
          </h3>
          {category ? (
            <p className={styles.fieldHint}>
              <bdi dir="auto">{localizedCategoryName(category.nameAr, category.nameEn, locale)}</bdi>
            </p>
          ) : null}
          <p className={styles.previewPrice}>
            <bdi dir="auto">{formatMoneyMinor(priceMinor, locale, currency)}</bdi>
          </p>
          <p className={styles.previewDescription}>
            {description.trim() ? (
              <bdi lang={descriptionLocale ?? undefined} dir="auto">
                {description}
              </bdi>
            ) : (
              <span className={styles.fieldHint}>{copy.noDescription}</span>
            )}
          </p>
        </div>

        {status === "draft" ? (
          <MerchantNotice tone="info" icon="clock">
            {copy.draftNotLive}
          </MerchantNotice>
        ) : status === "archived" ? (
          <MerchantNotice tone="neutral" icon="archive">
            {copy.archivedNotLive}
          </MerchantNotice>
        ) : null}

        {dirty && canPublish ? (
          <MerchantNotice tone="warning" icon="warning">
            {copy.dirtyHint}
          </MerchantNotice>
        ) : null}

        <dl className={styles.metaGrid}>
          <div className={styles.metaRow}>
            <dt className={styles.metaTerm}>{copy.publishStatusLabel}</dt>
            <dd className={styles.metaValue}>
              <MerchantStatusBadge tone={publishMeta.tone} icon={publishMeta.icon}>
                {labels.productStatus[status]}
              </MerchantStatusBadge>
            </dd>
          </div>
          <div className={styles.metaRow}>
            <dt className={styles.metaTerm}>{copy.saleStatusLabel}</dt>
            <dd className={styles.metaValue}>
              <MerchantStatusBadge
                tone={saleEnabled ? "success" : "error"}
                icon={saleEnabled ? "checkCircle" : "pauseCircle"}
              >
                {saleEnabled ? copy.saleEnabled : copy.saleDisabled}
              </MerchantStatusBadge>
            </dd>
          </div>
          <div className={styles.metaRow}>
            <dt className={styles.metaTerm}>{copy.stockStatusLabel}</dt>
            <dd className={styles.metaValue}>
              {trackingEnabled ? (
                <MerchantStatusBadge
                  tone={onHand > 0 ? "success" : "error"}
                  icon={onHand > 0 ? "checkCircle" : "warning"}
                >
                  {onHand > 0
                    ? copy.inStockTemplate.replace("{count}", number.format(onHand))
                    : copy.outOfStock}
                </MerchantStatusBadge>
              ) : (
                <span className={styles.fieldHint}>{copy.stockNotTracked}</span>
              )}
            </dd>
          </div>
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
            <dt className={styles.metaTerm}>{copy.buyerAvailabilityLabel}</dt>
            <dd className={styles.metaValue}>
              <MerchantStatusBadge
                tone={buyerCanOrderNow ? "success" : availabilityMeta.tone}
                icon={buyerCanOrderNow ? "checkCircle" : "info"}
              >
                {buyerCanOrderNow ? copy.buyerAvailable : copy.buyerNotAvailable}
              </MerchantStatusBadge>
            </dd>
          </div>
        </dl>
      </div>
    </MerchantBottomSheet>
  );
}
