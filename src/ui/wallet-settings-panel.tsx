"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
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

type SaveResponse = {
  settings: Settings;
};

export function WalletSettingsPanel({
  storeId,
  settings,
  csrf,
  copy,
  errors,
  disabled,
}: {
  storeId: string;
  settings: Settings;
  csrf: string;
  copy: PaymentsCopy["wallet"];
  errors: Record<string, string>;
  disabled: boolean;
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
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const showFields = editing;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    setPending(true);
    setError(null);
    setFieldError(null);
    setStatus(null);
    try {
      const result = await postJson<SaveResponse>(
        `/api/stores/${storeId}/wallet`,
        {
          enabled,
          recipientName,
          recipientPhone,
          instructionsAr,
          instructionsEn,
          expiryHours: Number(expiryHours),
          expectedRevision: revision,
          operationKey,
        },
        { csrf },
      );
      setRevision(result.settings.revision);
      setEnabled(result.settings.enabled);
      setEditing(result.settings.enabled);
      setOperationKey(crypto.randomUUID());
      setStatus(copy.saved);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="form-card wallet-panel" onSubmit={submit} noValidate>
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
              style={{ color: "var(--success)" }}
            >
              <circle cx="12" cy="12" r="9" />
              <path d="m8 12.5 2.6 2.6L16 9.5" />
            </svg>
            <span>
              <span className="wallet-summary-label">{copy.codTitle}</span>
              {" — "}
              <span className="wallet-summary-detail">{copy.codAlwaysOn}</span>
            </span>
          </div>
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
              disabled={disabled || pending}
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
                disabled={disabled || pending}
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
                disabled={disabled || pending}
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
                disabled={disabled || pending}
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
                disabled={disabled || pending}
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
              disabled={disabled || pending}
            />
            <p className="form-note">{copy.expiryHint}</p>
          </div>
          <p className="form-note">{copy.mobileHint}</p>
          {!enabled ? <p className="form-notice">{copy.disabledHint}</p> : null}
          <button className="button" type="submit" disabled={disabled || pending}>
            {pending ? copy.save : copy.save}
          </button>
        </>
      )}
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {status ? <StateMessage kind="success">{status}</StateMessage> : null}
    </form>
  );
}
