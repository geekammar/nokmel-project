"use client";

import type { MerchantV2CatalogCopy } from "@/i18n/merchant-v2-catalog";
import { MerchantBottomSheet, MerchantButton, MerchantIcon, MerchantNotice } from "../index";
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
        <div className={styles.formActions} data-merchant-v2="archive-sheet-actions">
          <MerchantButton
            variant="destructive"
            fullWidth
            loading={pending}
            disabled={disabled || pending}
            onClick={onConfirm}
            data-merchant-v2="confirm-archive-button"
          >
            <MerchantIcon name="archive" size={18} />
            <span>{copy.confirm}</span>
          </MerchantButton>
          <MerchantButton
            variant="secondary"
            fullWidth
            disabled={pending}
            onClick={onClose}
          >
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
      </div>
    </MerchantBottomSheet>
  );
}
