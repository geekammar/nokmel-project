"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ApiClientError, postJson } from "./api";
import { errorMessage } from "./error-message";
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
  otherAreaFeeMinor,
}: {
  storeId: string;
  zones: Zone[];
  csrf: string;
  copy: CatalogCopy["zones"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
  otherAreaFeeMinor: number | null;
}) {
  const [addOpen, setAddOpen] = useState(false);
  return (
    <section className="panel" aria-labelledby="zones-title">
      <h2 id="zones-title">{copy.title}</h2>
      <p className="muted">{copy.description}</p>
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
      {disabled ? null : (
        <OtherAreaForm
          storeId={storeId}
          csrf={csrf}
          copy={copy}
          common={common}
          errors={errors}
          feeMinor={otherAreaFeeMinor}
        />
      )}
      <p className="form-note">{copy.disabledNote}</p>
    </section>
  );
}

function OtherAreaForm({
  storeId,
  csrf,
  copy,
  common,
  errors,
  feeMinor,
}: {
  storeId: string;
  csrf: string;
  copy: CatalogCopy["zones"];
  common: CatalogCopy["common"];
  errors: Record<string, string>;
  feeMinor: number | null;
}) {
  const router = useRouter();
  const [fee, setFee] = useState(feeMinor === null ? "" : moneyInputValue(feeMinor));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = fee.trim();
    const nextFee = trimmed === "" ? null : parseMoneyInput(trimmed);
    if (nextFee === null && trimmed !== "") {
      setError(errorMessage(errors, "invalid_input"));
      return;
    }
    setPending(true);
    setError(null);
    setStatus(null);
    try {
      await postJson(
        `/api/stores/${storeId}/shipping/other-area`,
        { feeMinor: nextFee, operationKey: crypto.randomUUID() },
        { csrf },
      );
      setStatus(nextFee === null ? copy.otherAreaCleared : copy.otherAreaSaved);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="subform" onSubmit={save} noValidate>
      <h3>{copy.otherAreaTitle}</h3>
      <p className="muted">{copy.otherAreaDescription}</p>
      <div className="field-row">
        <div className="field">
          <label htmlFor="other-area-fee">{copy.otherAreaFee}</label>
          <input
            id="other-area-fee"
            inputMode="decimal"
            dir="ltr"
            value={fee}
            onChange={(event) => setFee(event.target.value)}
            disabled={pending}
          />
          <p className="form-note">{copy.otherAreaFeeHint}</p>
        </div>
      </div>
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {status ? <StateMessage kind="success">{status}</StateMessage> : null}
      <button className="button button-small" type="submit" disabled={pending}>
        {pending ? common.saving : copy.otherAreaSave}
      </button>
    </form>
  );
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
}: {
  zone: Zone;
  storeId: string;
  csrf: string;
  copy: CatalogCopy["zones"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
  disabled: boolean;
}) {
  const router = useRouter();
  const [nameAr, setNameAr] = useState(zone.nameAr);
  const [nameEn, setNameEn] = useState(zone.nameEn);
  const [fee, setFee] = useState(moneyInputValue(zone.feeMinor));
  const [destinations, setDestinations] = useState(zone.destinations.join(", "));
  const [enabled, setEnabled] = useState(zone.enabled);
  const [revision, setRevision] = useState(zone.revision);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled) return;
    const feeMinor = parseMoneyInput(fee);
    if (feeMinor === null) {
      setError(errorMessage(errors, "invalid_input"));
      return;
    }
    setPending(true);
    setError(null);
    setStatus(null);
    try {
      const result = await postJson<{ zone: { revision: number } }>(
        `/api/stores/${storeId}/zones/${zone.id}`,
        {
          nameAr,
          nameEn,
          feeMinor,
          destinations: destinations.split(/[,،]/).map((name) => name.trim()).filter(Boolean),
          enabled,
          expectedRevision: revision,
          operationKey: crypto.randomUUID(),
        },
        { csrf },
      );
      setRevision(result.zone.revision);
      setStatus(copy.saved);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(false);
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
            <button className="button button-small button-secondary" type="submit" disabled={pending}>
              {pending ? common.saving : copy.saveZone}
            </button>
          )}
          {error ? <span className="inline-error"><StateMessage kind="error">{error}</StateMessage></span> : null}
          {status ? <span className="inline-status"><StateMessage kind="success">{status}</StateMessage></span> : null}
        </div>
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
}: {
  storeId: string;
  csrf: string;
  copy: CatalogCopy["zones"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  errors: Record<string, string>;
}) {
  const router = useRouter();
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [fee, setFee] = useState("");
  const [destinations, setDestinations] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [operationKey, setOperationKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
          destinations: destinations.split(/[,،]/).map((name) => name.trim()).filter(Boolean),
        },
        { csrf },
      );
      setNameAr("");
      setNameEn("");
      setFee("");
      setDestinations("");
      setEnabled(true);
      setOperationKey(crypto.randomUUID());
      router.refresh();
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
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
      <button className="button button-small" type="submit" disabled={pending}>
        {pending ? common.adding : copy.add}
      </button>
    </form>
  );
}


function ZoneDestinationsInput({ id, copy, value, onChange, disabled }: {
  id: string;
  copy: CatalogCopy["zones"];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{copy.destinations}</label>
      <textarea id={id} rows={2} dir="auto" aria-describedby={`${id}-hint`} disabled={disabled}
        value={value} onChange={(event) => onChange(event.target.value)} />
      <p id={`${id}-hint`} className="form-note">{copy.destinationsHint}</p>
    </div>
  );
}
