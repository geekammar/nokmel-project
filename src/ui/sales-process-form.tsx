"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { MerchantEditRecovery, useMerchantEditSave } from "./merchant-edit-save";
import { useMerchantOnline } from "./merchant-online";
import { errorMessage } from "./error-message";
import { StateMessage } from "./state-message";
import type { CatalogCopy } from "@/i18n/catalog";
import type { SalesProcessCopy } from "@/i18n/sales-process";

type Requirement = "required" | "optional" | "hidden";

type Settings = {
  fulfillmentMethod: "delivery" | "pickup";
  deliveryCustomerNameRequirement: Requirement;
  quantitySelectionEnabled: boolean;
  inventoryTrackingEnabled: boolean;
  inventoryTrackingReviewedAt: string | Date | null;
  settingsRevision: number;
  inventoryReservations: {
    active: number;
    units: number;
  };
};

type SavedSettings = Pick<Settings, "inventoryTrackingEnabled"> & {
  id: string; storeId: string; revision: number;
};

export function SalesProcessForm({
  locale,
  storeId,
  settings,
  csrf,
  copy,
  common,
  errors,
  disabled,
  fulfillmentLabel,
  stockReview,
}: {
  locale: "ar" | "en";
  storeId: string;
  settings: Settings;
  csrf: string;
  copy: SalesProcessCopy;
  common: CatalogCopy["common"];
  errors: Record<string, string>;
  disabled: boolean;
  /** Localized current fulfillment method label for the read-only summary. */
  fulfillmentLabel: string;
  stockReview?: ReactNode;
}) {
  const router = useRouter();
  const online = useMerchantOnline();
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
  const [savedTracking, setSavedTracking] = useState(settings.inventoryTrackingEnabled);
  const mutation = useMerchantEditSave<SavedSettings>({
    endpoint: `/api/stores/${storeId}/sales-process`, id: storeId, storeId, csrf, resultKey: "settings",
  });
  const pending = mutation.pending;
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const enablingInventoryTracking = inventoryTrackingEnabled && !savedTracking;
  const body = {
    deliveryCustomerNameRequirement: deliveryNameRequirement,
    quantitySelectionEnabled,
    inventoryTrackingEnabled,
    inventoryReviewConfirmed: enablingInventoryTracking ? inventoryReviewConfirmed : undefined,
    expectedRevision: revision,
  };
  const blocked = mutation.blocked(body);
  const fieldError = (code: string) => errors[code];

  function requirementLabel(value: Requirement): string {
    return value === "required" ? copy.required : value === "optional" ? copy.optional : copy.hidden;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || pending || blocked) return;
    if (enablingInventoryTracking && !inventoryReviewConfirmed) {
      setError(fieldError("inventory_review_required") ?? copy.inventoryReviewRequired);
      setStatus(null);
      return;
    }
    setError(null);
    setStatus(null);
    const result = await mutation.save(body);
    if (result.kind === "saved") {
      setRevision(result.row.revision);
      setSavedTracking(result.row.inventoryTrackingEnabled);
      setInventoryReviewConfirmed(false);
      setStatus(copy.saved);
      router.refresh();
    } else if (result.kind === "error") {
      const caught = result.error;
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    }
  }

  return (
    <form className="form-card sales-process-form" onSubmit={submit} noValidate>
      <p className="form-note">{copy.intro}</p>

      <section className="sales-process-section" aria-labelledby="fulfillment-summary-title">
        <h2 id="fulfillment-summary-title">{copy.fulfillmentSummaryTitle}</h2>
        <p className="form-note">{copy.fulfillmentSummaryHint}</p>
        <p className="readonly-value">{fulfillmentLabel}</p>
        <p>
          <Link className="text-link" href={`/${locale}/app/stores/${storeId}/settings/shipping`}>
            {copy.manageFulfillment}
          </Link>
        </p>
      </section>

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
              onChange={(event) => { setStatus(null); setDeliveryNameRequirement(event.target.value as Requirement); }}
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

      <section className="sales-process-section" aria-labelledby="quantity-title">
        <h2 id="quantity-title">{copy.quantityTitle}</h2>
        <label className="sales-process-check">
          <input
            type="checkbox"
            checked={quantitySelectionEnabled}
            disabled={disabled || pending}
            onChange={(event) => { setStatus(null); setQuantitySelectionEnabled(event.target.checked); }}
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
              setStatus(null);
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
        {!savedTracking ? (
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
        {!savedTracking ? stockReview : null}
      </section>

      <MerchantEditRecovery recovery={mutation.recovery} blocked={blocked} copy={common.editRecovery} />
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {status ? <StateMessage kind="success">{status}</StateMessage> : null}
      {disabled ? <p className="form-notice">{copy.readOnly}</p> : null}
      <button
        className="button"
        type="submit"
        disabled={!online || disabled || pending || blocked}
      >
        {mutation.label(common, copy.save)}
      </button>
      <p className="form-note">
        {locale === "ar" ? "تُحفظ التغييرات لهذا المتجر فقط." : "Changes are saved for this store only."}
      </p>
    </form>
  );
}
