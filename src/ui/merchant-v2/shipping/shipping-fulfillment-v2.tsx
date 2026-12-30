"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2PaymentsShippingCopy } from "@/i18n/merchant-v2-payments-shipping";
import type { ShippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import { ApiClientError } from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { FieldError } from "@/ui/field-error";
import { MerchantEditRecovery } from "@/ui/merchant-edit-save";
import { useMerchantOnline } from "@/ui/merchant-online";
import { formatMoneyMinor, moneyInputValue, parseMoneyInput } from "@/ui/money";
import { useSettingsEditSave } from "@/ui/settings-edit-save";
import { useSettingsDraft } from "@/ui/workspace-drafts";
import { MerchantButton, MerchantNotice, MerchantStatusBadge } from "../index";
import { ShippingZonesV2, type ShippingZoneItem } from "./shipping-zones-v2";
import styles from "./shipping.module.css";

type Requirement = "required" | "optional" | "hidden";
type FulfillmentMethod = "delivery" | "pickup";
type PricingMode = "free" | "fixed" | "area";
type OtherAreaChoice = "free" | "fixed" | "inquiry";

type ZoneConflict = {
  zoneId: string;
  zoneNameAr: string;
  zoneNameEn: string;
  destination: string;
  otherZoneId: string;
  otherZoneNameAr: string;
  otherZoneNameEn: string;
};

type Settings = {
  fulfillmentMethod: FulfillmentMethod;
  pickupInstructionsAr: string;
  pickupInstructionsEn: string;
  pickupCustomerNameRequirement: Requirement;
  pickupCustomerPhoneRequirement: Requirement;
  pricingMode: PricingMode | null;
  defaultGroupId: string | null;
  fixedFeeMinor: number | null;
  otherAreaFeeMinor: number | null;
  settingsRevision: number;
  wallet: { enabled: boolean; ready: boolean };
};

type SavedSettings = Settings & { id: string; storeId: string; revision: number };

const fieldIds: Record<string, string> = {
  pickupInstructionsAr: "pickup-instructions-ar",
  pickupInstructionsEn: "pickup-instructions-en",
  defaultGroupId: "default-group",
  fixedFeeMinor: "fixed-fee",
  otherAreaFeeMinor: "other-area-fee",
};

function focusShippingField(id: string) {
  const field = document.getElementById(id);
  if (!field) return;
  const disclosure = field.closest("details");
  if (disclosure) disclosure.open = true;
  field.focus();
}

function interpolate(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);
}

function settingsDraftValues(settings: Settings) {
  return {
    fulfillmentMethod: settings.fulfillmentMethod,
    pickupInstructionsAr: settings.pickupInstructionsAr,
    pickupInstructionsEn: settings.pickupInstructionsEn,
    pickupNameRequirement: settings.pickupCustomerNameRequirement,
    pickupPhoneRequirement: settings.pickupCustomerPhoneRequirement,
    pricingMode: settings.pricingMode,
    defaultGroupId: settings.defaultGroupId,
    releaseGroup: false,
    fixedFee: settings.fixedFeeMinor === null ? "" : moneyInputValue(settings.fixedFeeMinor),
    otherAreaChoice: (settings.otherAreaFeeMinor === null
      ? "inquiry"
      : settings.otherAreaFeeMinor === 0
        ? "free"
        : "fixed") as OtherAreaChoice,
    otherAreaFee:
      settings.otherAreaFeeMinor !== null && settings.otherAreaFeeMinor > 0
        ? moneyInputValue(settings.otherAreaFeeMinor)
        : "",
  };
}

/**
 * M57 (Fulfillment), M58 (Delivery pricing), M61 (Other area), M62 (Pickup)
 * + embedded M59/M60 Shipping Groups sibling section (no nested forms).
 * Reuses useSettingsDraft, useSettingsEditSave, parseMoneyInput, and exact legacy field contracts.
 */
