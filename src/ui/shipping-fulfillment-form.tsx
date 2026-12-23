"use client";

import Link from "next/link";
import { useMerchantOnline } from "./merchant-online";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ApiClientError } from "./api";
import { MerchantEditRecovery } from "./merchant-edit-save";
import { useSettingsEditSave } from "./settings-edit-save";
import { errorMessage } from "./error-message";
import { moneyInputValue, parseMoneyInput } from "./money";
import { useSettingsDraft } from "./workspace-drafts";
import { FieldError } from "./field-error";
import { StateMessage } from "./state-message";
import { ShippingZonesPanel } from "./shipping-zones-panel";
import type { ShippingFulfillmentCopy } from "@/i18n/shipping-fulfillment";
import type { CatalogCopy } from "@/i18n/catalog";

type Requirement = "required" | "optional" | "hidden";
type FulfillmentMethod = "delivery" | "pickup";
type PricingMode = "free" | "fixed" | "area";
type OtherAreaChoice = "free" | "fixed" | "inquiry";

/** Structural mirrors of the store-module zone types (UI must not import modules). */
type Zone = {
  id: string;
  nameAr: string;
  nameEn: string;
  feeMinor: number;
  destinations: string[];
  enabled: boolean;
  revision: number;
};

type ZoneConflict = {
  zoneId: string;
  zoneNameAr: string;
  zoneNameEn: string;
  destination: string;
  otherZoneId: string;
  otherZoneNameAr: string;
  otherZoneNameEn: string;
};

