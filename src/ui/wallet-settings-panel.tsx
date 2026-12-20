"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError } from "./api";
import { errorMessage } from "./error-message";
import { MerchantEditRecovery } from "./merchant-edit-save";
import { useSettingsEditSave } from "./settings-edit-save";
import type { CatalogCopy } from "@/i18n/catalog";
import { StateMessage } from "./state-message";
import type { PaymentsCopy } from "@/i18n/payments";

type Settings = {
  enabled: boolean;
  recipientName: string;
  recipientPhone: string;
  instructionsAr: string;
  instructionsEn: string;
  expiryHours: number;
  revision: number;
};

export function WalletSettingsPanel({
  storeId,
  settings,
  csrf,
  common,
  copy,
  errors,
  disabled,
  pickupImpact,
}: {
  storeId: string;
  settings: Settings;
  csrf: string;
  common: CatalogCopy["common"];
  copy: PaymentsCopy["wallet"];
  errors: Record<string, string>;
  disabled: boolean;
  pickupImpact?: string;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(settings.enabled);
  // Once the fields are shown they stay visible until a save completes, so a
  // merchant unchecking the enable box can still save the disabled state.
  const [editing, setEditing] = useState(settings.enabled);
  const [recipientName, setRecipientName] = useState(settings.recipientName);
  const [recipientPhone, setRecipientPhone] = useState(settings.recipientPhone);
  const [instructionsAr, setInstructionsAr] = useState(settings.instructionsAr);
  const [instructionsEn, setInstructionsEn] = useState(settings.instructionsEn);
  const [expiryHours, setExpiryHours] = useState(String(settings.expiryHours));
  const [revision, setRevision] = useState(settings.revision);
  const mutation = useSettingsEditSave<Settings & { id: string; storeId: string }>({
    endpoint: `/api/stores/${storeId}/wallet`, storeId, csrf,
  });
  const pending = mutation.pending;
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const showFields = editing;

  const body = { enabled, recipientName, recipientPhone, instructionsAr, instructionsEn,
    expiryHours: Number(expiryHours), expectedRevision: revision };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || mutation.blocked(body)) return;
    setError(null);
    setFieldError(null);
    setStatus(null);
    const result = await mutation.save(body);
    if (result.kind === "saved") {
      setRevision(result.row.revision);
      setEnabled(result.row.enabled);
      setEditing(result.row.enabled);
      setRecipientName(result.row.recipientName);
      setRecipientPhone(result.row.recipientPhone);
      setInstructionsAr(result.row.instructionsAr);
      setInstructionsEn(result.row.instructionsEn);
      setExpiryHours(String(result.row.expiryHours));
      setStatus(copy.saved);
      router.refresh();
    } else if (result.kind === "error") {
      const caught = result.error;
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
    }
  }

  return (
    <form className="form-card wallet-panel" onSubmit={submit} onChange={() => setStatus(null)} noValidate>
      <h2>{copy.title}</h2>
      <p className="muted">{copy.description}</p>

      {!showFields ? (
        <div className="wallet-summary">
          <div className="wallet-summary-row">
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
              style={{ color: "var(--info)" }}
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M12 11v5" />
              <path d="M12 8v.2" />
            </svg>
            <span>
              <span className="wallet-summary-label">{copy.summaryTitle}</span>
              {" — "}
              <span className="wallet-summary-detail">{copy.summaryDetail}</span>
            </span>
          </div>
          {!disabled ? (
            <button
              className="button"
              type="button"
              onClick={() => {
                setEnabled(true);
                setEditing(true);
                setError(null);
                setStatus(null);
              }}
            >
              {copy.activate}
            </button>
          ) : null}
        </div>
      ) : (
        <>
          <label className="check-field">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
              disabled={disabled || pending || Boolean(mutation.recovery)}
            />
            <span>{copy.enabled}</span>
          </label>
          {/* Fields appear when activation is requested, in the same order the
              accreditation/verification flow uses: recipient, instructions,
              deadline. The API payload and validation are unchanged. */}
          <div className="field-row">
            <div className="field">
              <label htmlFor="wallet-recipient-name">{copy.recipientName}</label>
              <input
                id="wallet-recipient-name"
                maxLength={80}
                required
                value={recipientName}
                onChange={(event) => setRecipientName(event.target.value)}
                aria-invalid={fieldError === "recipientName" || undefined}
                disabled={disabled || pending || Boolean(mutation.recovery)}
                dir="auto"
              />
            </div>
            <div className="field">
              <label htmlFor="wallet-recipient-phone">{copy.recipientPhone}</label>
              <input
                id="wallet-recipient-phone"
                type="tel"
                inputMode="tel"
                dir="ltr"
                maxLength={20}
                required
                value={recipientPhone}
                onChange={(event) => setRecipientPhone(event.target.value)}
                aria-invalid={fieldError === "recipientPhone" || undefined}
                disabled={disabled || pending || Boolean(mutation.recovery)}
              />
            </div>
          </div>
          <div className="field-row">
            <div className="field">
              <label htmlFor="wallet-instructions-ar">{copy.instructionsAr}</label>
              <textarea
                id="wallet-instructions-ar"
                lang="ar"
                dir="rtl"
                rows={3}
                maxLength={320}
                value={instructionsAr}
                onChange={(event) => setInstructionsAr(event.target.value)}
                aria-invalid={fieldError === "instructionsAr" || undefined}
                disabled={disabled || pending || Boolean(mutation.recovery)}
              />
            </div>
            <div className="field">
              <label htmlFor="wallet-instructions-en">{copy.instructionsEn}</label>
              <textarea
                id="wallet-instructions-en"
                lang="en"
                dir="ltr"
                rows={3}
                maxLength={320}
                value={instructionsEn}
                onChange={(event) => setInstructionsEn(event.target.value)}
                aria-invalid={fieldError === "instructionsEn" || undefined}
                disabled={disabled || pending || Boolean(mutation.recovery)}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="wallet-expiry">{copy.expiryHours}</label>
            <input
              id="wallet-expiry"
              type="number"
              inputMode="numeric"
              min={1}
              max={168}
              required
              value={expiryHours}
              onChange={(event) => setExpiryHours(event.target.value)}
              aria-invalid={fieldError === "expiryHours" || undefined}
              disabled={disabled || pending || Boolean(mutation.recovery)}
            />
            <p className="form-note">{copy.expiryHint}</p>
          </div>
          <p className="form-note">{copy.mobileHint}</p>
          {!enabled ? <p className="form-notice">{pickupImpact ?? copy.disabledHint}</p> : null}
          <button className="button" type="submit" disabled={disabled || pending || mutation.blocked(body)}>
            {mutation.label(common, copy.save)}
          </button>
        </>
      )}
      <MerchantEditRecovery copy={common.editRecovery} recovery={mutation.recovery} blocked={mutation.blocked(body)} />
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {status ? <StateMessage kind="success">{status}</StateMessage> : null}
    </form>
  );
}
