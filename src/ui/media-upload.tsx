"use client";

import { useId, useState, type ChangeEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { MEDIA_CONTENT_TYPES, MEDIA_MAX_BYTES } from "@/shared/media";
import type { CatalogCopy } from "@/i18n/catalog";

type UploadResult = {
  media: { id: string; visibility: "private" | "public" };
};

export function MediaUploadField({
  storeId,
  kind,
  currentMediaId,
  onUploaded,
  onPendingChange,
  copy,
  errors,
  csrf,
  label,
  hint,
  disabled = false,
  remaining,
}: {
  storeId: string;
  kind: "store_cover" | "product_image";
  currentMediaId: string | null;
  onUploaded: (mediaId: string) => void;
  onPendingChange?: (pending: boolean) => void;
  copy: CatalogCopy["common"];
  errors: Record<string, string>;
  csrf: string;
  label: string;
  hint: string;
  disabled?: boolean;
  remaining?: number;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const errorId = useId();

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    if (!files.length || pending) return;
    setError(null);
    setStatus(null);
    if (files.length > (remaining ?? 1) || files.some((file) => file.size === 0 || file.size > MEDIA_MAX_BYTES)) {
      setError(errorMessage(errors, "media_invalid"));
      event.target.value = "";
      return;
    }
    if (files.some((file) => !MEDIA_CONTENT_TYPES.includes(file.type as (typeof MEDIA_CONTENT_TYPES)[number]))) {
      setError(errorMessage(errors, "media_invalid"));
      event.target.value = "";
      return;
    }
    setPending(true);
    onPendingChange?.(true);
    try {
      for (const file of files) {
        onUploaded(await uploadMediaFile({ storeId, kind, file, csrf }));
      }
      setStatus(copy.saved);
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
      onPendingChange?.(false);
      event.target.value = "";
    }
  }

  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {currentMediaId ? (
        <img className="media-preview" src={`/api/media/${currentMediaId}`} alt="" />
      ) : null}
      <label className={`button button-secondary upload-button${disabled || pending ? " is-disabled" : ""}`}>
        {pending ? copy.uploading : copy.upload}
        <input
          type="file"
          multiple={remaining !== undefined}
          accept="image/png,image/jpeg,image/webp"
          onChange={upload}
          disabled={disabled || pending}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className="visually-hidden"
        />
      </label>
      <p className="form-note">{pending ? copy.uploading : hint}</p>
      {error ? (
        <p className="field-error" id={errorId} role="alert">
          <svg
            viewBox="0 0 24 24"
            width={18}
            height={18}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7.5v5" />
            <path d="M12 16.2v.3" />
          </svg>
          <span>{error}</span>
        </p>
      ) : null}
      {status ? <p className="form-success" role="status">{status}</p> : null}
    </div>
  );
}

export async function uploadMediaFile({
  storeId, kind, file, csrf, operationKey, onSending, timeoutMs,
}: {
  storeId: string;
  kind: "store_cover" | "product_image";
  file: File;
  csrf: string;
  operationKey?: string;
  onSending?: () => void;
  timeoutMs?: number;
}): Promise<string> {
  const dataBase64 = await toBase64(file);
  const resolvedKey = operationKey ?? crypto.randomUUID();
  onSending?.();
  const result = await postJson<UploadResult>(
    `/api/stores/${storeId}/media`,
    {
      kind,
      filename: file.name,
      contentType: file.type,
      dataBase64,
      operationKey: resolvedKey,
    },
    {
      csrf,
      timeoutMs,
      uncertainHold: {
        id: `media:${storeId}:${kind}:${resolvedKey}`,
        scope: storeId,
        domain: "media_upload",
      },
    },
  );
  return result.media.id;
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("file_read_failed"));
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      if (comma < 0) {
        reject(new Error("file_read_failed"));
        return;
      }
      resolve(result.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}
