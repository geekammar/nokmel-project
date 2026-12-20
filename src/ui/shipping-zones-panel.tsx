"use client";

import { useMerchantOnline } from "./merchant-online";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
import { MerchantEditRecovery, useMerchantEditSave } from "./merchant-edit-save";
import { moneyInputValue, parseMoneyInput } from "./money";
import { StateMessage } from "./state-message";
import type { CatalogCopy } from "@/i18n/catalog";

type Zone = {
  id: string;
  nameAr: string;
  nameEn: string;
  feeMinor: number;
  destinations: string[];
  enabled: boolean;
  revision: number;
};

export function ShippingZonesPanel({
  storeId,
  zones,
  csrf,
  copy,
  common,
  labels,
  errors,
  disabled,
  locale,
  embedded,
}: {
  storeId: string;
  zones: Zone[];
  csrf: string;
  copy: CatalogCopy["zones"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  locale: "ar" | "en";
  /** Embedded inside the unified Shipping & Fulfillment form. */
  embedded?: boolean;
}) {
  const [addOpen, setAddOpen] = useState(false);
  const content = (
    <>
      {zones.length === 0 ? <p className="muted">{copy.noZones}</p> : (
        <ul className="entity-list">
          {zones.map((zone) => (
            <ZoneRow
              key={zone.id}
              zone={zone}
              storeId={storeId}
              csrf={csrf}
              copy={copy}
              common={common}
              labels={labels}
              errors={errors}
              disabled={disabled}
              locale={locale}
            />
          ))}
        </ul>
      )}
      {disabled ? null : addOpen ? (
        <AddZoneForm
          storeId={storeId}
          csrf={csrf}
          copy={copy}
          common={common}
          labels={labels}
          errors={errors}
          locale={locale}
        />
      ) : (
        <div className="pagination-row">
          <button
            className="button"
            type="button"
            onClick={() => setAddOpen(true)}
          >
            {copy.addZoneAction}
          </button>
        </div>
      )}
      <p className="form-note">{copy.disabledNote}</p>
    </>
  );

  if (embedded) {
    return <div className="shipping-zones-embedded">{content}</div>;
  }
  return (
    <section className="panel" aria-labelledby="zones-title">
      <h2 id="zones-title">{copy.title}</h2>
      <p className="muted">{copy.description}</p>
      {content}
    </section>
  );
}

function conflictMessage(
  copy: CatalogCopy["zones"],
  locale: "ar" | "en",
  caught: unknown,
): string | null {
  if (!(caught instanceof ApiClientError) || caught.code !== "shipping_destination_conflict") {
    return null;
  }
  const details = caught.details;
  const destination = typeof details?.destination === "string" ? details.destination : "";
  const zoneName =
    locale === "ar"
      ? typeof details?.zoneNameAr === "string" ? details.zoneNameAr : ""
      : typeof details?.zoneNameEn === "string" ? details.zoneNameEn : "";
  return copy.destinationConflict
    .replace("{destination}", destination)
    .replace("{zoneName}", zoneName);
}

function ZoneRow({
  zone,
  storeId,
  csrf,
  copy,
  common,
  labels,
  errors,
  disabled,
  locale,
}: {
  zone: Zone;
  storeId: string;
  csrf: string;
  copy: CatalogCopy["zones"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  locale: "ar" | "en";
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const [nameAr, setNameAr] = useState(zone.nameAr);
  const [nameEn, setNameEn] = useState(zone.nameEn);
  const [fee, setFee] = useState(moneyInputValue(zone.feeMinor));
  const [destinations, setDestinations] = useState<string[]>(zone.destinations);
  const [enabled, setEnabled] = useState(zone.enabled);
  const [revision, setRevision] = useState(zone.revision);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const mutation = useMerchantEditSave<Zone & { storeId: string }>({
    endpoint: `/api/stores/${storeId}/zones/${zone.id}`,
    id: zone.id, storeId, csrf, resultKey: "zone",
  });
  const pending = mutation.pending;
  const feeMinor = parseMoneyInput(fee);
  const body = { nameAr, nameEn, feeMinor, destinations, enabled, expectedRevision: revision };
  const blocked = mutation.blocked(body);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || pending || blocked) return;
    if (feeMinor === null) {
      setError(errorMessage(errors, "invalid_input"));
      return;
    }
    setError(null);
    setStatus(null);
    const result = await mutation.save(body);
    if (result.kind === "saved") {
      setRevision(result.row.revision);
      setStatus(copy.saved);
      router.refresh();
    } else if (result.kind === "error") {
      const caught = result.error;
      setError(conflictMessage(copy, locale, caught) ?? errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    }
  }

  return (
    <li>
      <form className="zone-row" onSubmit={save} noValidate>
        <div className="field-row">
          <div className="field">
            <label htmlFor={`zone-ar-${zone.id}`}>{copy.nameAr}</label>
            <input
              id={`zone-ar-${zone.id}`}
              lang="ar"
              dir="rtl"
              maxLength={80}
              required
              value={nameAr}
              onChange={(event) => setNameAr(event.target.value)}
              disabled={disabled || pending}
            />
          </div>
          <div className="field">
            <label htmlFor={`zone-en-${zone.id}`}>{copy.nameEn}</label>
            <input
              id={`zone-en-${zone.id}`}
              lang="en"
              dir="ltr"
              maxLength={80}
              required
              value={nameEn}
              onChange={(event) => setNameEn(event.target.value)}
              disabled={disabled || pending}
            />
          </div>
        </div>
        <ZoneDestinationsInput id={`zone-destinations-${zone.id}`} copy={copy} value={destinations}
          onChange={setDestinations} disabled={disabled || pending} />
        <div className="field-row">
          <div className="field">
            <label htmlFor={`zone-fee-${zone.id}`}>{copy.fee}</label>
            <input
              id={`zone-fee-${zone.id}`}
              inputMode="decimal"
              dir="ltr"
              required
              value={fee}
              onChange={(event) => setFee(event.target.value)}
              disabled={disabled || pending}
            />
          </div>
          <label className="check-field" htmlFor={`zone-enabled-${zone.id}`}>
            <input
              id={`zone-enabled-${zone.id}`}
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
              disabled={disabled || pending}
            />
            {copy.enabled}
          </label>
        </div>
        <div className="inline-action">
          <span className={`badge ${enabled ? "badge-active" : ""}`}>
            {enabled ? labels.enabled : labels.disabled}
          </span>
          {disabled ? null : (
            <button className="button button-small button-secondary" type="submit" disabled={!online || pending || blocked}>
              {mutation.label(common, copy.saveZone)}
            </button>
          )}
          {error ? <span className="inline-error"><StateMessage kind="error">{error}</StateMessage></span> : null}
          {status ? <span className="inline-status"><StateMessage kind="success">{status}</StateMessage></span> : null}
        </div>
        <MerchantEditRecovery recovery={mutation.recovery} blocked={blocked} copy={common.editRecovery} />
      </form>
    </li>
  );
}

function AddZoneForm({
  storeId,
  csrf,
  copy,
  common,
  labels,
  errors,
  locale,
}: {
  storeId: string;
  csrf: string;
  copy: CatalogCopy["zones"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  locale: "ar" | "en";
}) {
  const router = useRouter();
  const online = useMerchantOnline();
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [fee, setFee] = useState("");
  const [destinations, setDestinations] = useState<string[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || pending) return;
    const feeMinor = parseMoneyInput(fee);
    if (feeMinor === null) {
      setError(errorMessage(errors, "invalid_input"));
      setFieldError("feeMinor");
      return;
    }
    setPending(true);
    setError(null);
    setFieldError(null);
    try {
      await postJson(
        `/api/stores/${storeId}/zones`,
        {
          nameAr, nameEn, feeMinor, enabled, operationKey,
          destinations,
        },
        { csrf },
      );
      setNameAr("");
      setNameEn("");
      setFee("");
      setDestinations([]);
      setEnabled(true);
      setOperationKey(crypto.randomUUID());
      router.refresh();
    } catch (caught) {
      setError(conflictMessage(copy, locale, caught) ?? errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="subform" onSubmit={submit} noValidate>
      <h3>{copy.addTitle}</h3>
      <div className="field-row">
        <div className="field">
          <label htmlFor="new-zone-ar">{copy.nameAr}</label>
          <input
            id="new-zone-ar"
            lang="ar"
            dir="rtl"
            maxLength={80}
            required
            value={nameAr}
            onChange={(event) => setNameAr(event.target.value)}
            aria-invalid={fieldError === "nameAr" || undefined}
          />
        </div>
        <div className="field">
          <label htmlFor="new-zone-en">{copy.nameEn}</label>
          <input
            id="new-zone-en"
            lang="en"
            dir="ltr"
            maxLength={80}
            required
            value={nameEn}
            onChange={(event) => setNameEn(event.target.value)}
            aria-invalid={fieldError === "nameEn" || undefined}
          />
        </div>
      </div>
      <ZoneDestinationsInput id="new-zone-destinations" copy={copy} value={destinations}
        onChange={setDestinations} disabled={pending} />
      <div className="field-row">
        <div className="field">
          <label htmlFor="new-zone-fee">{copy.fee}</label>
          <input
            id="new-zone-fee"
            inputMode="decimal"
            dir="ltr"
            required
            value={fee}
            onChange={(event) => setFee(event.target.value)}
            aria-invalid={fieldError === "feeMinor" || undefined}
          />
        </div>
        <label className="check-field" htmlFor="new-zone-enabled">
          <input
            id="new-zone-enabled"
            type="checkbox"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          {labels.enabled}
        </label>
      </div>
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      <button className="button button-small" type="submit" disabled={!online || pending}>
        {pending ? common.adding : copy.add}
      </button>
    </form>
  );
}

/**
 * Compact removable-tag destination editor: type a destination and press
 * Enter (or a comma) to add it as a tag; remove with the × button on each
 * tag. Replaces a forced comma-separated textarea with an accessible,
 * mobile-friendly input.
 */
function ZoneDestinationsInput({ id, copy, value, onChange, disabled }: {
  id: string;
  copy: CatalogCopy["zones"];
  value: string[];
  onChange: (value: string[]) => void;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState("");

  function commit() {
    const parts = draft.split(/[,،]/).map((part) => part.trim()).filter(Boolean);
    setDraft("");
    if (parts.length === 0) return;
    const seen = new Set(value.map((item) => item.toLocaleLowerCase()));
    const additions = parts.filter((part) => !seen.has(part.toLocaleLowerCase()));
    if (additions.length > 0) onChange([...value, ...additions]);
  }

  function remove(index: number) {
    onChange(value.filter((_, candidate) => candidate !== index));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && draft === "" && value.length > 0) {
      remove(value.length - 1);
    }
  }

  return (
    <div className="field">
      <label htmlFor={id}>{copy.destinations}</label>
      <div className={`destination-tags${value.length > 0 ? " has-tags" : ""}`}>
        {value.map((destination, index) => (
          <span key={`${id}-tag-${index}`} className="destination-tag">
            <span dir="auto">{destination}</span>
            <button
              type="button"
              className="destination-tag-remove"
              aria-label={`${copy.removeDestination} ${destination}`}
              disabled={disabled}
              onClick={() => remove(index)}
            >
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          type="text"
          dir="auto"
          maxLength={80}
          value={draft}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={commit}
          aria-describedby={`${id}-hint`}
        />
      </div>
      <p id={`${id}-hint`} className="form-note">{copy.destinationsHint}</p>
    </div>
  );
}
