"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { StateMessage } from "./state-message";
import type { SalesProcessCopy } from "@/i18n/sales-process";

type Requirement = "required" | "optional" | "hidden";
type FulfillmentMethod = "delivery" | "pickup";

type Settings = {
  fulfillmentMethod: FulfillmentMethod;
  pickupInstructionsAr: string;
  pickupInstructionsEn: string;
  pickupCustomerNameRequirement: Requirement;
  pickupCustomerPhoneRequirement: Requirement;
  deliveryCustomerNameRequirement: Requirement;
  quantitySelectionEnabled: boolean;
  inventoryTrackingEnabled: boolean;
  inventoryTrackingReviewedAt: string | Date | null;
  settingsRevision: number;
  inventoryReservations: {
    active: number;
    units: number;
  };
  wallet: {
    enabled: boolean;
    ready: boolean;
  };
};

type SaveResponse = {
  settings: { settingsRevision: number };
};

export function SalesProcessForm({
  locale,
  storeId,
  settings,
  csrf,
  copy,
  errors,
  disabled,
}: {
  locale: "ar" | "en";
  storeId: string;
  settings: Settings;
  csrf: string;
  copy: SalesProcessCopy;
  errors: Record<string, string>;
  disabled: boolean;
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
  const [deliveryNameRequirement, setDeliveryNameRequirement] = useState<Requirement>(
    settings.deliveryCustomerNameRequirement,
  );
  const [quantitySelectionEnabled, setQuantitySelectionEnabled] = useState(
    settings.quantitySelectionEnabled,
  );
  const [inventoryTrackingEnabled, setInventoryTrackingEnabled] = useState(
    settings.inventoryTrackingEnabled,
  );
  const [inventoryReviewConfirmed, setInventoryReviewConfirmed] = useState(false);
  const [revision, setRevision] = useState(settings.settingsRevision);
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  // pickupPaymentReady describes the saved method, which may still be delivery.
  const pickupPaymentBlocked = fulfillmentMethod === "pickup" && !settings.wallet.ready;
  const enablingInventoryTracking =
    inventoryTrackingEnabled && !settings.inventoryTrackingEnabled;
  const fieldError = (code: string) => errors[code];

  function requirementLabel(value: Requirement): string {
    return value === "required" ? copy.required : value === "optional" ? copy.optional : copy.hidden;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || pending || pickupPaymentBlocked) return;
    if (enablingInventoryTracking && !inventoryReviewConfirmed) {
      setError(fieldError("inventory_review_required") ?? copy.inventoryReviewRequired);
      setStatus(null);
      return;
    }
    setPending(true);
    setError(null);
    setStatus(null);
    try {
      const result = await postJson<SaveResponse>(
        `/api/stores/${storeId}/sales-process`,
        {
          fulfillmentMethod,
          pickupInstructionsAr,
          pickupInstructionsEn,
          pickupCustomerNameRequirement: pickupNameRequirement,
          pickupCustomerPhoneRequirement: pickupPhoneRequirement,
          deliveryCustomerNameRequirement: deliveryNameRequirement,
          quantitySelectionEnabled,
          inventoryTrackingEnabled,
          inventoryReviewConfirmed: enablingInventoryTracking
            ? inventoryReviewConfirmed
            : undefined,
          expectedRevision: revision,
          operationKey,
        },
        { csrf },
      );
      setRevision(result.settings.settingsRevision);
      setOperationKey(crypto.randomUUID());
      setInventoryReviewConfirmed(false);
      setStatus(copy.saved);
      router.refresh();
    } catch (caught) {
      if (
        caught instanceof ApiClientError &&
        (caught.field === "pickupInstructionsAr" || caught.field === "pickupInstructionsEn")
      ) {
        setError(copy.instructionsError);
      } else {
        setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="form-card sales-process-form" onSubmit={submit} noValidate>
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

      {fulfillmentMethod === "delivery" ? (
        <section className="sales-process-section" aria-labelledby="delivery-customer-title">
          <h2 id="delivery-customer-title">{copy.deliveryCustomerTitle}</h2>
          <p className="form-note">{copy.deliveryCustomerHint}</p>
          <div className="field-row">
            <div className="field">
              <label htmlFor="delivery-name-requirement">{copy.name}</label>
              <select
                id="delivery-name-requirement"
                disabled={disabled || pending}
                value={deliveryNameRequirement}
                onChange={(event) => setDeliveryNameRequirement(event.target.value as Requirement)}
              >
                {(["required", "optional", "hidden"] as const).map((value) => (
                  <option key={value} value={value}>{requirementLabel(value)}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <span className="field-label">{copy.phone}</span>
              <p className="form-note">{copy.phoneRequiredForDelivery}</p>
            </div>
          </div>
        </section>
      ) : null}

      {fulfillmentMethod === "pickup" ? (
        <section className="sales-process-section" aria-labelledby="pickup-instructions-title">
          <h2 id="pickup-instructions-title">{copy.instructionsTitle}</h2>
          <p className="form-note">{copy.instructionsHint}</p>
          <div className="field-row">
            <div className="field">
              <label htmlFor="pickup-instructions-ar">{copy.instructionsAr}</label>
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
              />
            </div>
            <div className="field">
              <label htmlFor="pickup-instructions-en">{copy.instructionsEn}</label>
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
              />
            </div>
          </div>

          <h2>{copy.customerTitle}</h2>
          <p className="form-note">{copy.customerHint}</p>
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
            <h2>{copy.paymentTitle}</h2>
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
      ) : null}

      <section className="sales-process-section" aria-labelledby="quantity-title">
        <h2 id="quantity-title">{copy.quantityTitle}</h2>
        <label className="sales-process-check">
          <input
            type="checkbox"
            checked={quantitySelectionEnabled}
            disabled={disabled || pending}
            onChange={(event) => setQuantitySelectionEnabled(event.target.checked)}
          />
          {copy.quantityEnabled}
        </label>
        <p className="form-note">{copy.quantityHint}</p>
      </section>

      <section className="sales-process-section" aria-labelledby="inventory-title">
        <h2 id="inventory-title">{copy.inventoryTitle}</h2>
        <label className="sales-process-check">
          <input
            type="checkbox"
            checked={inventoryTrackingEnabled}
            disabled={disabled || pending}
            onChange={(event) => {
              setInventoryTrackingEnabled(event.target.checked);
              if (!event.target.checked) setInventoryReviewConfirmed(false);
            }}
          />
          {copy.inventoryEnabled}
        </label>
        <p className="form-note">{copy.inventoryHint}</p>
        <p className={inventoryTrackingEnabled ? "form-note" : "form-notice"}>
          {inventoryTrackingEnabled ? copy.inventoryImpactOn : copy.inventoryImpactOff}
        </p>
        {!settings.inventoryTrackingEnabled ? (
          <div className="sales-process-impact" role="status">
            <p>{copy.inventoryReviewRequired}</p>
            <p>
              {copy.inventoryReservations}: {settings.inventoryReservations.active} ·{" "}
              {settings.inventoryReservations.units}
            </p>
            {settings.inventoryTrackingReviewedAt ? (
              <p className="muted">
                {copy.inventoryReviewRecorded}:{" "}
                <span dir="ltr">
                  {new Date(settings.inventoryTrackingReviewedAt).toISOString().slice(0, 10)}
                </span>
              </p>
            ) : null}
            {inventoryTrackingEnabled ? (
              <label className="sales-process-check">
                <input
                  type="checkbox"
                  checked={inventoryReviewConfirmed}
                  disabled={disabled || pending}
                  onChange={(event) => setInventoryReviewConfirmed(event.target.checked)}
                />
                {copy.inventoryReviewConfirm}
              </label>
            ) : null}
            <p>
              <Link className="text-link" href={`/${locale}/app/stores/${storeId}/products`}>
                {copy.inventoryManage}
              </Link>
            </p>
          </div>
        ) : null}
      </section>

      <section className="sales-process-impact" aria-labelledby="impact-title">
        <h2 id="impact-title">{copy.impactTitle}</h2>
        <p>{fulfillmentMethod === "pickup" ? copy.pickupImpact : copy.deliveryImpact}</p>
        <p>{inventoryTrackingEnabled ? copy.inventoryImpactOn : copy.inventoryImpactOff}</p>
      </section>

      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {status ? <StateMessage kind="success">{status}</StateMessage> : null}
      {disabled ? <p className="form-notice">{copy.readOnly}</p> : null}
      <button
        className="button"
        type="submit"
        disabled={disabled || pending || pickupPaymentBlocked}
      >
        {pending ? copy.saving : copy.save}
      </button>
      <p className="form-note">{ar ? "تُحفظ التغييرات لهذا المتجر فقط." : "Changes are saved for this store only."}</p>
    </form>
  );
}
