"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2PaymentsShippingCopy } from "@/i18n/merchant-v2-payments-shipping";
import type { PaymentsCopy } from "@/i18n/payments";
import { errorMessage } from "@/ui/error-message";
import { MerchantEditRecovery } from "@/ui/merchant-edit-save";
import { useMerchantOnline } from "@/ui/merchant-online";
import { useSettingsEditSave } from "@/ui/settings-edit-save";
import { MerchantButton, MerchantNotice, MerchantStatusBadge } from "../index";
import type { CodEligibilityState } from "./payment-eligibility";
import styles from "./payments.module.css";

type Settings = { enabled: boolean; revision: number };

/**
 * M55 — Payment methods & Cash on Delivery (Stitch m63 + m64).
 * Reuses /api/stores/{storeId}/cash-on-delivery, stores.settingsRevision,
 * operationKey, and useSettingsEditSave verbatim.
 */
export function CodSettingsV2({
  locale,
  storeId,
  settings,
  walletEnabled,
  walletReady,
  fulfillmentMethod,
  eligibility,
  csrf,
  common,
  copy,
  v2Copy,
  errors,
  disabled,
  unavailableNote,
}: {
  locale: Locale;
  storeId: string;
  settings: Settings;
  walletEnabled: boolean;
  walletReady: boolean;
  fulfillmentMethod: "delivery" | "pickup";
  eligibility: CodEligibilityState;
  csrf: string;
  common: CatalogCopy["common"];
  copy: PaymentsCopy["cod"];
  v2Copy: MerchantV2PaymentsShippingCopy;
  errors: Record<string, string>;
  disabled: boolean;
  unavailableNote?: string;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const [saved, setSaved] = useState(settings);
  const [enabled, setEnabled] = useState(settings.enabled);
  const mutation = useSettingsEditSave<Settings & { id: string; storeId: string }>({
    endpoint: `/api/stores/${storeId}/cash-on-delivery`,
    storeId,
    csrf,
  });
  const pending = mutation.pending;
  const [error, setError] = useState<string | null>(null);
  const [showSaved, setShowSaved] = useState(false);

  const pickup = fulfillmentMethod === "pickup";
  const dirty = enabled !== saved.enabled;
  const body = { enabled, expectedRevision: saved.revision };
  const blocked = mutation.blocked(body);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || pending || enabled === saved.enabled || blocked) return;
    setError(null);
    setShowSaved(false);
    const result = await mutation.save(body);
    if (result.kind === "saved") {
      setSaved(result.row);
      setEnabled(result.row.enabled);
      setShowSaved(true);
      router.refresh();
    } else if (result.kind === "error") {
      const caught = result.error;
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    }
  }

  const eligibilityLabel =
    eligibility === "read_only"
      ? v2Copy.readOnlyBadge
      : eligibility === "saved_ineligible_pickup"
        ? v2Copy.ineligiblePickupBadge
        : eligibility === "eligible"
          ? v2Copy.eligibleBadge
          : v2Copy.disabledBadge;

  const eligibilityTone =
    eligibility === "eligible"
      ? "success"
      : eligibility === "saved_ineligible_pickup"
        ? "warning"
        : "neutral";

  const showNoMethodsWarning = !pickup && !unavailableNote && !enabled && !walletEnabled;
  const showIncompleteWalletOnly =
    !pickup && !unavailableNote && !enabled && walletEnabled && !walletReady;

  return (
    <form
      className={`form-card ${styles.formCard}`}
      onSubmit={save}
      noValidate
      data-merchant-v2="m55-cod-form"
    >
      <div className={styles.cardHeader}>
        <h2 className={styles.cardTitle}>{copy.title}</h2>
        <div className={styles.badgeRow}>
          <MerchantStatusBadge tone={saved.enabled ? "success" : "neutral"} className={styles.badgeIsolate}>
            {saved.enabled ? v2Copy.enabledBadge : v2Copy.disabledBadge}
          </MerchantStatusBadge>
          {dirty ? (
            <MerchantStatusBadge tone="warning" className={styles.badgeIsolate}>
              {v2Copy.draftModifiedBadge}
            </MerchantStatusBadge>
          ) : null}
        </div>
      </div>

      <p className={styles.description}>{unavailableNote ?? copy.description}</p>

      <dl className={styles.stateGrid} data-merchant-v2="m55-state-summary">
        <div className={styles.stateCell}>
          <dt className={styles.stateLabel}>{v2Copy.savedStateLabel}</dt>
          <dd className={styles.stateValue} data-merchant-v2="m55-saved-state">
            {saved.enabled ? v2Copy.enabledBadge : v2Copy.disabledBadge}
          </dd>
        </div>
        <div className={styles.stateCell}>
          <dt className={styles.stateLabel}>{v2Copy.eligibilityLabel}</dt>
          <dd className={styles.stateValue} data-merchant-v2="m55-eligibility-state">
            <MerchantStatusBadge tone={eligibilityTone} className={styles.badgeIsolate}>
              {eligibilityLabel}
            </MerchantStatusBadge>
          </dd>
        </div>
      </dl>

      {pickup ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="warning"
          icon="warning"
          data-merchant-v2="m55-pickup-ineligible"
        >
          <div>
            <strong>{v2Copy.codPickupIneligibleTitle}</strong>
            <p className={styles.noteText} style={{ marginTop: "0.25rem", color: "inherit" }}>
              {v2Copy.codPickupIneligibleBody}
            </p>
            <Link
              className={styles.actionLink}
              href={`/${locale}/app/stores/${storeId}/settings/shipping`}
            >
              {v2Copy.codManageShippingLink}
            </Link>
          </div>
        </MerchantNotice>
      ) : null}

      <label className={`check-field ${styles.checkRow}`}>
        <input
          type="checkbox"
          className={styles.checkInput}
          checked={enabled}
          disabled={disabled || pending || Boolean(mutation.recovery)}
          onChange={(event) => {
            setEnabled(event.target.checked);
            setShowSaved(false);
            setError(null);
          }}
        />
        <span>{copy.enabled}</span>
      </label>

      {showNoMethodsWarning ? (
        <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning" data-merchant-v2="m55-no-methods">
          {dirty ? v2Copy.codDraftPauseWarning : copy.noMethods}
        </MerchantNotice>
      ) : showIncompleteWalletOnly ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="warning"
          icon="warning"
          data-merchant-v2="m55-wallet-incomplete-only"
        >
          {v2Copy.codWalletIncompleteOnlyWarning}
        </MerchantNotice>
      ) : dirty && !pickup ? (
        <MerchantNotice className={styles.noticeIsolate} tone="info" icon="info" data-merchant-v2="m55-draft-effect">
          {enabled ? v2Copy.codDraftEnableNote : v2Copy.codDraftDisableNote}
        </MerchantNotice>
      ) : null}

      {!online ? (
        <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="info">
          {v2Copy.offlineNotice}
        </MerchantNotice>
      ) : null}

      {!disabled ? (
        <div className={styles.actionsRow}>
          <MerchantButton
            type="submit"
            variant="primary"
            fullWidth
            disabled={!online || pending || saved.enabled === enabled || blocked}
            data-merchant-v2="m55-save-button"
          >
            {mutation.label(common, copy.save)}
          </MerchantButton>
        </div>
      ) : null}

      <div className={styles.recoveryWrap} data-merchant-v2="m55-recovery">
        <MerchantEditRecovery
          copy={common.editRecovery}
          recovery={mutation.recovery}
          blocked={blocked}
          onDismiss={mutation.acknowledgeReview}
        />
      </div>

      {error ? (
        <MerchantNotice className={`form-error ${styles.noticeIsolate}`} tone="error" icon="error" role="alert">
          {error}
        </MerchantNotice>
      ) : null}
      {showSaved ? (
        <MerchantNotice className={styles.noticeIsolate} tone="success" role="status" data-merchant-v2="m55-saved">
          {copy.saved}
        </MerchantNotice>
      ) : null}

      <p className={styles.metaFooter}>{v2Copy.codNoSettlementNote}</p>
    </form>
  );
}
