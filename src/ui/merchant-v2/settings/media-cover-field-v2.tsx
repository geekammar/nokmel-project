"use client";

import { useId, useRef, useState, type ChangeEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import { MEDIA_CONTENT_TYPES, MEDIA_MAX_BYTES } from "@/shared/media";
import {
  ApiClientError,
  clearUncertainOperation,
  getUncertainEpoch,
  hasUncertainHoldId,
} from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { uploadMediaFile } from "@/ui/media-upload";
import { useWorkspaceSlot } from "@/ui/workspace-drafts";
import { MerchantButton, MerchantIcon, MerchantNotice } from "../index";
import { classifyCoverUploadError } from "./smart-eligibility";
import styles from "./settings.module.css";

type UploadOutcome =
  | { kind: "idle" }
  | { kind: "uploading" }
  | { kind: "definite_error"; message: string }
  | { kind: "uncertain_error"; message: string }
  | { kind: "uploaded_pending_save" };

/**
 * M47 — Store Cover & Media upload control using the canonical media contract.
 *
 * Strictly separates file upload from store settings save:
 * - Never displays "Saved" before the parent settings save commits `coverMediaId`.
 * - Retries ONLY uncertain outcomes with the exact same File + operationKey.
 * - Rejects retry for definite failures (invalid format/size/permission/policy).
 * - Clears any retry handle on cover removal, new file selection, or draft discard.
 * - Holds failed attempts in memory only (zero localStorage / sessionStorage).
 */
export function MediaCoverFieldV2({
  storeId,
  currentMediaId,
  savedMediaId,
  justDetached = false,
  justSavedAttached = false,
  onUploaded,
  onRemove,
  onPendingChange,
  copy,
  v2Copy,
  errors,
  csrf,
  label,
  disabled = false,
  online = true,
  mediaAvailable = true,
}: {
  storeId: string;
  currentMediaId: string | null;
  savedMediaId: string | null;
  justDetached?: boolean;
  justSavedAttached?: boolean;
  onUploaded: (mediaId: string) => void;
  onRemove: () => void;
  onPendingChange?: (pending: boolean) => void;
  copy: CatalogCopy["common"];
  v2Copy: MerchantV2SettingsCopy;
  errors: Record<string, string>;
  csrf: string;
  label: string;
  disabled?: boolean;
  online?: boolean;
  mediaAvailable?: boolean;
}) {
  const holdSlot = useWorkspaceSlot<{ operationKey: string }>(`media-cover-hold:${storeId}`);
  const [returningHoldKey, setReturningHoldKey] = useState<string | null>(() => {
    const saved = holdSlot.read();
    if (!saved) return null;
    if (hasUncertainHoldId(`media:${storeId}:store_cover:${saved.operationKey}`)) {
      return saved.operationKey;
    }
    return null;
  });
  const [outcome, setOutcome] = useState<UploadOutcome>(() => {
    const saved = holdSlot.read();
    if (saved && hasUncertainHoldId(`media:${storeId}:store_cover:${saved.operationKey}`)) {
      return { kind: "uncertain_error", message: errorMessage(errors, "network") };
    }
    return { kind: "idle" };
  });
  const [canRetry, setCanRetry] = useState(false);
  const attemptRef = useRef<{ file: File; operationKey: string; uncertain: boolean } | null>(null);
  const activeHoldKeyRef = useRef<string | null>(returningHoldKey);
  const attemptSeq = useRef(0);
  const errorId = useId();
  const pending = outcome.kind === "uploading";
  const uploadDisabled = disabled || !online || !mediaAvailable || pending;

  function coverHoldId(operationKey: string) {
    return `media:${storeId}:store_cover:${operationKey}`;
  }

  function releaseCoverAttempt(operationKey: string | null | undefined, expectedEpoch?: number) {
    if (!operationKey) return;
    clearUncertainOperation(coverHoldId(operationKey), expectedEpoch);
    if (activeHoldKeyRef.current === operationKey) {
      activeHoldKeyRef.current = null;
    }
    if (holdSlot.read()?.operationKey === operationKey) {
      holdSlot.clear();
    }
    setReturningHoldKey((prev) => (prev === operationKey ? null : prev));
  }

  async function runUpload(file: File, operationKey: string, previouslyUncertain: boolean) {
    if (file.size === 0 || file.size > MEDIA_MAX_BYTES) {
      attemptRef.current = null;
      setCanRetry(false);
      setOutcome({ kind: "definite_error", message: errorMessage(errors, "media_invalid") });
      return;
    }
    if (!MEDIA_CONTENT_TYPES.includes(file.type as (typeof MEDIA_CONTENT_TYPES)[number])) {
      attemptRef.current = null;
      setCanRetry(false);
      setOutcome({ kind: "definite_error", message: errorMessage(errors, "media_invalid") });
      return;
    }

    const seq = ++attemptSeq.current;
    const startEpoch = getUncertainEpoch();
    attemptRef.current = { file, operationKey, uncertain: previouslyUncertain };
    activeHoldKeyRef.current = operationKey;
    setCanRetry(false);
    setOutcome({ kind: "uploading" });
    onPendingChange?.(true);

    try {
      const mediaId = await uploadMediaFile({
        storeId,
        kind: "store_cover",
        file,
        csrf,
        operationKey,
      });
      if (startEpoch !== getUncertainEpoch()) return;
      // Superseded by discard/remove/replace while in-flight: clear only this attempt's hold.
      if (attemptSeq.current !== seq) {
        releaseCoverAttempt(operationKey, startEpoch);
        return;
      }
      releaseCoverAttempt(operationKey, startEpoch);
      attemptRef.current = null;
      setCanRetry(false);
      onUploaded(mediaId);
      setOutcome({ kind: "uploaded_pending_save" });
    } catch (caught) {
      if (startEpoch !== getUncertainEpoch()) return;
      if (attemptSeq.current !== seq) {
        // Explicit discard/remove/replace superseded this attempt; never leave an orphan hold.
        releaseCoverAttempt(operationKey, startEpoch);
        return;
      }
      const code =
        caught instanceof ApiClientError
          ? caught.code
          : caught instanceof Error
            ? caught.message
            : "internal";
      const classification = classifyCoverUploadError(code, previouslyUncertain);
      const message = errorMessage(errors, code);
      if (classification === "uncertain") {
        attemptRef.current = { file, operationKey, uncertain: true };
        activeHoldKeyRef.current = operationKey;
        holdSlot.write({ operationKey });
        setCanRetry(true);
        setOutcome({ kind: "uncertain_error", message });
      } else {
        releaseCoverAttempt(operationKey, startEpoch);
        attemptRef.current = null;
        setCanRetry(false);
        setOutcome({ kind: "definite_error", message });
      }
    } finally {
      if (startEpoch === getUncertainEpoch() && attemptSeq.current === seq) {
        onPendingChange?.(false);
      }
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.target.value = "";
    if (!file || pending) return;
    // Replacing the file explicitly abandons any prior uncertain attempt hold and starts fresh.
    const priorKey = activeHoldKeyRef.current ?? attemptRef.current?.operationKey ?? returningHoldKey;
    attemptSeq.current += 1;
    releaseCoverAttempt(priorKey);
    attemptRef.current = null;
    setCanRetry(false);
    await runUpload(file, crypto.randomUUID(), false);
  }

  async function retryUpload() {
    const active = attemptRef.current;
    if (!active || !active.uncertain || uploadDisabled) return;
    await runUpload(active.file, active.operationKey, true);
  }

  function handleDiscardAttempt() {
    const priorKey = activeHoldKeyRef.current ?? attemptRef.current?.operationKey ?? returningHoldKey;
    attemptSeq.current += 1;
    releaseCoverAttempt(priorKey);
    attemptRef.current = null;
    setCanRetry(false);
    setOutcome({ kind: "idle" });
  }

  function handleRemove() {
    // Removing the cover explicitly abandons any prior failed/uncertain retry handle and hold.
    const priorKey = activeHoldKeyRef.current ?? attemptRef.current?.operationKey ?? returningHoldKey;
    attemptSeq.current += 1;
    releaseCoverAttempt(priorKey);
    attemptRef.current = null;
    setCanRetry(false);
    setOutcome({ kind: "idle" });
    onRemove();
  }

  const uploadedPendingSave = currentMediaId !== null && currentMediaId !== savedMediaId;
  const removalPendingSave = currentMediaId === null && savedMediaId !== null;
  const savedAttached = currentMediaId !== null && currentMediaId === savedMediaId;
  const hasError = outcome.kind === "definite_error" || outcome.kind === "uncertain_error";

  return (
    <div className={styles.field} data-merchant-v2="m47-cover-field">
      <span className={styles.fieldLabel}>{label}</span>
      {currentMediaId ? (
        <div className={styles.coverPreviewWrap}>
          {/* Authenticated tenant media route; next/image cannot proxy private cookies */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className={`media-preview ${styles.coverPreviewImg}`}
            src={`/api/media/${currentMediaId}`}
            alt=""
            decoding="async"
          />
        </div>
      ) : null}

      <div className={styles.actionRow}>
        <label
          className={`${styles.uploadLabel}${uploadDisabled ? ` ${styles.uploadLabelDisabled}` : ""}`}
          data-merchant-v2="m47-upload-trigger"
        >
          <MerchantIcon name="image" size={18} />
          <span>{pending ? copy.uploading : copy.upload}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => void handleFileChange(event)}
            disabled={uploadDisabled}
            aria-invalid={hasError ? true : undefined}
            aria-describedby={hasError ? errorId : undefined}
            className={styles.srOnly}
          />
        </label>
        {currentMediaId ? (
          <MerchantButton
            variant="secondary"
            compact
            onClick={handleRemove}
            disabled={disabled || pending}
            data-merchant-v2="m47-remove-cover"
          >
            {v2Copy.coverRemoveAction}
          </MerchantButton>
        ) : null}
        {canRetry && outcome.kind === "uncertain_error" ? (
          <MerchantButton
            variant="secondary"
            compact
            onClick={() => void retryUpload()}
            disabled={uploadDisabled}
            data-merchant-v2="m47-retry-upload"
          >
            <MerchantIcon name="refresh" size={16} />
            <span>{v2Copy.coverRetryAction}</span>
          </MerchantButton>
        ) : null}
        {outcome.kind === "uncertain_error" ? (
          <MerchantButton
            variant="secondary"
            compact
            onClick={handleDiscardAttempt}
            disabled={disabled || pending}
            data-merchant-v2="m47-discard-upload"
          >
            <span>{v2Copy.discardAction}</span>
          </MerchantButton>
        ) : null}
      </div>

      <p className={styles.noteText}>
        {pending
          ? copy.uploading
          : !mediaAvailable
            ? errorMessage(errors, "upload_disabled")
            : !online
              ? v2Copy.coverOfflineHint
              : v2Copy.coverLimitsHint}
      </p>
      {currentMediaId ? <p className={styles.noteText}>{v2Copy.coverRemoveHint}</p> : null}

      {outcome.kind === "definite_error" ? (
        <MerchantNotice
          className={`field-error ${styles.noticeIsolate}`}
          id={errorId}
          tone="error"
          icon="error"
          role="alert"
          data-merchant-v2="m47-upload-error"
        >
          <strong>{v2Copy.coverUploadFailedTitle}:</strong> {outcome.message}
        </MerchantNotice>
      ) : null}

      {outcome.kind === "uncertain_error" ? (
        <MerchantNotice
          className={`field-error ${styles.noticeIsolate}`}
          id={errorId}
          tone="warning"
          icon="warning"
          role="alert"
          data-merchant-v2="m47-upload-uncertain"
        >
          <strong>{v2Copy.coverUploadUncertainTitle}:</strong> {outcome.message}{" "}
          {v2Copy.coverUploadUncertainBody} {v2Copy.coverMemoryRecoveryNote}
        </MerchantNotice>
      ) : null}

      {uploadedPendingSave ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="info"
          icon="info"
          role="status"
          data-merchant-v2="m47-pending-save"
        >
          {v2Copy.coverUploadedPendingSave}
        </MerchantNotice>
      ) : removalPendingSave ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="warning"
          icon="warning"
          role="status"
          data-merchant-v2="m47-removal-pending"
        >
          {v2Copy.coverRemovalPendingSave}
        </MerchantNotice>
      ) : justDetached ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="success"
          role="status"
          data-merchant-v2="m47-detached-saved"
        >
          {v2Copy.coverDetachedSuccess}
        </MerchantNotice>
      ) : savedAttached && justSavedAttached ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="success"
          role="status"
          data-merchant-v2="m47-saved-attached"
        >
          {v2Copy.coverSavedAttached}
        </MerchantNotice>
      ) : savedAttached ? (
        <p className={styles.noteText} data-merchant-v2="m47-saved-attached">
          {v2Copy.coverSavedAttached}
        </p>
      ) : null}
    </div>
  );
}