const fieldIds: Record<string, string> = {
  pickupInstructionsAr: "pickup-instructions-ar", pickupInstructionsEn: "pickup-instructions-en",
  defaultGroupId: "default-group", fixedFeeMinor: "fixed-fee", otherAreaFeeMinor: "other-area-fee",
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

function settingsDraftValues(settings: Settings) {
  return {
    fulfillmentMethod: settings.fulfillmentMethod, pickupInstructionsAr: settings.pickupInstructionsAr,
    pickupInstructionsEn: settings.pickupInstructionsEn, pickupNameRequirement: settings.pickupCustomerNameRequirement,
    pickupPhoneRequirement: settings.pickupCustomerPhoneRequirement, pricingMode: settings.pricingMode,
    defaultGroupId: settings.defaultGroupId, releaseGroup: false,
    fixedFee: settings.fixedFeeMinor === null ? "" : moneyInputValue(settings.fixedFeeMinor),
    otherAreaChoice: (settings.otherAreaFeeMinor === null ? "inquiry" : settings.otherAreaFeeMinor === 0 ? "free" : "fixed") as OtherAreaChoice,
    otherAreaFee: settings.otherAreaFeeMinor !== null && settings.otherAreaFeeMinor > 0 ? moneyInputValue(settings.otherAreaFeeMinor) : "",
  };
}

export function ShippingFulfillmentForm({
  locale,
  storeId,
  settings,
  zones,
  conflicts,
  csrf,
  copy,
  zoneCopy,
  zoneCommon,
  zoneLabels,
  errors,
  disabled,
  conversationsEnabled,
  optionalDefaultEnabled,
}: {
  locale: "ar" | "en";
  storeId: string;
  settings: Settings;
  zones: Zone[];
  conflicts: ZoneConflict[];
  csrf: string;
  copy: ShippingFulfillmentCopy;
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
  const { fulfillmentMethod, pickupInstructionsAr, pickupInstructionsEn, pickupNameRequirement,
    pickupPhoneRequirement, pricingMode, defaultGroupId, releaseGroup, fixedFee, otherAreaChoice, otherAreaFee } = draft.values;
  const { revision } = draft;
  const defaultGroup = zones.find(zone => zone.id === defaultGroupId);
  const availableGroups = zones.filter(zone => zone.enabled);
  const buyerChoosesArea = pricingMode === "area" && (optionalDefaultEnabled || defaultGroupId === null || releaseGroup);
  const savedPricing = { mode: draft.base.pricingMode, fixed: parseMoneyInput(draft.base.fixedFee),
    other: draft.base.otherAreaChoice === "free" ? 0 : draft.base.otherAreaChoice === "inquiry" ? null : parseMoneyInput(draft.base.otherAreaFee) };
  const mutation = useSettingsEditSave<SavedSettings>({
    endpoint: `/api/stores/${storeId}/shipping-fulfillment`, storeId, csrf,
  });
  const pending = mutation.pending;
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const pickup = fulfillmentMethod === "pickup";
  // pickupPaymentBlocked describes the saved method, which may still be delivery.
  const pickupPaymentBlocked = pickup && !settings.wallet.ready;
  const fee = !pickup && pricingMode === "fixed" ? parseMoneyInput(fixedFee) : null;
  const otherFee = !pickup && buyerChoosesArea && otherAreaChoice === "fixed" ? parseMoneyInput(otherAreaFee) : null;
  const nextOther = !buyerChoosesArea ? savedPricing.other
    : otherAreaChoice === "free" ? 0 : otherAreaChoice === "inquiry" ? null : otherFee;
  const defaultGroupChanged = optionalDefaultEnabled && !pickup && pricingMode === "area" &&
    (defaultGroupId !== draft.base.defaultGroupId || savedPricing.mode === null);
  const pricingChanged = !pickup && (pricingMode !== savedPricing.mode || defaultGroupChanged ||
    (pricingMode === "area" && releaseGroup && defaultGroupId !== null) ||
    (pricingMode === "fixed" && fee !== savedPricing.fixed) ||
    (buyerChoosesArea && nextOther !== savedPricing.other));
  const body = {
    fulfillmentMethod, pickupInstructionsAr, pickupInstructionsEn,
    pickupCustomerNameRequirement: pickupNameRequirement,
    pickupCustomerPhoneRequirement: pickupPhoneRequirement,
    pricingMode: pricingChanged ? pricingMode : undefined,
    replaceDefaultGroup: pricingChanged && (defaultGroupId !== null || savedPricing.mode === null) && (pricingMode === "free" || pricingMode === "fixed")
      ? true : undefined,
    defaultGroupId: defaultGroupChanged ? defaultGroupId : undefined,
    fixedFeeMinor: pricingChanged && pricingMode === "fixed" ? fee : undefined,
    otherAreaPolicy: pricingChanged && pricingMode === "area"
      ? otherAreaChoice === "free" ? { kind: "free" }
        : otherAreaChoice === "fixed" ? { kind: "fixed", feeMinor: otherFee }
          : { kind: "inquiry" }
      : undefined,
    expectedRevision: revision,
  };
  const blocked = mutation.blocked(body);

  // API validation arrives while the fields are disabled during submit.
  // Focus after re-enabling; repeated local validation is focused in invalid().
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
    // A previously sent pickup write can still be checked even if a later
    // wallet change now blocks new pickup settings.
    if (!mutation.recovery && pickupPaymentBlocked) return;
    if (pickup && (!pickupInstructionsAr.trim() || !pickupInstructionsEn.trim())) {
      invalid(pickupInstructionsAr.trim() ? "pickupInstructionsEn" : "pickupInstructionsAr", copy.instructionsError);
      return;
    }
    if (!pickup && pricingMode === "fixed" && (fee === null || fee === 0)) {
      invalid("fixedFeeMinor", copy.fixedFeeHint);
      return;
    }
    if (!pickup && buyerChoosesArea && otherAreaChoice === "fixed" && otherFee === null) {
      invalid("otherAreaFeeMinor", ar ? "أدخل رسومًا صحيحة بالجنيه، مثل ١٢٫٥٠." : "Enter a valid fee in EGP, for example 12.50.");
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
      if (caught instanceof ApiClientError &&
          (caught.field === "pickupInstructionsAr" || caught.field === "pickupInstructionsEn")) {
        invalid(caught.field, copy.instructionsError);
      } else {
        const message = errorMessage(errors, caught instanceof Error ? caught.message : "internal");
        if (caught instanceof ApiClientError && caught.field && fieldIds[caught.field]) invalid(caught.field, message);
        else setError(message);
        setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
      }
    }
  }

  return (
    <div className="shipping-fulfillment-page">
    <form className="form-card shipping-fulfillment-form" onSubmit={submit} noValidate>
      <p className="form-note">{copy.intro}</p>

      <fieldset className="sales-process-method" disabled={disabled || pending}>
        <legend>{copy.methodTitle}</legend>
        <p className="muted">{copy.methodHint}</p>
        <label className={`sales-process-option${fulfillmentMethod === "delivery" ? " is-selected" : ""}`}>
          <input
            type="radio"
            name="fulfillment-method"
            value="delivery"
            checked={fulfillmentMethod === "delivery"}
            onChange={() => draft.change("fulfillmentMethod", "delivery")}
          />
          <span>
            <strong>{copy.delivery}</strong>
            <span className="muted">{copy.deliveryDetail}</span>
          </span>
        </label>
        <label className={`sales-process-option${fulfillmentMethod === "pickup" ? " is-selected" : ""}`}>
          <input
            type="radio"
            name="fulfillment-method"
            value="pickup"
            checked={fulfillmentMethod === "pickup"}
            onChange={() => draft.change("fulfillmentMethod", "pickup")}
          />
          <span>
            <strong>{copy.pickup}</strong>
            <span className="muted">{copy.pickupDetail}</span>
          </span>
        </label>
      </fieldset>

      {pickup ? (
        <section className="sales-process-section" aria-labelledby="pickup-instructions-title">
          <h2 id="pickup-instructions-title">{copy.pickupInstructionsTitle}</h2>
          <p className="form-note">{copy.pickupInstructionsHint}</p>
          <div className="field-row">
            <div className="field">
              <label htmlFor="pickup-instructions-ar">{copy.pickupInstructionsAr}</label>
              <textarea
                id="pickup-instructions-ar"
                lang="ar"
                dir="rtl"
                rows={4}
                maxLength={500}
                required
                disabled={disabled || pending}
                value={pickupInstructionsAr}
                onChange={(event) => draft.change("pickupInstructionsAr", event.target.value)}
                aria-invalid={fieldError === "pickupInstructionsAr" || undefined}
                aria-describedby={fieldError === "pickupInstructionsAr" ? "pickup-instructions-ar-error" : undefined}
              />
              <FieldError id="pickup-instructions-ar-error" message={fieldError === "pickupInstructionsAr" ? error : null} />
            </div>
            <div className="field">
              <label htmlFor="pickup-instructions-en">{copy.pickupInstructionsEn}</label>
              <textarea
                id="pickup-instructions-en"
                lang="en"
                dir="ltr"
                rows={4}
                maxLength={500}
                required
                disabled={disabled || pending}
                value={pickupInstructionsEn}
                onChange={(event) => draft.change("pickupInstructionsEn", event.target.value)}
                aria-invalid={fieldError === "pickupInstructionsEn" || undefined}
                aria-describedby={fieldError === "pickupInstructionsEn" ? "pickup-instructions-en-error" : undefined}
              />
              <FieldError id="pickup-instructions-en-error" message={fieldError === "pickupInstructionsEn" ? error : null} />
            </div>
          </div>

          <h2>{copy.pickupCustomerTitle}</h2>
          <p className="form-note">{copy.pickupCustomerHint}</p>
          <div className="field-row">
            <div className="field">
              <label htmlFor="pickup-name-requirement">{copy.name}</label>
              <select
                id="pickup-name-requirement"
                disabled={disabled || pending}
                value={pickupNameRequirement}
                onChange={(event) => draft.change("pickupNameRequirement", event.target.value as Requirement)}
              >
                {(["required", "optional", "hidden"] as const).map((value) => (
                  <option key={value} value={value}>{requirementLabel(value)}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="pickup-phone-requirement">{copy.phone}</label>
              <select
                id="pickup-phone-requirement"
                disabled={disabled || pending}
                value={pickupPhoneRequirement}
                onChange={(event) => draft.change("pickupPhoneRequirement", event.target.value as Requirement)}
              >
                {(["required", "optional", "hidden"] as const).map((value) => (
                  <option key={value} value={value}>{requirementLabel(value)}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="sales-process-payment" role="status">
            <h2>{copy.pickupPaymentTitle}</h2>
            <p className={pickupPaymentBlocked ? "form-notice" : "form-note"}>
              {!settings.wallet.enabled
                ? copy.walletDisabled
                : !settings.wallet.ready
                  ? copy.walletIncomplete
                  : copy.walletReady}
            </p>
            <p className="form-note">{copy.verificationNote}</p>
            {pickupPaymentBlocked ? (
              <Link className="text-link" href={`/${locale}/app/stores/${storeId}/settings/payments`}>
                {copy.managePayments}
              </Link>
            ) : null}
          </div>
        </section>
      ) : (
        <section className="sales-process-section" aria-labelledby="pricing-title">
          <h2 id="pricing-title">{copy.pricingTitle}</h2>
          <p className="form-note">{copy.pricingHint}</p>
          {pricingMode === null ? <p className="form-notice" role="status">{copy.invalidRate}</p> : null}
          <fieldset className="sales-process-method" disabled={disabled || pending}>
            <legend className="visually-hidden">{copy.pricingTitle}</legend>
            <label className={`sales-process-option${pricingMode === "free" ? " is-selected" : ""}`}>
              <input
                type="radio"
                name="pricing-mode"
                value="free"
                checked={pricingMode === "free"}
                onChange={() => pricingOption("free")}
              />
              <span>
                <strong>{copy.pricingFree}</strong>
                <span className="muted">{copy.pricingFreeDetail}</span>
              </span>
            </label>
            <label className={`sales-process-option${pricingMode === "fixed" ? " is-selected" : ""}`}>
              <input
                type="radio"
                name="pricing-mode"
                value="fixed"
                checked={pricingMode === "fixed"}
                onChange={() => pricingOption("fixed")}
              />
              <span>
                <strong>{copy.pricingFixed}</strong>
                <span className="muted">{copy.pricingFixedDetail}</span>
              </span>
            </label>
            {pricingMode === "fixed" ? (
              <div className="field">
                <label htmlFor="fixed-fee">{copy.fixedFeeLabel}</label>
                <input
                  id="fixed-fee"
                  inputMode="decimal"
                  dir="ltr"
                  disabled={disabled || pending}
                  value={fixedFee}
                  onChange={(event) => draft.change("fixedFee", event.target.value)}
                  aria-invalid={fieldError === "fixedFeeMinor" || undefined}
                  aria-describedby={fieldError === "fixedFeeMinor" ? "fixed-fee-error" : undefined}
                />
                <FieldError id="fixed-fee-error" message={fieldError === "fixedFeeMinor" ? error : null} />
                <p className="form-note">{copy.fixedFeeHint}</p>
              </div>
            ) : null}
            <label className={`sales-process-option${pricingMode === "area" ? " is-selected" : ""}`}>
              <input
                type="radio"
                name="pricing-mode"
                value="area"
                checked={pricingMode === "area"}
                onChange={() => pricingOption("area")}
              />
              <span>
                <strong>{copy.pricingArea}</strong>
                <span className="muted">{!optionalDefaultEnabled && defaultGroup && !releaseGroup ? <>{copy.currentGroup}: <bdi>{ar ? defaultGroup.nameAr : defaultGroup.nameEn}</bdi></> : copy.pricingAreaDetail}</span>
              </span>
            </label>
          </fieldset>
          <p className="form-note">{copy.pricingPreserveNote}</p>

          {!optionalDefaultEnabled && pricingMode === "area" && defaultGroupId !== null ? (
            <label className="sales-process-option">
              <input type="checkbox" checked={releaseGroup} disabled={disabled || pending}
                onChange={event => draft.change("releaseGroup", event.target.checked)} />
              <span>{copy.letBuyersChoose}</span>
            </label>
          ) : null}
          {optionalDefaultEnabled && pricingMode === "area" ? (
            <div className="field">
              <label htmlFor="default-group">{copy.optionalDefaultGroup}</label>
              <select
                id="default-group"
                value={defaultGroupId ?? ""}
                aria-describedby={fieldError === "defaultGroupId" ? "default-group-hint default-group-error" : "default-group-hint"}
                aria-invalid={fieldError === "defaultGroupId" || undefined}
                disabled={disabled || pending}
                onChange={event => draft.change("defaultGroupId", event.target.value || null)}
              >
                <option value="">{copy.noDefaultGroup}</option>
                {defaultGroupId && !availableGroups.some(zone => zone.id === defaultGroupId) ? (
                  <option value={defaultGroupId} disabled>{copy.invalidRate}</option>
                ) : null}
                {availableGroups.map(zone => (
                  <option key={zone.id} value={zone.id}>{ar ? zone.nameAr : zone.nameEn}</option>
                ))}
              </select>
              <FieldError id="default-group-error" message={fieldError === "defaultGroupId" ? error : null} />
              <p id="default-group-hint" className="form-note">{copy.optionalDefaultHint}</p>
            </div>
          ) : null}
          {buyerChoosesArea ? (
            <details className="advanced-options shipping-other-area" open={draft.dirty || undefined}>
              <summary><span><span id="other-area-title" role="heading" aria-level={2}>{copy.otherAreaTitle}</span> <span className="muted shipping-choice-summary">{otherAreaChoice === "free" ? copy.otherAreaFree : otherAreaChoice === "fixed" ? copy.otherAreaFixed : copy.otherAreaInquiry}</span></span></summary>
              <div className="advanced-options-body" role="group" aria-labelledby="other-area-title">
              <p className="form-note">{copy.otherAreaHint}</p>
              <fieldset className="sales-process-method" disabled={disabled || pending}>
                <legend className="visually-hidden">{copy.otherAreaTitle}</legend>
                <label className={`sales-process-option${otherAreaChoice === "free" ? " is-selected" : ""}`}>
                  <input
                    type="radio"
                    name="other-area-policy"
                    value="free"
                    checked={otherAreaChoice === "free"}
                    onChange={() => draft.change("otherAreaChoice", "free")}
                  />
                  <span>
                    <strong>{copy.otherAreaFree}</strong>
                    <span className="muted">{copy.otherAreaFreeDetail}</span>
                  </span>
                </label>
                <label className={`sales-process-option${otherAreaChoice === "fixed" ? " is-selected" : ""}`}>
                  <input
                    type="radio"
                    name="other-area-policy"
                    value="fixed"
                    checked={otherAreaChoice === "fixed"}
                    onChange={() => draft.change("otherAreaChoice", "fixed")}
                  />
                  <span>
                    <strong>{copy.otherAreaFixed}</strong>
                    <span className="muted">{copy.otherAreaFixedDetail}</span>
                  </span>
                </label>
                {otherAreaChoice === "fixed" ? (
                  <div className="field">
                    <label htmlFor="other-area-fee">{copy.otherAreaFeeLabel}</label>
                    <input
                      id="other-area-fee"
                      inputMode="decimal"
                      dir="ltr"
                      disabled={disabled || pending}
                      value={otherAreaFee}
                      onChange={(event) => draft.change("otherAreaFee", event.target.value)}
                      aria-invalid={fieldError === "otherAreaFeeMinor" || undefined}
                      aria-describedby={fieldError === "otherAreaFeeMinor" ? "other-area-fee-error" : undefined}
                    />
                    <FieldError id="other-area-fee-error" message={fieldError === "otherAreaFeeMinor" ? error : null} />
                  </div>
                ) : null}
                <label className={`sales-process-option${otherAreaChoice === "inquiry" ? " is-selected" : ""}`}>
                  <input
                    type="radio"
                    name="other-area-policy"
                    value="inquiry"
                    checked={otherAreaChoice === "inquiry"}
                    onChange={() => draft.change("otherAreaChoice", "inquiry")}
                  />
                  <span>
                    <strong>{copy.otherAreaInquiry}</strong>
                    <span className="muted">{copy.otherAreaInquiryDetail}</span>
                  </span>
                </label>
              </fieldset>
              </div>
            </details>
          ) : null}
          {buyerChoosesArea && otherAreaChoice === "inquiry" && !conversationsEnabled ? (
            <p className="form-notice">{copy.otherAreaConversationsDisabled}</p>
          ) : null}
        </section>
      )}

      {draft.dirty ? <p className="form-note">{ar ? "تعديلات غير محفوظة. تظل هنا أثناء تنقلك داخل المتجر." : "Unsaved changes stay here while you browse this store."} · <button className="text-link" type="button" disabled={pending || mutation.recovery !== null} onClick={() => { draft.accept(initial, settings.settingsRevision); setError(null); setStatus(null); }}>{ar ? "تجاهل التعديلات" : "Discard changes"}</button></p> : null}
      {error && (!fieldError || !fieldIds[fieldError]) ? <StateMessage kind="error">{error}</StateMessage> : null}
      {status ? <StateMessage kind="success">{status}</StateMessage> : null}
      {disabled ? <p className="form-notice">{copy.readOnly}</p> : null}
      {pickupPaymentBlocked ? <p className="form-notice">{copy.fixPayment}</p> : null}
      <MerchantEditRecovery recovery={mutation.recovery} blocked={blocked} copy={zoneCommon.editRecovery} />
      <div className="merchant-form-actions">
      <button
        className="button"
        type="submit"
        disabled={!online || disabled || pending || blocked || (pickupPaymentBlocked && !mutation.recovery)}
      >
        {mutation.label(zoneCommon, copy.save)}
      </button>
      </div>
      <p className="form-note">{ar ? "تُحفظ التغييرات لهذا المتجر فقط." : "Changes are saved for this store only."}</p>
    </form>
    {!pickup && pricingMode === "area" ? (
      <section className="shipping-fulfillment-groups" aria-labelledby="groups-title">
        <h2 id="groups-title">{copy.groupsTitle}</h2>
        <p className="muted">{copy.groupsHint}</p>
        {conflicts.length > 0 ? (
          <div className="form-notice" role="status">
            <p><strong>{copy.conflictTitle}</strong></p>
            <ul>
              {conflicts.map((conflict) => (
                <li key={`${conflict.zoneId}:${conflict.otherZoneId}:${conflict.destination}`}>
                  {interpolate(copy.conflictLine, {
                    destination: conflict.destination,
                    zoneName: ar ? conflict.otherZoneNameAr : conflict.otherZoneNameEn,
                  })}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <ShippingZonesPanel
          storeId={storeId}
          zones={zones}
          csrf={csrf}
          copy={zoneCopy}
          common={zoneCommon}
          labels={zoneLabels}
          errors={errors}
          disabled={disabled}
          locale={locale}
          embedded
        />
      </section>
    ) : null}
    </div>
  );
}
