"use client";

import type { MerchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import {
  MerchantBottomSheet,
  MerchantButton,
  MerchantIcon,
  MerchantLinkButton,
  MerchantNotice,
} from "../index";
import styles from "./catalog.module.css";

export function ProductArchiveSheet({
  open,
  onClose,
  onConfirm,
  productName,
  productNameLocale,
  imageMediaId,
  pending,
  disabled,
  dirty,
  error,
  recovery,
  onRetry,
  reviewHref,
  retryLabel,
  reviewLabel,
  copy,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  productName: string;
  productNameLocale?: "ar" | "en" | null;
  imageMediaId: string | null;
  pending: boolean;
  disabled: boolean;
  dirty?: boolean;
  error?: string | null;
  recovery?: { kind: "unknown" | "review"; title: string } | null;
  onRetry?: () => void;
  reviewHref?: string;
  retryLabel?: string;
  reviewLabel?: string;
  copy: MerchantV2CatalogCopy["archive"];
}) {
  return (
    <MerchantBottomSheet
      open={open}
      onClose={() => {
        if (!pending) onClose();
      }}
      title={copy.sheetTitle}
      closeLabel={copy.close}
      footer={
        <div className={styles.compactStack} data-merchant-v2="archive-sheet-actions">
          {recovery ? (
            <>
              {recovery.kind === "unknown" && onRetry && retryLabel ? (
                <MerchantButton
                  variant="primary"
                  fullWidth
                  loading={pending}
                  disabled={pending}
                  onClick={onRetry}
                  data-merchant-v2="archive-retry-button"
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
          ) : (
            <MerchantButton
              variant="destructive"
              fullWidth
              loading={pending}
              disabled={disabled || pending || Boolean(dirty)}
              onClick={onConfirm}
              data-merchant-v2="confirm-archive-button"
            >
              <MerchantIcon name="archive" size={18} />
              <span>{copy.confirm}</span>
            </MerchantButton>
          )}
          <MerchantButton variant="secondary" fullWidth disabled={pending} onClick={onClose}>
            {copy.cancel}
          </MerchantButton>
        </div>
      }
    >
      <div className={styles.compactStack} data-merchant-v2="m26-archive-sheet">
        <div className={styles.archiveProductCard}>
          {imageMediaId ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className={styles.thumb}
              src={`/api/media/${imageMediaId}`}
              alt=""
              width={56}
              height={56}
            />
          ) : (
            <span className={styles.thumbPlaceholder} aria-hidden="true">
              <MerchantIcon name="image" size={22} />
            </span>
          )}
          <strong className={styles.categoryTitle}>
            <bdi lang={productNameLocale ?? undefined} dir="auto">
              {productName}
            </bdi>
          </strong>
        </div>

        <MerchantNotice tone="warning" icon="archive" title={copy.impactNotDeleted}>
          <ul className={styles.impactList}>
            <li>{copy.impactCatalog}</li>
            <li>{copy.impactOrders}</li>
          </ul>
        </MerchantNotice>

        {dirty ? (
          <MerchantNotice tone="warning" icon="warning">
            {copy.dirtyHint}
          </MerchantNotice>
        ) : null}

        {error ? (
          <MerchantNotice tone="error" icon="error" data-merchant-v2="archive-error-notice">
            {error}
          </MerchantNotice>
        ) : null}

        {recovery ? (
          <MerchantNotice tone="warning" icon="warning" title={recovery.title} />
        ) : null}
      </div>
    </MerchantBottomSheet>
  );
}
