"use client";

import { useSyncExternalStore } from "react";
import type { Locale } from "@/i18n/locale";
import { merchantV2PlatformCopy } from "@/i18n/merchant-v2-platform";
import { hasPendingStoreWrite, subscribePendingStoreWrite } from "../../api";
import { MerchantBottomSheet } from "../components/bottom-sheet";
import { MerchantButton } from "../components/button";
import { MerchantNotice } from "../components/status-indicator";
import styles from "./platform.module.css";

/**
 * M89 — Voluntary Safe Application Update confirmation sheet.
 * Reactively observes `hasPendingStoreWrite()` via useSyncExternalStore AND
 * re-checks synchronously inside confirm before triggering reload.
 */
export function SafeUpdateSheetV2({
  locale,
  open,
  onClose,
  onConfirmReload,
}: {
  locale: Locale;
  open: boolean;
  onClose: () => void;
  onConfirmReload: () => void;
}) {
  const copy = merchantV2PlatformCopy[locale].update;
  const hasPending = useSyncExternalStore(
    subscribePendingStoreWrite,
    hasPendingStoreWrite,
    () => false,
  );

  function handleConfirm() {
    // Re-check synchronously at confirmation time in case a mutation began
    // after the sheet was opened.
    if (hasPendingStoreWrite()) return;
    onConfirmReload();
  }

  return (
    <div data-merchant-v2-scope="">
      <MerchantBottomSheet
        open={open}
        onClose={onClose}
        title={copy.sheetTitle}
        closeLabel={copy.sheetClose}
        footer={
          <div className={styles.sheetFooter}>
            <MerchantButton
              type="button"
              variant="primary"
              fullWidth
              disabled={hasPending}
              onClick={handleConfirm}
              data-merchant-v2="m89-confirm-reopen"
            >
              {copy.confirmButton}
            </MerchantButton>
            <MerchantButton
              type="button"
              variant="secondary"
              fullWidth
              onClick={onClose}
              data-merchant-v2="m89-cancel-reopen"
            >
              {copy.cancelButton}
            </MerchantButton>
          </div>
        }
      >
        <div className={styles.sheetBody} data-merchant-v2="m89-update-sheet">
          {hasPending ? (
            <MerchantNotice
              tone="warning"
              icon="warning"
              role="alert"
              title={copy.pendingTitle}
              data-merchant-v2="m89-pending-warning"
            >
              {copy.pendingBody}
            </MerchantNotice>
          ) : (
            <MerchantNotice
              tone="info"
              icon="info"
              role="status"
              title={copy.sheetWarningTitle}
              data-merchant-v2="m89-unsaved-warning"
            >
              {copy.sheetWarningBody}
            </MerchantNotice>
          )}
          <p className={styles.sheetMeta}>{copy.revisionLabel}</p>
        </div>
      </MerchantBottomSheet>
    </div>
  );
}
