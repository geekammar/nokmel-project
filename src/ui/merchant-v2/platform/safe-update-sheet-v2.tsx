"use client";

import { useState, useSyncExternalStore } from "react";
import type { Locale } from "@/i18n/locale";
import { merchantV2PlatformCopy } from "@/i18n/merchant-v2-platform";
import {
  getUncertainDomainsKey,
  hasOtherScopeUncertainOperation,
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
 * 3. Settled-but-uncertain recovery hold in current store (`hasUncertainOperation(scope)`)
 * 4. Generic, non-leaking unresolved hold in another store (`hasOtherScopeUncertainOperation(scope)`)
 * 5. Unsaved draft warning (confirm enabled, explicit consent)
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
  onConfirmReload: (allowDiscardOtherScope?: boolean) => void;
}) {
  const copy = merchantV2PlatformCopy[locale].update;
  const [ackOtherScope, setAckOtherScope] = useState(false);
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
  const hasOtherScopeUncertain = useSyncExternalStore(
    subscribeUncertainOperations,
    () => hasOtherScopeUncertainOperation(scope),
    () => false,
  );
  const hasUncertain = uncertainDomainsKey.length > 0;
  const domainLabels = hasUncertain
    ? uncertainDomainsKey
        .split(",")
        .map((key) => copy.domains[key as keyof typeof copy.domains] ?? key)
        .join(locale === "ar" ? "، " : ", ")
    : "";

  const otherScopeBlocked = !hasUncertain && hasOtherScopeUncertain && !ackOtherScope;
  const blocked = !online || !resumeReady || hasPending || hasUncertain || otherScopeBlocked;

  function handleConfirm() {
    // Re-check live runtime state synchronously at confirmation time rather
    // than trusting potentially stale React props.
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (!resumeReady) return;
    if (hasPendingStoreWrite()) return;
    if (hasUncertainOperation(scope)) return;
    if (hasOtherScopeUncertainOperation(scope) && !ackOtherScope) return;
    onConfirmReload(ackOtherScope);
  }

  return (
    <div data-merchant-v2-scope="">
      <MerchantBottomSheet
        open={open}
        onClose={() => {
          setAckOtherScope(false);
          onClose();
        }}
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
              onClick={() => {
                setAckOtherScope(false);
                onClose();
              }}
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
          ) : hasOtherScopeUncertain ? (
            <>
              <MerchantNotice
                tone="warning"
                icon="warning"
                role="alert"
                title={copy.otherScopeTitle}
                data-merchant-v2="m89-other-scope-warning"
              >
                {copy.otherScopeBody}
              </MerchantNotice>
              <label style={{ display: "flex", alignItems: "flex-start", gap: "0.625rem", minHeight: "44px", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={ackOtherScope}
                  onChange={(event) => setAckOtherScope(event.target.checked)}
                  data-merchant-v2="m89-other-scope-ack"
                  style={{ marginTop: "0.25rem", minWidth: "20px", minHeight: "20px" }}
                />
                <span>{copy.otherScopeAcknowledge}</span>
              </label>
            </>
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