export function ShippingFulfillmentV2({
  locale,
  storeId,
  settings,
  zones,
  conflicts,
  csrf,
  copy,
  v2Copy,
  zoneCopy,
  zoneCommon,
  zoneLabels,
  errors,
  disabled,
  conversationsEnabled,
  optionalDefaultEnabled,
}: {
  locale: Locale;
  storeId: string;
  settings: Settings;
  zones: ShippingZoneItem[];
  conflicts: ZoneConflict[];
  csrf: string;
  copy: ShippingFulfillmentCopy;
  v2Copy: MerchantV2PaymentsShippingCopy;
  zoneCopy: CatalogCopy["zones"];
  zoneCommon: CatalogCopy["common"];
  zoneLabels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  conversationsEnabled: boolean;
  optionalDefaultEnabled: boolean;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const ar = locale === "ar";
  const initial = settingsDraftValues(settings);
  const draft = useSettingsDraft("shipping", initial, settings.settingsRevision);
  const {
    fulfillmentMethod,
    pickupInstructionsAr,
    pickupInstructionsEn,
    pickupNameRequirement,
    pickupPhoneRequirement,
    pricingMode,
    defaultGroupId,
    releaseGroup,
    fixedFee,
    otherAreaChoice,
    otherAreaFee,
  } = draft.values;
  const { revision } = draft;
  const savedDefaultGroup = zones.find((zone) => zone.id === draft.base.defaultGroupId);
  const availableGroups = zones.filter((zone) => zone.enabled);
  const buyerChoosesArea =
    pricingMode === "area" && (optionalDefaultEnabled || defaultGroupId === null || releaseGroup);
  const [otherAreaOpen, setOtherAreaOpen] = useState(draft.dirty);
  const savedPricing = {
    mode: draft.base.pricingMode,
    fixed: parseMoneyInput(draft.base.fixedFee),
    other:
      draft.base.otherAreaChoice === "free"
        ? 0
        : draft.base.otherAreaChoice === "inquiry"
          ? null
          : parseMoneyInput(draft.base.otherAreaFee),
  };

  const mutation = useSettingsEditSave<SavedSettings>({
    endpoint: `/api/stores/${storeId}/shipping-fulfillment`,
    storeId,
    csrf,
  });
  const pending = mutation.pending;
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const pickup = fulfillmentMethod === "pickup";
  const savedPickup = draft.base.fulfillmentMethod === "pickup";
  const pickupPaymentBlocked = pickup && !settings.wallet.ready;
  const fee = !pickup && pricingMode === "fixed" ? parseMoneyInput(fixedFee) : null;
  const otherFee =
    !pickup && buyerChoosesArea && otherAreaChoice === "fixed"
      ? parseMoneyInput(otherAreaFee)
      : null;
  const nextOther = !buyerChoosesArea
    ? savedPricing.other
    : otherAreaChoice === "free"
      ? 0
      : otherAreaChoice === "inquiry"
        ? null
        : otherFee;
  const defaultGroupChanged =
    optionalDefaultEnabled &&
    !pickup &&
    pricingMode === "area" &&
    (defaultGroupId !== draft.base.defaultGroupId || savedPricing.mode === null);
  const pricingChanged =
    !pickup &&
    (pricingMode !== savedPricing.mode ||
      defaultGroupChanged ||
      (pricingMode === "area" && releaseGroup && defaultGroupId !== null) ||
      (pricingMode === "fixed" && fee !== savedPricing.fixed) ||
      (buyerChoosesArea && nextOther !== savedPricing.other));

  const body = {
    fulfillmentMethod,
    pickupInstructionsAr,
    pickupInstructionsEn,
    pickupCustomerNameRequirement: pickupNameRequirement,
    pickupCustomerPhoneRequirement: pickupPhoneRequirement,
    pricingMode: pricingChanged ? pricingMode : undefined,
    replaceDefaultGroup:
      pricingChanged &&
      (defaultGroupId !== null || savedPricing.mode === null) &&
      (pricingMode === "free" || pricingMode === "fixed")
        ? true
        : undefined,
    defaultGroupId: defaultGroupChanged ? defaultGroupId : undefined,
    fixedFeeMinor: pricingChanged && pricingMode === "fixed" ? fee : undefined,
    otherAreaPolicy:
      pricingChanged && pricingMode === "area"
        ? otherAreaChoice === "free"
          ? { kind: "free" }
          : otherAreaChoice === "fixed"
            ? { kind: "fixed", feeMinor: otherFee }
            : { kind: "inquiry" }
        : undefined,
    expectedRevision: revision,
  };
  const blocked = mutation.blocked(body);

  useEffect(() => {
    if (!pending && fieldError && fieldIds[fieldError]) {
      focusShippingField(fieldIds[fieldError]);
    }
  }, [pending, fieldError]);

  function invalid(field: string, message: string) {
    setStatus(null);
    setError(message);
    setFieldError(field);
    focusShippingField(fieldIds[field]);
  }

  function requirementLabel(value: Requirement): string {
    return value === "required" ? copy.required : value === "optional" ? copy.optional : copy.hidden;
  }

  function pricingOption(mode: PricingMode) {
    draft.change("pricingMode", mode);
    setFieldError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || pending || blocked) return;
    if (!mutation.recovery && pickupPaymentBlocked) return;
    if (pickup && (!pickupInstructionsAr.trim() || !pickupInstructionsEn.trim())) {
      invalid(
        pickupInstructionsAr.trim() ? "pickupInstructionsEn" : "pickupInstructionsAr",
        copy.instructionsError,
      );
      return;
    }
    if (!pickup && pricingMode === "fixed" && (fee === null || fee === 0)) {
      invalid("fixedFeeMinor", copy.fixedFeeHint);
      return;
    }
    if (!pickup && buyerChoosesArea && otherAreaChoice === "fixed" && otherFee === null) {
      invalid(
        "otherAreaFeeMinor",
        ar ? "أدخل رسومًا صحيحة بالجنيه، مثل ١٢٫٥٠." : "Enter a valid fee in EGP, for example 12.50.",
      );
      return;
    }
    setError(null);
    setFieldError(null);
    setStatus(null);
    const result = await mutation.save(body);
    if (result.kind === "saved") {
      draft.accept(settingsDraftValues(result.row), result.row.revision);
      setStatus(copy.saved);
      router.refresh();
    } else if (result.kind === "error") {
      const caught = result.error;
      if (
        caught instanceof ApiClientError &&
        (caught.field === "pickupInstructionsAr" || caught.field === "pickupInstructionsEn")
      ) {
        invalid(caught.field, copy.instructionsError);
      } else {
        const message = errorMessage(errors, caught instanceof Error ? caught.message : "internal");
        if (caught instanceof ApiClientError && caught.field && fieldIds[caught.field]) {
          invalid(caught.field, message);
        } else {
          setError(message);
        }
        setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
      }
    }
  }

  const conflictingZoneIds = new Set<string>();
  for (const conflict of conflicts) {
    conflictingZoneIds.add(conflict.zoneId);
    conflictingZoneIds.add(conflict.otherZoneId);
  }

  const savedPricingSummary =
    draft.base.pricingMode === null
      ? v2Copy.pricingUnconfiguredBadge
      : draft.base.pricingMode === "free"
        ? v2Copy.pricingFreeBadge
        : draft.base.pricingMode === "fixed"
          ? `${v2Copy.pricingFixedBadge}${
              savedPricing.fixed !== null ? ` · ${formatMoneyMinor(savedPricing.fixed, locale, "EGP")}` : ""
            }`
          : v2Copy.pricingAreaBadge;

  const invalidSavedPointer = Boolean(
    optionalDefaultEnabled &&
      defaultGroupId &&
      !availableGroups.some((zone) => zone.id === defaultGroupId),
  );

  return (
    <div className={`shipping-fulfillment-page ${styles.workspace}`} data-merchant-v2="shipping-workspace">
      <form
        className={`form-card shipping-fulfillment-form ${styles.formRoot}`}
        onSubmit={submit}
        noValidate
        data-merchant-v2="m57-shipping-form"
      >
        <p className={styles.noteText}>{copy.intro}</p>

        {/* M57 — Fulfillment Method */}
        <section className={styles.sectionCard} data-merchant-v2="m57-fulfillment-section">
          <div className={styles.sectionHeader}>
            <span className={styles.stateLabel}>{v2Copy.fulfillmentPreservedNote}</span>
            {draft.dirty ? (
              <MerchantStatusBadge tone="warning" className={styles.badgeIsolate}>
                {v2Copy.draftModifiedBadge}
              </MerchantStatusBadge>
            ) : null}
          </div>

          <dl className={styles.stateGrid}>
            <div className={styles.stateCell}>
              <dt className={styles.stateLabel}>{v2Copy.fulfillmentSavedLabel}</dt>
              <dd className={styles.stateValue} data-merchant-v2="m57-saved-method">
                {savedPickup ? v2Copy.fulfillmentPickupLabel : v2Copy.fulfillmentDeliveryLabel}
              </dd>
            </div>
            <div className={styles.stateCell}>
              <dt className={styles.stateLabel}>{v2Copy.pricingSavedLabel}</dt>
              <dd className={styles.stateValue} data-merchant-v2="m58-saved-pricing">
                {savedPricingSummary}
              </dd>
            </div>
          </dl>

          <fieldset
            className={`sales-process-method ${styles.fieldsetReset}`}
            disabled={disabled || pending}
          >
            <legend className={styles.legendTitle}>{copy.methodTitle}</legend>
            <p className={styles.noteText}>{copy.methodHint}</p>

            <label
              className={`sales-process-option ${styles.optionTile} ${
                fulfillmentMethod === "delivery" ? `is-selected ${styles.optionTileSelected}` : ""
              }`}
            >
              <input
                type="radio"
                className={styles.radioInput}
                name="fulfillment-method"
                value="delivery"
                checked={fulfillmentMethod === "delivery"}
                onChange={() => draft.change("fulfillmentMethod", "delivery")}
              />
              <span className={styles.optionBody}>
                <strong className={styles.optionTitle}>{copy.delivery}</strong>
                <span className={styles.optionDetail}>{copy.deliveryDetail}</span>
              </span>
            </label>

            <label
              className={`sales-process-option ${styles.optionTile} ${
                fulfillmentMethod === "pickup" ? `is-selected ${styles.optionTileSelected}` : ""
              }`}
            >
              <input
                type="radio"
                className={styles.radioInput}
                name="fulfillment-method"
                value="pickup"
                checked={fulfillmentMethod === "pickup"}
                onChange={() => draft.change("fulfillmentMethod", "pickup")}
              />
              <span className={styles.optionBody}>
                <strong className={styles.optionTitle}>{copy.pickup}</strong>
                <span className={styles.optionDetail}>{copy.pickupDetail}</span>
              </span>
            </label>
          </fieldset>

          {fulfillmentMethod !== draft.base.fulfillmentMethod ? (
            <MerchantNotice className={styles.noticeIsolate} tone="info" icon="info" data-merchant-v2="m57-switch-impact">
              {pickup ? v2Copy.fulfillmentSwitchNoticeToPickup : v2Copy.fulfillmentSwitchNoticeToDelivery}
            </MerchantNotice>
          ) : null}

          <p className={styles.metaFooter}>{v2Copy.fulfillmentOrdersSnapshotNote}</p>
        </section>

        {/* M62 — Store Pickup OR M58/M61 — Delivery Pricing & Other Area */}
        {pickup ? (
          <section
            className={`sales-process-section ${styles.sectionCard}`}
            aria-labelledby="pickup-instructions-title"
            data-merchant-v2="m62-pickup-section"
          >
            <div className={styles.sectionHeader}>
              <h2 id="pickup-instructions-title" className={styles.sectionTitle}>
                {copy.pickupInstructionsTitle}
              </h2>
              <MerchantStatusBadge
                tone={settings.wallet.ready ? "success" : "warning"}
                className={styles.badgeIsolate}
              >
                {settings.wallet.ready ? v2Copy.pickupWalletReadyBadge : v2Copy.pickupWalletBlockedBadge}
              </MerchantStatusBadge>
            </div>
            <p className={styles.noteText}>{copy.pickupInstructionsHint}</p>
            <p className={styles.noteText}>{v2Copy.pickupNoDeliveryFieldsNote}</p>

            <div className={styles.fieldGrid}>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="pickup-instructions-ar">
                  {copy.pickupInstructionsAr}
                </label>
                <textarea
                  id="pickup-instructions-ar"
                  className={styles.textarea}
                  lang="ar"
                  dir="rtl"
                  rows={4}
                  maxLength={500}
                  required
                  disabled={disabled || pending}
                  value={pickupInstructionsAr}
                  onChange={(event) => draft.change("pickupInstructionsAr", event.target.value)}
                  aria-invalid={fieldError === "pickupInstructionsAr" || undefined}
                  aria-describedby={
                    fieldError === "pickupInstructionsAr" ? "pickup-instructions-ar-error" : undefined
                  }
                />
                <FieldError
                  id="pickup-instructions-ar-error"
                  message={fieldError === "pickupInstructionsAr" ? error : null}
                />
              </div>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="pickup-instructions-en">
                  {copy.pickupInstructionsEn}
                </label>
                <textarea
                  id="pickup-instructions-en"
                  className={styles.textarea}
                  lang="en"
                  dir="ltr"
                  rows={4}
                  maxLength={500}
                  required
                  disabled={disabled || pending}
                  value={pickupInstructionsEn}
                  onChange={(event) => draft.change("pickupInstructionsEn", event.target.value)}
                  aria-invalid={fieldError === "pickupInstructionsEn" || undefined}
                  aria-describedby={
                    fieldError === "pickupInstructionsEn" ? "pickup-instructions-en-error" : undefined
                  }
                />
                <FieldError
                  id="pickup-instructions-en-error"
                  message={fieldError === "pickupInstructionsEn" ? error : null}
                />
              </div>
            </div>

            <div className={styles.dividerRow}>
              <h2 className={styles.subTitle}>{copy.pickupCustomerTitle}</h2>
              <p className={styles.noteText}>{copy.pickupCustomerHint}</p>
              <div className={styles.fieldGrid}>
                <div className={styles.field}>
                  <label className={styles.fieldLabel} htmlFor="pickup-name-requirement">
                    {copy.name}
                  </label>
                  <select
                    id="pickup-name-requirement"
                    className={styles.select}
                    disabled={disabled || pending}
                    value={pickupNameRequirement}
                    onChange={(event) =>
                      draft.change("pickupNameRequirement", event.target.value as Requirement)
                    }
                  >
                    {(["required", "optional", "hidden"] as const).map((value) => (
                      <option key={value} value={value}>
                        {requirementLabel(value)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className={styles.field}>
                  <label className={styles.fieldLabel} htmlFor="pickup-phone-requirement">
                    {copy.phone}
                  </label>
                  <select
                    id="pickup-phone-requirement"
                    className={styles.select}
                    disabled={disabled || pending}
                    value={pickupPhoneRequirement}
                    onChange={(event) =>
                      draft.change("pickupPhoneRequirement", event.target.value as Requirement)
                    }
                  >
                    {(["required", "optional", "hidden"] as const).map((value) => (
                      <option key={value} value={value}>
                        {requirementLabel(value)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p className={styles.metaFooter}>{v2Copy.pickupCustomerPrivacyNote}</p>
            </div>

            <div
              className={`sales-process-payment ${styles.pickupPaymentBlock}`}
              role="status"
              data-merchant-v2="m62-wallet-status"
            >
              <h2 className={styles.subTitle}>{copy.pickupPaymentTitle}</h2>
              <MerchantNotice
                className={styles.noticeIsolate}
                tone={pickupPaymentBlocked ? "warning" : "success"}
                icon={pickupPaymentBlocked ? "warning" : "info"}
              >
                {!settings.wallet.enabled
                  ? copy.walletDisabled
                  : !settings.wallet.ready
                    ? copy.walletIncomplete
                    : copy.walletReady}
              </MerchantNotice>
              <p className={styles.noteText}>{copy.verificationNote}</p>
              {pickupPaymentBlocked ? (
                <>
                  <Link
                    className={`text-link ${styles.actionLink}`}
                    href={`/${locale}/app/stores/${storeId}/settings/payments`}
                  >
                    {copy.managePayments}
                  </Link>
                  {mutation.recovery ? (
                    <p className={styles.metaFooter}>{v2Copy.pickupRecoverySafetyNote}</p>
                  ) : null}
                </>
              ) : null}
            </div>
          </section>
        ) : (
          <section
            className={`sales-process-section ${styles.sectionCard}`}
            aria-labelledby="pricing-title"
            data-merchant-v2="m58-pricing-section"
          >
            <div className={styles.sectionHeader}>
              <h2 id="pricing-title" className={styles.sectionTitle}>
                {copy.pricingTitle}
              </h2>
              {pricingMode === null ? (
                <MerchantStatusBadge tone="error" className={styles.badgeIsolate}>
                  {v2Copy.pricingUnconfiguredBadge}
                </MerchantStatusBadge>
              ) : null}
            </div>
            <p className={styles.noteText}>{copy.pricingHint}</p>

            {pricingMode === null ? (
              <MerchantNotice
                className={styles.noticeIsolate}
                tone="error"
                icon="error"
                role="status"
                data-merchant-v2="m58-unconfigured"
              >
                <div>
                  <strong>{copy.invalidRate}</strong>
                  <p className={styles.noteText} style={{ marginTop: "0.25rem", color: "inherit" }}>
                    {v2Copy.pricingUnconfiguredBody}
                  </p>
                </div>
              </MerchantNotice>
            ) : null}

            <fieldset
              className={`sales-process-method ${styles.fieldsetReset}`}
              disabled={disabled || pending}
            >
              <legend className={styles.srOnly}>{copy.pricingTitle}</legend>

              <label
                className={`sales-process-option ${styles.optionTile} ${
                  pricingMode === "free" ? `is-selected ${styles.optionTileSelected}` : ""
                }`}
              >
                <input
                  type="radio"
                  className={styles.radioInput}
                  name="pricing-mode"
                  value="free"
                  checked={pricingMode === "free"}
                  onChange={() => pricingOption("free")}
                />
                <span className={styles.optionBody}>
                  <strong className={styles.optionTitle}>{copy.pricingFree}</strong>
                  <span className={styles.optionDetail}>{copy.pricingFreeDetail}</span>
                </span>
              </label>

              <label
                className={`sales-process-option ${styles.optionTile} ${
                  pricingMode === "fixed" ? `is-selected ${styles.optionTileSelected}` : ""
                }`}
              >
                <input
                  type="radio"
                  className={styles.radioInput}
                  name="pricing-mode"
                  value="fixed"
                  checked={pricingMode === "fixed"}
                  onChange={() => pricingOption("fixed")}
                />
                <span className={styles.optionBody}>
                  <strong className={styles.optionTitle}>{copy.pricingFixed}</strong>
                  <span className={styles.optionDetail}>{copy.pricingFixedDetail}</span>
                </span>
              </label>

              {pricingMode === "fixed" ? (
                <div className={styles.conditionalInset}>
                  <div className={styles.field}>
                    <label className={styles.fieldLabel} htmlFor="fixed-fee">
                      {copy.fixedFeeLabel}
                    </label>
                    <input
                      id="fixed-fee"
                      className={styles.input}
                      inputMode="decimal"
                      dir="ltr"
                      disabled={disabled || pending}
                      value={fixedFee}
                      onChange={(event) => draft.change("fixedFee", event.target.value)}
                      aria-invalid={fieldError === "fixedFeeMinor" || undefined}
                      aria-describedby={fieldError === "fixedFeeMinor" ? "fixed-fee-error" : undefined}
                    />
                    <FieldError
                      id="fixed-fee-error"
                      message={fieldError === "fixedFeeMinor" ? error : null}
                    />
                    <p className={styles.noteText}>
                      {copy.fixedFeeHint} {v2Copy.pricingMinorUnitsHint}
                    </p>
                  </div>
                </div>
              ) : null}

              <label
                className={`sales-process-option ${styles.optionTile} ${
                  pricingMode === "area" ? `is-selected ${styles.optionTileSelected}` : ""
                }`}
              >
                <input
                  type="radio"
                  className={styles.radioInput}
                  name="pricing-mode"
                  value="area"
                  checked={pricingMode === "area"}
                  onChange={() => pricingOption("area")}
                />
                <span className={styles.optionBody}>
                  <strong className={styles.optionTitle}>{copy.pricingArea}</strong>
                  <span className={styles.optionDetail}>
                    {!optionalDefaultEnabled && savedDefaultGroup && !releaseGroup ? (
                      <>
                        {copy.currentGroup}:{" "}
                        <bdi>{ar ? savedDefaultGroup.nameAr : savedDefaultGroup.nameEn}</bdi>
                      </>
                    ) : (
                      copy.pricingAreaDetail
                    )}
                  </span>
                </span>
              </label>
            </fieldset>

            {pricingMode === "free" || pricingMode === "fixed" ? (
              <p className={styles.noteText}>{v2Copy.pricingAddressStillRequired}</p>
            ) : null}

            <p className={styles.noteText}>{copy.pricingPreserveNote}</p>

            {!optionalDefaultEnabled && pricingMode === "area" && draft.base.defaultGroupId !== null ? (
              <>
                <label className={`sales-process-option ${styles.checkRow}`}>
                  <input
                    type="checkbox"
                    className={styles.checkInput}
                    checked={releaseGroup}
                    disabled={disabled || pending}
                    onChange={(event) => draft.change("releaseGroup", event.target.checked)}
                  />
                  <span>{copy.letBuyersChoose}</span>
                </label>
                {releaseGroup ? (
                  <MerchantNotice className={styles.noticeIsolate} tone="info" icon="info" data-merchant-v2="m59-release-pending">
                    {v2Copy.zoneReleasePendingNotice}
                  </MerchantNotice>
                ) : null}
              </>
            ) : null}

            {!optionalDefaultEnabled && pricingMode === "area" ? (
              <p className={styles.metaFooter}>{v2Copy.pricingFlagOffNote}</p>
            ) : null}

            {optionalDefaultEnabled && pricingMode === "area" ? (
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="default-group">
                  {copy.optionalDefaultGroup}
                </label>
                <select
                  id="default-group"
                  className={styles.select}
                  value={defaultGroupId ?? ""}
                  aria-describedby={
                    fieldError === "defaultGroupId"
                      ? "default-group-hint default-group-error"
                      : "default-group-hint"
                  }
                  aria-invalid={fieldError === "defaultGroupId" || invalidSavedPointer || undefined}
                  disabled={disabled || pending}
                  onChange={(event) => draft.change("defaultGroupId", event.target.value || null)}
                >
                  <option value="">{copy.noDefaultGroup}</option>
                  {invalidSavedPointer ? (
                    <option value={defaultGroupId ?? ""} disabled>
                      {copy.invalidRate}
                    </option>
                  ) : null}
                  {availableGroups.map((zone) => (
                    <option key={zone.id} value={zone.id}>
                      {ar ? zone.nameAr : zone.nameEn}
                    </option>
                  ))}
                </select>
                {invalidSavedPointer ? (
                  <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
                    {v2Copy.pricingInvalidPointerWarning}
                  </MerchantNotice>
                ) : null}
                <FieldError
                  id="default-group-error"
                  message={fieldError === "defaultGroupId" ? error : null}
                />
                <p id="default-group-hint" className={styles.noteText}>
                  {copy.optionalDefaultHint}
                </p>
              </div>
            ) : null}

            {/* M61 — Other Area Policy */}
            {buyerChoosesArea ? (
              <details
                className={`advanced-options shipping-other-area ${styles.disclosure}`}
                open={draft.dirty || undefined}
                onToggle={(event) => setOtherAreaOpen((event.currentTarget as HTMLDetailsElement).open)}
                data-merchant-v2="m61-other-area"
              >
                <summary className={styles.disclosureSummary}>
                  <span className={styles.summaryTop}>
                    <span id="other-area-title" role="heading" aria-level={2}>
                      {copy.otherAreaTitle}
                    </span>
                    <MerchantStatusBadge
                      tone={otherAreaChoice === "inquiry" ? "warning" : "neutral"}
                      className={styles.badgeIsolate}
                    >
                      {otherAreaChoice === "free"
                        ? copy.otherAreaFree
                        : otherAreaChoice === "fixed"
                          ? copy.otherAreaFixed
                          : copy.otherAreaInquiry}
                    </MerchantStatusBadge>
                  </span>
                </summary>
                <div
                  className={`advanced-options-body ${styles.disclosureBody}`}
                  role="group"
                  aria-labelledby="other-area-title"
                >
                  <p className={styles.noteText}>{copy.otherAreaHint}</p>
                  <fieldset
                    className={`sales-process-method ${styles.fieldsetReset}`}
                    disabled={disabled || pending}
                  >
                    <legend className={styles.srOnly}>{copy.otherAreaTitle}</legend>

                    <label
                      className={`sales-process-option ${styles.optionTile} ${
                        otherAreaChoice === "free" ? `is-selected ${styles.optionTileSelected}` : ""
                      }`}
                    >
                      <input
                        type="radio"
                        className={styles.radioInput}
                        name="other-area-policy"
                        value="free"
                        checked={otherAreaChoice === "free"}
                        onChange={() => draft.change("otherAreaChoice", "free")}
                      />
                      <span className={styles.optionBody}>
                        <strong className={styles.optionTitle}>{copy.otherAreaFree}</strong>
                        <span className={styles.optionDetail}>{copy.otherAreaFreeDetail}</span>
                      </span>
                    </label>

                    <label
                      className={`sales-process-option ${styles.optionTile} ${
                        otherAreaChoice === "fixed" ? `is-selected ${styles.optionTileSelected}` : ""
                      }`}
                    >
                      <input
                        type="radio"
                        className={styles.radioInput}
                        name="other-area-policy"
                        value="fixed"
                        checked={otherAreaChoice === "fixed"}
                        onChange={() => draft.change("otherAreaChoice", "fixed")}
                      />
                      <span className={styles.optionBody}>
                        <strong className={styles.optionTitle}>{copy.otherAreaFixed}</strong>
                        <span className={styles.optionDetail}>{copy.otherAreaFixedDetail}</span>
                      </span>
                    </label>

                    {otherAreaChoice === "fixed" ? (
                      <div className={styles.conditionalInset}>
                        <div className={styles.field}>
                          <label className={styles.fieldLabel} htmlFor="other-area-fee">
                            {copy.otherAreaFeeLabel}
                          </label>
                          <input
                            id="other-area-fee"
                            className={styles.input}
                            inputMode="decimal"
                            dir="ltr"
                            disabled={disabled || pending}
                            value={otherAreaFee}
                            onChange={(event) => draft.change("otherAreaFee", event.target.value)}
                            aria-invalid={fieldError === "otherAreaFeeMinor" || undefined}
                            aria-describedby={
                              fieldError === "otherAreaFeeMinor" ? "other-area-fee-error" : undefined
                            }
                          />
                          <FieldError
                            id="other-area-fee-error"
                            message={fieldError === "otherAreaFeeMinor" ? error : null}
                          />
                        </div>
                      </div>
                    ) : null}

                    <label
                      className={`sales-process-option ${styles.optionTile} ${
                        otherAreaChoice === "inquiry"
                          ? `is-selected ${styles.optionTileSelected}`
                          : ""
                      }`}
                    >
                      <input
                        type="radio"
                        className={styles.radioInput}
                        name="other-area-policy"
                        value="inquiry"
                        checked={otherAreaChoice === "inquiry"}
                        onChange={() => draft.change("otherAreaChoice", "inquiry")}
                      />
                      <span className={styles.optionBody}>
                        <strong className={styles.optionTitle}>{copy.otherAreaInquiry}</strong>
                        <span className={styles.optionDetail}>{copy.otherAreaInquiryDetail}</span>
                      </span>
                    </label>
                  </fieldset>

                  {otherAreaChoice === "inquiry" ? (
                    <MerchantNotice
                      className={styles.noticeIsolate}
                      tone="warning"
                      icon="warning"
                      data-merchant-v2="m61-inquiry-notice"
                    >
                      <div>
                        <p className={styles.noteText} style={{ color: "inherit", fontWeight: 600 }}>
                          {v2Copy.otherAreaInquiryWarning}
                        </p>
                        <p className={styles.noteText} style={{ color: "inherit", marginTop: "0.25rem" }}>
                          {conversationsEnabled
                            ? v2Copy.otherAreaConversationsReady
                            : copy.otherAreaConversationsDisabled}
                        </p>
                      </div>
                    </MerchantNotice>
                  ) : null}
                </div>
              </details>
            ) : null}

            {buyerChoosesArea && otherAreaChoice === "inquiry" && !conversationsEnabled && !otherAreaOpen ? (
              <MerchantNotice
                className={styles.noticeIsolate}
                tone="warning"
                icon="info"
                data-merchant-v2="m61-conversations-disabled"
              >
                {copy.otherAreaConversationsDisabled}
              </MerchantNotice>
            ) : null}
          </section>
        )}

        {/* Unsaved Draft Bar */}
        {draft.dirty ? (
          <div className={styles.dirtyBar} role="status" data-merchant-v2="shipping-dirty-bar">
            <span>{v2Copy.unsavedChanges}</span>
            <button
              className={styles.textLinkBtn}
              type="button"
              disabled={pending || mutation.recovery !== null}
              onClick={() => {
                draft.accept(initial, settings.settingsRevision);
                setError(null);
                setFieldError(null);
                setStatus(null);
              }}
            >
              {v2Copy.discardChanges}
            </button>
          </div>
        ) : null}

        {!online ? (
          <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="info">
            {v2Copy.offlineNotice}
          </MerchantNotice>
        ) : null}

        {error && (!fieldError || !fieldIds[fieldError]) ? (
          <MerchantNotice className={`form-error ${styles.noticeIsolate}`} tone="error" icon="error" role="alert">
            {error}
          </MerchantNotice>
        ) : null}
        {status ? (
          <MerchantNotice className={styles.noticeIsolate} tone="success" role="status" data-merchant-v2="shipping-saved">
            {status}
          </MerchantNotice>
        ) : null}
        {disabled ? (
          <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="lock">
            {copy.readOnly}
          </MerchantNotice>
        ) : null}
        {pickupPaymentBlocked ? (
          <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
            {copy.fixPayment}
          </MerchantNotice>
        ) : null}

        <div className={styles.recoveryWrap} data-merchant-v2="shipping-recovery">
          <MerchantEditRecovery
            recovery={mutation.recovery}
            blocked={blocked}
            copy={zoneCommon.editRecovery}
            onDismiss={mutation.acknowledgeReview}
          />
        </div>

        <div className={styles.saveCard}>
          <MerchantButton
            type="submit"
            variant="primary"
            fullWidth
            disabled={!online || disabled || pending || blocked || (pickupPaymentBlocked && !mutation.recovery)}
            data-merchant-v2="shipping-save-button"
          >
            {mutation.label(zoneCommon, copy.save)}
          </MerchantButton>
          <p className={styles.noteText}>{v2Copy.storeScopeNote}</p>
        </div>
      </form>

      {/* Sibling section outside the shipping form so forms are never nested */}
      {!pickup && pricingMode === "area" ? (
        <section
          className={`shipping-fulfillment-groups ${styles.sectionCard}`}
          aria-labelledby="groups-title"
          data-merchant-v2="m59-groups-section"
        >
          <h2 id="groups-title" className={styles.sectionTitle}>
            {copy.groupsTitle}
          </h2>
          <p className={styles.noteText}>{copy.groupsHint}</p>

          {conflicts.length > 0 ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning" role="status">
              <div>
                <strong>{copy.conflictTitle}</strong>
                <ul className={styles.conflictList}>
                  {conflicts.map((conflict) => (
                    <li key={`${conflict.zoneId}:${conflict.otherZoneId}:${conflict.destination}`}>
                      {interpolate(copy.conflictLine, {
                        destination: conflict.destination,
                        zoneName: ar ? conflict.otherZoneNameAr : conflict.otherZoneNameEn,
                      })}
                    </li>
                  ))}
                </ul>
                <p className={styles.noteText} style={{ color: "inherit", marginTop: "0.25rem" }}>
                  {v2Copy.zoneConflictActionHint}
                </p>
              </div>
            </MerchantNotice>
          ) : null}

          <ShippingZonesV2
            storeId={storeId}
            zones={zones}
            savedDefaultGroupId={draft.base.defaultGroupId}
            draftDefaultGroupId={
              !pickup && pricingMode === "area" && !releaseGroup ? defaultGroupId : null
            }
            optionalDefaultEnabled={optionalDefaultEnabled}
            conflictingZoneIds={conflictingZoneIds}
            csrf={csrf}
            copy={zoneCopy}
            common={zoneCommon}
            labels={zoneLabels}
            v2Copy={v2Copy}
            errors={errors}
            disabled={disabled}
            locale={locale}
          />
        </section>
      ) : null}
    </div>
  );
}
