"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2PaymentsShippingCopy } from "@/i18n/merchant-v2-payments-shipping";
import type { PaymentsCopy } from "@/i18n/payments";
import { ApiClientError } from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { MerchantEditRecovery } from "@/ui/merchant-edit-save";
import { useMerchantOnline } from "@/ui/merchant-online";
import { useSettingsEditSave } from "@/ui/settings-edit-save";
import { MerchantButton, MerchantIcon, MerchantNotice, MerchantStatusBadge } from "../index";
import { resolveWalletEligibility } from "./payment-eligibility";
import styles from "./payments.module.css";

type Settings = {
  enabled: boolean;
  recipientName: string;
  recipientPhone: string;
  instructionsAr: string;
  instructionsEn: string;
  expiryHours: number;
  revision: number;
};

/**
 * M56 — Manual Wallet settings (Stitch m65).
 * Reuses /api/stores/{storeId}/wallet with its independent wallet.revision
 * and operationKey via useSettingsEditSave.
 * Keeps progressive summary-before-activation and exact legacy field IDs/labels.
 */
export function WalletSettingsV2({
  storeId,
  settings,
  serverReady,
  csrf,
  common,
  copy,
  v2Copy,
  errors,
  disabled,
  pickupImpact,
}: {
  storeId: string;
  settings: Settings;
  serverReady: boolean;
  csrf: string;
  common: CatalogCopy["common"];
  copy: PaymentsCopy["wallet"];
  v2Copy: MerchantV2PaymentsShippingCopy;
  errors: Record<string, string>;
  disabled: boolean;
  pickupImpact?: string;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const [savedSnapshot, setSavedSnapshot] = useState(settings);
  const [savedReady, setSavedReady] = useState(serverReady);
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
    endpoint: `/api/stores/${storeId}/wallet`,
    storeId,
    csrf,
  });
  const pending = mutation.pending;
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const showFields = editing;
  const savedEnabled = savedSnapshot.enabled;
  const draftDirty =
    enabled !== savedSnapshot.enabled ||
    recipientName !== savedSnapshot.recipientName ||
    recipientPhone !== savedSnapshot.recipientPhone ||
    instructionsAr !== savedSnapshot.instructionsAr ||
    instructionsEn !== savedSnapshot.instructionsEn ||
    expiryHours !== String(savedSnapshot.expiryHours);

  const body = {
    enabled,
    recipientName,
    recipientPhone,
    instructionsAr,
    instructionsEn,
    expiryHours: Number(expiryHours),
    expectedRevision: revision,
  };
  const blocked = mutation.blocked(body);

  const eligibility = resolveWalletEligibility({
    enabled: savedEnabled,
    ready: savedReady,
    readOnly: disabled,
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || pending || blocked) return;
    setError(null);
    setFieldError(null);
    setStatus(null);
    const result = await mutation.save(body);
    if (result.kind === "saved") {
      setSavedSnapshot(result.row);
      setRevision(result.row.revision);
      setSavedReady(
        result.row.enabled &&
          Boolean(result.row.recipientName && result.row.recipientPhone),
      );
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

  const eligibilityLabel =
    eligibility === "read_only"
      ? v2Copy.readOnlyBadge
      : eligibility === "ready"
        ? v2Copy.readyBadge
        : eligibility === "incomplete"
          ? v2Copy.incompleteBadge
          : v2Copy.disabledBadge;
  const eligibilityTone =
    eligibility === "ready"
      ? "success"
      : eligibility === "incomplete"
        ? "warning"
        : "neutral";

  return (
    <form
      className={`form-card wallet-panel ${styles.formCard}`}
      onSubmit={submit}
      onChange={() => setStatus(null)}
      noValidate
      data-merchant-v2="m56-wallet-form"
    >
      <div className={styles.cardHeader}>
        <h2 className={styles.cardTitle}>{copy.title}</h2>
        <div className={styles.badgeRow}>
          <MerchantStatusBadge tone={eligibilityTone} className={styles.badgeIsolate}>
            {eligibilityLabel}
          </MerchantStatusBadge>
          {draftDirty && showFields ? (
            <MerchantStatusBadge tone="warning" className={styles.badgeIsolate}>
              {v2Copy.draftModifiedBadge}
            </MerchantStatusBadge>
          ) : null}
        </div>
      </div>

      <p className={styles.description}>{copy.description}</p>

      <dl className={styles.stateGrid} data-merchant-v2="m56-state-summary">
        <div className={styles.stateCell}>
          <dt className={styles.stateLabel}>{v2Copy.savedStateLabel}</dt>
          <dd className={styles.stateValue} data-merchant-v2="m56-saved-state">
            {savedEnabled ? v2Copy.enabledBadge : v2Copy.disabledBadge}
          </dd>
        </div>
        <div className={`${styles.stateCell}${savedEnabled && !savedReady ? ` ${styles.stateCellFull}` : ""}`}>
          <dt className={styles.stateLabel}>{v2Copy.eligibilityLabel}</dt>
          <dd className={styles.stateValue} data-merchant-v2="m56-readiness-state">
            {savedEnabled
              ? savedReady
                ? v2Copy.walletStatusReady
                : v2Copy.walletStatusIncomplete
              : v2Copy.walletStatusDisabled}
          </dd>
        </div>
      </dl>

      {pickupImpact && savedEnabled && !savedReady ? (
        <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
          {v2Copy.walletPickupImpactIncomplete}
        </MerchantNotice>
      ) : null}

      {!showFields ? (
        <div className={styles.summaryBlock} data-merchant-v2="m56-summary">
          <div className={styles.summaryRow}>
            <MerchantIcon name="info" size={18} />
            <span>
              <span className={styles.summaryTitle}>{copy.summaryTitle}</span>
              {" — "}
              <span className={styles.summaryDetail}>{copy.summaryDetail}</span>
            </span>
          </div>
          {!disabled ? (
            <MerchantButton
              type="button"
              variant="primary"
              fullWidth
              onClick={() => {
                setEnabled(true);
                setEditing(true);
                setError(null);
                setStatus(null);
              }}
              data-merchant-v2="m56-activate-button"
            >
              {copy.activate}
            </MerchantButton>
          ) : null}
        </div>
      ) : (
        <>
          <label className={`check-field ${styles.checkRow}`}>
            <input
              type="checkbox"
              className={styles.checkInput}
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
              disabled={disabled || pending || Boolean(mutation.recovery)}
            />
            <span>{copy.enabled}</span>
          </label>

          <p className={styles.noteText}>{v2Copy.walletFieldsHint}</p>

          <div className={styles.fieldGrid}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="wallet-recipient-name">
                {copy.recipientName}
              </label>
              <input
                id="wallet-recipient-name"
                className={styles.input}
                maxLength={80}
                required
                value={recipientName}
                onChange={(event) => setRecipientName(event.target.value)}
                aria-invalid={fieldError === "recipientName" || undefined}
                disabled={disabled || pending || Boolean(mutation.recovery)}
                dir="auto"
              />
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="wallet-recipient-phone">
                {copy.recipientPhone}
              </label>
              <input
                id="wallet-recipient-phone"
                className={styles.input}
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

          <div className={styles.fieldGrid}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="wallet-instructions-ar">
                {copy.instructionsAr}
              </label>
              <textarea
                id="wallet-instructions-ar"
                className={styles.textarea}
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
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="wallet-instructions-en">
                {copy.instructionsEn}
              </label>
              <textarea
                id="wallet-instructions-en"
                className={styles.textarea}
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

          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="wallet-expiry">
              {copy.expiryHours}
            </label>
            <input
              id="wallet-expiry"
              className={styles.input}
              type="number"
              inputMode="numeric"
              min={1}
              max={168}
              dir="ltr"
              required
              value={expiryHours}
              onChange={(event) => setExpiryHours(event.target.value)}
              aria-invalid={fieldError === "expiryHours" || undefined}
              disabled={disabled || pending || Boolean(mutation.recovery)}
            />
            <p className={styles.noteText}>{copy.expiryHint}</p>
          </div>

          <p className={styles.noteText}>{copy.mobileHint}</p>

          {!enabled ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
              {pickupImpact ?? copy.disabledHint}
            </MerchantNotice>
          ) : null}

          {!online ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="info">
              {v2Copy.offlineNotice}
            </MerchantNotice>
          ) : null}

          <div className={styles.actionsRow}>
            <MerchantButton
              type="submit"
              variant="primary"
              fullWidth
              disabled={!online || disabled || pending || blocked}
              data-merchant-v2="m56-save-button"
            >
              {mutation.label(common, copy.save)}
            </MerchantButton>
          </div>
        </>
      )}

      <div className={styles.recoveryWrap} data-merchant-v2="m56-recovery">
        <MerchantEditRecovery
          copy={common.editRecovery}
          recovery={mutation.recovery}
          blocked={blocked}
          onDismiss={mutation.acknowledgeReview}
        />
      </div>

      {error ? (
        <MerchantNotice
          className={`form-error ${styles.noticeIsolate}`}
          tone="error"
          icon="error"
          role="alert"
          data-merchant-v2="m56-error"
        >
          {error}
        </MerchantNotice>
      ) : null}
      {status ? (
        <MerchantNotice className={styles.noticeIsolate} tone="success" role="status" data-merchant-v2="m56-saved">
          {status}
        </MerchantNotice>
      ) : null}

      <p className={styles.metaFooter}>
        {v2Copy.walletManualVerifyNote} {v2Copy.walletReadinessNote}
      </p>
    </form>
  );
}
