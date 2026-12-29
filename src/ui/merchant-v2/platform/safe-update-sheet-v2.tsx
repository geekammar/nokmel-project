"use client";

import { useSyncExternalStore } from "react";
import type { Locale } from "@/i18n/locale";
import { merchantV2PlatformCopy } from "@/i18n/merchant-v2-platform";
import {
  getUncertainDomainsKey,
  hasPendingStoreWrite,
  hasUncertainOperation,
  subscribePendingStoreWrite,
  subscribeUncertainOperations,
} from "../../api";
import { MerchantBottomSheet } from "../components/bottom-sheet";
import { MerchantButton } from "../components/button";
import { MerchantNotice } from "../components/status-indicator";
import styles from "./platform.module.css";

/**
 * M89 — Voluntary Safe Application Update confirmation sheet.
 * Strictly separates:
 * 1. Offline (`!online`)
 * 2. Active HTTP request in progress (`hasPendingStoreWrite()`)
 * 3. Settled-but-uncertain recovery hold (`hasUncertainOperation(scope)`)
 * 4. Unsaved draft warning (confirm enabled, explicit consent)
 * Re-checks live browser & memory guards synchronously inside confirm.
 */
export function SafeUpdateSheetV2({
  locale,
  open,
  online,
  resumeReady,
  scope,
  onClose,
  onConfirmReload,
}: {
  locale: Locale;
  open: boolean;
  online: boolean;
  resumeReady: boolean;
  scope: string | null;
  onClose: () => void;
  onConfirmReload: () => void;
}) {
  const copy = merchantV2PlatformCopy[locale].update;
  const hasPending = useSyncExternalStore(
    subscribePendingStoreWrite,
    hasPendingStoreWrite,
    () => false,
  );
  const uncertainDomainsKey = useSyncExternalStore(
    subscribeUncertainOperations,
    () => getUncertainDomainsKey(scope),
    () => "",
  );
  const hasUncertain = uncertainDomainsKey.length > 0;
  const domainLabels = hasUncertain
    ? uncertainDomainsKey
        .split(",")
        .map((key) => copy.domains[key as keyof typeof copy.domains] ?? key)
        .join(locale === "ar" ? "، " : ", ")
    : "";

  const blocked = !online || !resumeReady || hasPending || hasUncertain;

  function handleConfirm() {
    // Re-check live runtime state synchronously at confirmation time rather
    // than trusting potentially stale React props.
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (!resumeReady) return;
    if (hasPendingStoreWrite()) return;
    if (hasUncertainOperation(scope)) return;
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
              disabled={blocked}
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
          {!online ? (
            <MerchantNotice
              tone="warning"
              icon="warning"
              role="alert"
              title={copy.offlineTitle}
              data-merchant-v2="m89-offline-warning"
            >
              {copy.offlineBody}
            </MerchantNotice>
          ) : hasPending ? (
            <MerchantNotice
              tone="warning"
              icon="warning"
              role="alert"
              title={copy.pendingTitle}
              data-merchant-v2="m89-pending-warning"
            >
              {copy.pendingBody}
            </MerchantNotice>
          ) : hasUncertain ? (
            <MerchantNotice
              tone="warning"
              icon="warning"
              role="alert"
              title={copy.uncertainTitle}
              data-merchant-v2="m89-uncertain-warning"
            >
              {copy.uncertainBody.replace("{domains}", domainLabels)}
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
