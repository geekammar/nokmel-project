"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2SettingsCopy } from "@/i18n/merchant-v2-settings";
import type { SalesProcessCopy } from "@/i18n/sales-process";
import { errorMessage } from "@/ui/error-message";
import { MerchantEditRecovery, useMerchantEditSave } from "@/ui/merchant-edit-save";
import { useMerchantOnline } from "@/ui/merchant-online";
import { MerchantButton, MerchantNotice, MerchantStatusBadge } from "../index";
import styles from "./settings.module.css";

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
  id: string;
  storeId: string;
  revision: number;
};

/**
 * M50 — Sales Process & Inventory Settings.
 * Keeps fulfillment method strictly read-only here (links to /settings/shipping),
 * requires explicit review confirmation before re-enabling inventory tracking,
 * and preserves expectedRevision + operationKey recovery semantics.
 */
export function SalesProcessV2({
  locale,
  storeId,
  settings,
  csrf,
  copy,
  v2Copy,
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
  v2Copy: MerchantV2SettingsCopy;
  common: CatalogCopy["common"];
  errors: Record<string, string>;
  disabled: boolean;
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
    endpoint: `/api/stores/${storeId}/sales-process`,
    id: storeId,
    storeId,
    csrf,
    resultKey: "settings",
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
    <form
      className={`form-card sales-process-form ${styles.formRoot}`}
      onSubmit={submit}
      noValidate
      data-merchant-v2="m50-sales-process-form"
    >
      <p className={styles.noteText}>{copy.intro}</p>

      {/* Read-only fulfillment summary separating delivery vs pickup */}
      <section className={styles.sectionCard} aria-labelledby="fulfillment-summary-title">
        <div className={styles.sectionHeader}>
          <h2 id="fulfillment-summary-title" className={styles.sectionTitle}>
            {copy.fulfillmentSummaryTitle}
          </h2>
          <MerchantStatusBadge tone="neutral" className={styles.badgeIsolate}>
            {v2Copy.salesReadOnlyFulfillmentBadge}
          </MerchantStatusBadge>
        </div>
        <p className={styles.noteText}>{copy.fulfillmentSummaryHint}</p>
        <p className={styles.readonlyChip} data-merchant-v2="m50-fulfillment-method">
          {fulfillmentLabel}
        </p>
        <Link
          className={styles.backLink}
          href={`/${locale}/app/stores/${storeId}/settings/shipping`}
        >
          {copy.manageFulfillment}
        </Link>
      </section>

      {/* Delivery customer data requirements */}
      <section className={styles.sectionCard} aria-labelledby="delivery-customer-title">
        <h2 id="delivery-customer-title" className={styles.sectionTitle}>
          {copy.deliveryCustomerTitle}
        </h2>
        <p className={styles.noteText}>{copy.deliveryCustomerHint}</p>
        <div className={styles.fieldGrid}>
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="delivery-name-requirement">
              {copy.name}
            </label>
            <select
              id="delivery-name-requirement"
              className={styles.select}
              disabled={disabled || pending}
              value={deliveryNameRequirement}
              onChange={(event) => {
                setStatus(null);
                setDeliveryNameRequirement(event.target.value as Requirement);
              }}
            >
              {(["required", "optional", "hidden"] as const).map((value) => (
                <option key={value} value={value}>
                  {requirementLabel(value)}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.field}>
            <span className={styles.fieldLabel}>{copy.phone}</span>
            <p className={styles.noteText}>{copy.phoneRequiredForDelivery}</p>
          </div>
        </div>
      </section>

      {/* Quantity selection */}
      <section className={styles.sectionCard} aria-labelledby="quantity-title">
        <h2 id="quantity-title" className={styles.sectionTitle}>
          {copy.quantityTitle}
        </h2>
        <label className={styles.checkLabel}>
          <input
            type="checkbox"
            className={styles.checkInput}
            checked={quantitySelectionEnabled}
            disabled={disabled || pending}
            onChange={(event) => {
              setStatus(null);
              setQuantitySelectionEnabled(event.target.checked);
            }}
          />
          <span>{copy.quantityEnabled}</span>
        </label>
        <p className={styles.noteText}>{copy.quantityHint}</p>
      </section>

      {/* Inventory tracking & explicit review */}
      <section className={styles.sectionCard} aria-labelledby="inventory-title">
        <div className={styles.sectionHeader}>
          <h2 id="inventory-title" className={styles.sectionTitle}>
            {copy.inventoryTitle}
          </h2>
          {!savedTracking ? (
            <MerchantStatusBadge tone="warning" className={styles.badgeIsolate}>
              {v2Copy.salesReviewBadge}
            </MerchantStatusBadge>
          ) : null}
        </div>
        <label className={styles.checkLabel}>
          <input
            type="checkbox"
            className={styles.checkInput}
            checked={inventoryTrackingEnabled}
            disabled={disabled || pending}
            onChange={(event) => {
              setStatus(null);
              setInventoryTrackingEnabled(event.target.checked);
              if (!event.target.checked) setInventoryReviewConfirmed(false);
            }}
          />
          <span>{copy.inventoryEnabled}</span>
        </label>
        <p className={styles.noteText}>{copy.inventoryHint}</p>
        <MerchantNotice
          className={styles.noticeIsolate}
          tone={inventoryTrackingEnabled ? "info" : "warning"}
          icon={inventoryTrackingEnabled ? "info" : "warning"}
        >
          {inventoryTrackingEnabled ? copy.inventoryImpactOn : copy.inventoryImpactOff}
        </MerchantNotice>

        {!savedTracking ? (
          <div className={styles.field} role="status" data-merchant-v2="m50-inventory-impact">
            <p className={styles.noteText}>{copy.inventoryReviewRequired}</p>
            <dl className={styles.statusGrid}>
              <div className={styles.statusCell}>
                <dt className={styles.statusCellLabel}>{v2Copy.salesActiveReservationsLabel}</dt>
                <dd className={styles.statusCellValue} dir="ltr">
                  {settings.inventoryReservations.active}
                </dd>
              </div>
              <div className={styles.statusCell}>
                <dt className={styles.statusCellLabel}>{v2Copy.salesReservedUnitsLabel}</dt>
                <dd className={styles.statusCellValue} dir="ltr">
                  {settings.inventoryReservations.units}
                </dd>
              </div>
            </dl>
            {settings.inventoryTrackingReviewedAt ? (
              <p className={styles.noteText}>
                {copy.inventoryReviewRecorded}:{" "}
                <span dir="ltr">
                  {new Date(settings.inventoryTrackingReviewedAt).toISOString().slice(0, 10)}
                </span>
              </p>
            ) : null}
            {inventoryTrackingEnabled ? (
              <label className={styles.checkLabel} data-merchant-v2="m50-inventory-review-confirm">
                <input
                  type="checkbox"
                  className={styles.checkInput}
                  checked={inventoryReviewConfirmed}
                  disabled={disabled || pending}
                  onChange={(event) => setInventoryReviewConfirmed(event.target.checked)}
                />
                <span>{copy.inventoryReviewConfirm}</span>
              </label>
            ) : null}
            <Link
              className={styles.backLink}
              href={`/${locale}/app/stores/${storeId}/products`}
            >
              {copy.inventoryManage}
            </Link>
          </div>
        ) : null}
        {!savedTracking ? stockReview : null}
      </section>

      <MerchantEditRecovery
        recovery={mutation.recovery}
        blocked={blocked}
        copy={common.editRecovery}
        onDismiss={mutation.abandon}
      />
      {error ? (
        <MerchantNotice
          className={`form-error ${styles.noticeIsolate}`}
          tone="error"
          icon="error"
          role="alert"
          data-merchant-v2="m50-error"
        >
          {error}
        </MerchantNotice>
      ) : null}
      {status ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="success"
          role="status"
          data-merchant-v2="m50-saved"
        >
          {status}
        </MerchantNotice>
      ) : null}
      {disabled ? (
        <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="lock">
          {copy.readOnly}
        </MerchantNotice>
      ) : null}

      <div className={styles.saveCard}>
        <MerchantButton
          type="submit"
          variant="primary"
          fullWidth
          disabled={!online || disabled || pending || blocked}
          data-merchant-v2="m50-save-button"
        >
          {mutation.label(common, copy.save)}
        </MerchantButton>
        <p className={styles.noteText}>
          {locale === "ar"
            ? "تُحفظ التغييرات لهذا المتجر فقط."
            : "Changes are saved for this store only."}
        </p>
      </div>
    </form>
  );
}
