"use client";

import { useId, useRef, useState, type ChangeEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import { MEDIA_CONTENT_TYPES, MEDIA_MAX_BYTES } from "@/shared/media";
import { errorMessage } from "@/ui/error-message";
import { uploadMediaFile } from "@/ui/media-upload";
import { MerchantButton, MerchantIcon, MerchantNotice } from "../index";
import styles from "./settings.module.css";

/**
 * M47 — Store Cover & Media upload control using the canonical media contract.
 * Keeps failed File + operationKey in memory for safe idempotent retry.
 */
export function MediaCoverFieldV2({
  storeId,
  currentMediaId,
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
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const failedAttempt = useRef<{ file: File; operationKey: string } | null>(null);
  const errorId = useId();
  const uploadDisabled = disabled || !online || !mediaAvailable || pending;

  async function runUpload(file: File, operationKey: string) {
    setError(null);
    setStatus(null);
    if (file.size === 0 || file.size > MEDIA_MAX_BYTES) {
      failedAttempt.current = null;
      setCanRetry(false);
      setError(errorMessage(errors, "media_invalid"));
      return;
    }
    if (!MEDIA_CONTENT_TYPES.includes(file.type as (typeof MEDIA_CONTENT_TYPES)[number])) {
      failedAttempt.current = null;
      setCanRetry(false);
      setError(errorMessage(errors, "media_invalid"));
      return;
    }
    failedAttempt.current = { file, operationKey };
    setCanRetry(false);
    setPending(true);
    onPendingChange?.(true);
    try {
      const mediaId = await uploadMediaFile({
        storeId,
        kind: "store_cover",
        file,
        csrf,
        operationKey,
      });
      failedAttempt.current = null;
      setCanRetry(false);
      onUploaded(mediaId);
      setStatus(copy.saved);
    } catch (caught) {
      setCanRetry(true);
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
      onPendingChange?.(false);
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.target.value = "";
    if (!file || pending) return;
    await runUpload(file, crypto.randomUUID());
  }

  async function retryUpload() {
    if (!failedAttempt.current || uploadDisabled) return;
    await runUpload(failedAttempt.current.file, failedAttempt.current.operationKey);
  }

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
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            className={styles.srOnly}
          />
        </label>
        {currentMediaId ? (
          <MerchantButton
            variant="secondary"
            compact
            onClick={onRemove}
            disabled={disabled || pending}
            data-merchant-v2="m47-remove-cover"
          >
            {v2Copy.coverRemoveAction}
          </MerchantButton>
        ) : null}
        {canRetry && error ? (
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

      {error ? (
        <MerchantNotice
          className={`field-error ${styles.noticeIsolate}`}
          id={errorId}
          tone="error"
          icon="error"
          role="alert"
          data-merchant-v2="m47-upload-error"
        >
          <strong>{v2Copy.coverUploadFailedTitle}:</strong> {error}
        </MerchantNotice>
      ) : null}
      {status ? (
        <MerchantNotice className={styles.noticeIsolate} tone="success" role="status">
          {status}
        </MerchantNotice>
      ) : null}
    </div>
  );
}
