"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { moneyInputValue, parseMoneyInput } from "./money";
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

type SaveResponse = {
  settings: Pick<Settings, "settingsRevision" | "pricingMode" | "fixedFeeMinor" | "otherAreaFeeMinor" | "defaultGroupId">;
};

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
}) {
  const router = useRouter();
  const ar = locale === "ar";
  const [fulfillmentMethod, setFulfillmentMethod] = useState<FulfillmentMethod>(
    settings.fulfillmentMethod,
  );
  const [pickupInstructionsAr, setPickupInstructionsAr] = useState(settings.pickupInstructionsAr);
  const [pickupInstructionsEn, setPickupInstructionsEn] = useState(settings.pickupInstructionsEn);
  const [pickupNameRequirement, setPickupNameRequirement] = useState<Requirement>(
    settings.pickupCustomerNameRequirement,
  );
  const [pickupPhoneRequirement, setPickupPhoneRequirement] = useState<Requirement>(
    settings.pickupCustomerPhoneRequirement,
  );
  const [pricingMode, setPricingMode] = useState<PricingMode | null>(settings.pricingMode);
  const [defaultGroupId, setDefaultGroupId] = useState(settings.defaultGroupId);
  const [releaseGroup, setReleaseGroup] = useState(false);
  const defaultGroup = zones.find(zone => zone.id === defaultGroupId);
  const buyerChoosesArea = pricingMode === "area" && (defaultGroupId === null || releaseGroup);
  const [fixedFee, setFixedFee] = useState(
    settings.fixedFeeMinor !== null ? moneyInputValue(settings.fixedFeeMinor) : "",
  );
  // Initialize strictly from the stored policy. New stores are created with
  // an explicit zero; a historical NULL always remains visible as inquiry.
  const [otherAreaChoice, setOtherAreaChoice] = useState<OtherAreaChoice>(
    settings.otherAreaFeeMinor === null ? "inquiry"
      : settings.otherAreaFeeMinor === 0 ? "free" : "fixed",
  );
  const [otherAreaFee, setOtherAreaFee] = useState(
    settings.otherAreaFeeMinor !== null && settings.otherAreaFeeMinor > 0
      ? moneyInputValue(settings.otherAreaFeeMinor) : "",
  );
  // Compare against the values the merchant saw, not a later server refresh.
  const [savedPricing, setSavedPricing] = useState({
    mode: settings.pricingMode,
    fixed: settings.fixedFeeMinor,
    other: settings.otherAreaFeeMinor,
  });
  const [revision, setRevision] = useState(settings.settingsRevision);
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const pickup = fulfillmentMethod === "pickup";
  // pickupPaymentBlocked describes the saved method, which may still be delivery.
  const pickupPaymentBlocked = pickup && !settings.wallet.ready;

  function requirementLabel(value: Requirement): string {
    return value === "required" ? copy.required : value === "optional" ? copy.optional : copy.hidden;
  }

  function pricingOption(mode: PricingMode) {
    setPricingMode(mode);
    setFieldError(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || pending || pickupPaymentBlocked) return;
    if (pickup && (!pickupInstructionsAr.trim() || !pickupInstructionsEn.trim())) {
      setError(copy.instructionsError);
      setFieldError(pickupInstructionsAr.trim() ? "pickupInstructionsEn" : "pickupInstructionsAr");
      setStatus(null);
      return;
    }
    const fee = !pickup && pricingMode === "fixed" ? parseMoneyInput(fixedFee) : null;
    if (!pickup && pricingMode === "fixed" && (fee === null || fee === 0)) {
      setError(copy.fixedFeeHint);
      setFieldError("fixedFeeMinor");
      setStatus(null);
      return;
    }
    const otherFee =
      !pickup && buyerChoosesArea && otherAreaChoice === "fixed"
        ? parseMoneyInput(otherAreaFee)
        : null;
    if (
      !pickup && buyerChoosesArea && otherAreaChoice === "fixed" && otherFee === null
    ) {
      setError(errorMessage(errors, "invalid_input"));
      setFieldError("otherAreaFeeMinor");
      setStatus(null);
      return;
    }
    const nextOther = !buyerChoosesArea ? savedPricing.other
      : otherAreaChoice === "free" ? 0 : otherAreaChoice === "inquiry" ? null : otherFee;
    const pricingChanged = !pickup && (pricingMode !== savedPricing.mode ||
      (pricingMode === "area" && releaseGroup && defaultGroupId !== null) ||
      (pricingMode === "fixed" && fee !== savedPricing.fixed) ||
      (buyerChoosesArea && nextOther !== savedPricing.other));
    setPending(true);
    setError(null);
    setFieldError(null);
    setStatus(null);
    try {
      const result = await postJson<SaveResponse>(
        `/api/stores/${storeId}/shipping-fulfillment`,
        {
          fulfillmentMethod,
          pickupInstructionsAr,
          pickupInstructionsEn,
          pickupCustomerNameRequirement: pickupNameRequirement,
          pickupCustomerPhoneRequirement: pickupPhoneRequirement,
          pricingMode: pricingChanged ? pricingMode : undefined,
          replaceDefaultGroup: pricingChanged && (defaultGroupId !== null || savedPricing.mode === null) && (pricingMode === "free" || pricingMode === "fixed")
            ? true : undefined,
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
          operationKey,
        },
        { csrf },
      );
      const updated = result.settings;
      setSavedPricing({ mode: updated.pricingMode, fixed: updated.fixedFeeMinor, other: updated.otherAreaFeeMinor });
      setPricingMode(updated.pricingMode);
      setDefaultGroupId(updated.defaultGroupId);
      setReleaseGroup(false);
      setFixedFee(updated.fixedFeeMinor === null ? "" : moneyInputValue(updated.fixedFeeMinor));
      setOtherAreaChoice(updated.otherAreaFeeMinor === null ? "inquiry" : updated.otherAreaFeeMinor === 0 ? "free" : "fixed");
      setOtherAreaFee(updated.otherAreaFeeMinor !== null && updated.otherAreaFeeMinor > 0
        ? moneyInputValue(updated.otherAreaFeeMinor) : "");
      setRevision(updated.settingsRevision);
      setOperationKey(crypto.randomUUID());
      setStatus(copy.saved);
      router.refresh();
    } catch (caught) {
      if (
        caught instanceof ApiClientError &&
        (caught.field === "pickupInstructionsAr" || caught.field === "pickupInstructionsEn")
      ) {
        setError(copy.instructionsError);
        setFieldError(caught.field);
      } else {
        setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
        setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
      }
    } finally {
      setPending(false);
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
            onChange={() => setFulfillmentMethod("delivery")}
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
            onChange={() => setFulfillmentMethod("pickup")}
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
                onChange={(event) => setPickupInstructionsAr(event.target.value)}
                aria-invalid={fieldError === "pickupInstructionsAr" || undefined}
              />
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
                onChange={(event) => setPickupInstructionsEn(event.target.value)}
                aria-invalid={fieldError === "pickupInstructionsEn" || undefined}
              />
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
                onChange={(event) => setPickupNameRequirement(event.target.value as Requirement)}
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
                onChange={(event) => setPickupPhoneRequirement(event.target.value as Requirement)}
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
                  onChange={(event) => setFixedFee(event.target.value)}
                  aria-invalid={fieldError === "fixedFeeMinor" || undefined}
                />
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
                <span className="muted">{defaultGroup && !releaseGroup ? <>{copy.currentGroup}: <bdi>{ar ? defaultGroup.nameAr : defaultGroup.nameEn}</bdi></> : copy.pricingAreaDetail}</span>
              </span>
            </label>
          </fieldset>
          <p className="form-note">{copy.pricingPreserveNote}</p>

          {pricingMode === "area" && defaultGroupId !== null ? (
            <label className="sales-process-option">
              <input type="checkbox" checked={releaseGroup} disabled={disabled || pending}
                onChange={event => setReleaseGroup(event.target.checked)} />
              <span>{copy.letBuyersChoose}</span>
            </label>
          ) : null}
          {buyerChoosesArea ? (
            <div className="shipping-fulfillment-subsection" role="group" aria-labelledby="other-area-title">
              <h2 id="other-area-title">{copy.otherAreaTitle}</h2>
              <p className="form-note">{copy.otherAreaHint}</p>
              <fieldset className="sales-process-method" disabled={disabled || pending}>
                <legend className="visually-hidden">{copy.otherAreaTitle}</legend>
                <label className={`sales-process-option${otherAreaChoice === "free" ? " is-selected" : ""}`}>
                  <input
                    type="radio"
                    name="other-area-policy"
                    value="free"
                    checked={otherAreaChoice === "free"}
                    onChange={() => setOtherAreaChoice("free")}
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
                    onChange={() => setOtherAreaChoice("fixed")}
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
                      onChange={(event) => setOtherAreaFee(event.target.value)}
                      aria-invalid={fieldError === "otherAreaFeeMinor" || undefined}
                    />
                  </div>
                ) : null}
                <label className={`sales-process-option${otherAreaChoice === "inquiry" ? " is-selected" : ""}`}>
                  <input
                    type="radio"
                    name="other-area-policy"
                    value="inquiry"
                    checked={otherAreaChoice === "inquiry"}
                    onChange={() => setOtherAreaChoice("inquiry")}
                  />
                  <span>
                    <strong>{copy.otherAreaInquiry}</strong>
                    <span className="muted">{copy.otherAreaInquiryDetail}</span>
                  </span>
                </label>
              </fieldset>
              {otherAreaChoice === "inquiry" && !conversationsEnabled ? (
                <p className="form-notice">{copy.otherAreaConversationsDisabled}</p>
              ) : null}
            </div>
          ) : null}
        </section>
      )}

      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {status ? <StateMessage kind="success">{status}</StateMessage> : null}
      {disabled ? <p className="form-notice">{copy.readOnly}</p> : null}
      {pickupPaymentBlocked ? <p className="form-notice">{copy.fixPayment}</p> : null}
      <button
        className="button"
        type="submit"
        disabled={disabled || pending || pickupPaymentBlocked}
      >
        {pending ? copy.saving : copy.save}
      </button>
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
