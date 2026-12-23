"use client";

import { useMerchantOnline } from "./merchant-online";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { ApiClientError, getJson, postJson } from "./api";
import { errorMessage } from "./error-message";
import { MerchantEditRecovery, useMerchantEditSave } from "./merchant-edit-save";
import { formatMoneyMinor, moneyInputValue, parseMoneyInput } from "./money";
import { StateMessage } from "./state-message";
import { useWorkspaceSlot } from "./workspace-drafts";
import { canonicalDigest } from "./create-recovery-proof";
import {
  clearShippingZoneCreateMarker, matchesShippingZoneMarker, readShippingZoneCreateMarker, setShippingZoneCreateMarker,
  shippingZoneCreateScope, shippingZoneCreateCommitment, type ShippingZoneCreateMarker,
} from "./shipping-zone-create-tab";
import type { CatalogCopy } from "@/i18n/catalog";
import {
  canonicalShippingZoneCreateValues, SHIPPING_ZONE_CREATE_DIGEST_HEADER, SHIPPING_ZONE_CREATE_KEY_HEADER,
  type ShippingZoneCreateReceipt, type ShippingZoneCreateValues,
} from "@/shared/shipping-zone-create";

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
  const disclosure = useRef<HTMLDetailsElement>(null);
  const dirty = nameAr !== zone.nameAr || nameEn !== zone.nameEn || feeMinor !== zone.feeMinor
    || enabled !== zone.enabled || JSON.stringify(destinations) !== JSON.stringify(zone.destinations);
  // Recovery must remain discoverable even if a reload restores an ambiguous save.
  useEffect(() => {
    if (mutation.recovery && disclosure.current) disclosure.current.open = true;
  }, [mutation.recovery]);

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
      <details className="advanced-options shipping-zone-disclosure" ref={disclosure}>
        <summary>
          <span className="shipping-zone-summary">
            <strong dir="auto">{(locale === "ar" ? zone.nameAr : zone.nameEn) || zone.nameAr || zone.nameEn}</strong>
            <span className="muted"><bdi>{formatMoneyMinor(zone.feeMinor, locale, "EGP")}</bdi> · {zone.enabled ? labels.enabled : labels.disabled}</span>
            {mutation.recovery || error ? <span className="form-error">{locale === "ar" ? "تحتاج مراجعة" : "Needs review"}</span>
              : dirty ? <span className="form-note">{locale === "ar" ? "تعديلات غير محفوظة" : "Unsaved changes"}</span> : null}
          </span>
        </summary>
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
      </details>
    </li>
  );
}


type ZoneCreatePhase = "check" | "retry" | "review" | "reenter" | "storage";
type ZoneCreateAttempt = ShippingZoneCreateMarker & {
  scope: string;
  body: ShippingZoneCreateValues | null;
  phase: "original" | ZoneCreatePhase;
};

const DEFINITE_ZONE_CREATE_DENIALS = [
  "offline_before_send", "invalid_input", "shipping_destination_conflict",
  "origin_rejected", "csrf_rejected", "forbidden", "store_suspended",
];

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
  const pathname = usePathname();
  const online = useMerchantOnline();
  const [nameAr, setNameAr] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [fee, setFee] = useState("");
  const [destinations, setDestinations] = useState<string[]>([]);
  const [enabled, setEnabled] = useState(true);
  const slot = useWorkspaceSlot<ZoneCreateAttempt>("shipping-zone-creation");
  const [retained] = useState(() => slot.read());
  const activeScope = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const attempt = useRef<ZoneCreateAttempt | null>(null);
  const inFlight = useRef(false);
  const [recovery, setRecovery] = useState<ZoneCreatePhase | null>(null);
  const [verified, setVerified] = useState<{ fee: number; previous: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const endpoint = `/api/stores/${storeId}/zones`;
  const frozen = !ready || pending || (recovery !== null && recovery !== "reenter");

  useEffect(() => {
    let mounted = true;
    shippingZoneCreateScope(storeId, csrf).then(scope => {
      if (!mounted) return;
      const marker = readShippingZoneCreateMarker(scope);
      const body = retained?.scope === scope && matchesShippingZoneMarker(marker, retained) ? retained.body : null;
      activeScope.current = scope;
      attempt.current = marker ? { scope, ...marker, body, phase: "check" } : null;
      setNameAr(body?.nameAr ?? "");
      setNameEn(body?.nameEn ?? "");
      setFee(body ? moneyInputValue(body.feeMinor) : "");
      setDestinations(body ? [...body.destinations] : []);
      setEnabled(body?.enabled ?? true);
      setVerified(null);
      setPending(false);
      setRecovery(marker ? "check" : null);
      setReady(true);
    }).catch(() => { if (mounted) setRecovery("storage"); });
    return () => { mounted = false; activeScope.current = null; };
  }, [storeId, csrf, retained]);

  function setPhase(current: ZoneCreateAttempt, phase: ZoneCreatePhase) {
    const next = { ...current, phase };
    attempt.current = next;
    slot.write(next);
    setRecovery(phase);
  }

  function finishCreate(current: ZoneCreateAttempt, confirmed: { fee: number; previous: boolean } | null) {
    clearShippingZoneCreateMarker(current.scope, current);
    if (slot.read()?.key === current.key && slot.read()?.scope === current.scope) slot.clear();
    attempt.current = null;
    setRecovery(null);
    setNameAr("");
    setNameEn("");
    setFee("");
    setDestinations([]);
    setEnabled(true);
    setVerified(confirmed);
    router.refresh();
  }



  function currentValues(): ShippingZoneCreateValues | null {
    const feeMinor = parseMoneyInput(fee);
    if (feeMinor === null) {
      setError(errorMessage(errors, "invalid_input"));
      setFieldError("feeMinor");
      return null;
    }
    return { nameAr, nameEn, feeMinor, enabled, destinations: [...destinations] };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const scope = activeScope.current;
    if (!scope || !ready || !online || inFlight.current || recovery === "review" || recovery === "storage") return;
    const sameScope = () => activeScope.current === scope;
    inFlight.current = true;
    setPending(true);
    setError(null);
    setFieldError(null);
    let current = attempt.current;
    let phase: ZoneCreateAttempt["phase"] = current?.phase ?? "original";
    try {
      if (!current) {
        setVerified(null);
        const prior = readShippingZoneCreateMarker(scope);
        if (prior) {
          const memory = slot.read();
          const body = memory?.scope === scope && matchesShippingZoneMarker(prior, memory) ? memory.body : null;
          attempt.current = { scope, ...prior, body, phase: "check" };
          setRecovery("check");
          return;
        }
        const body = currentValues();
        if (!body) return;
        const key = crypto.randomUUID();
        const digest = await canonicalDigest(canonicalShippingZoneCreateValues(body));
        const commitment = await shippingZoneCreateCommitment(scope, key, digest, csrf);
        if (!sameScope()) return;
        // Tab storage holds an opaque key and a session-keyed commitment.
        // No names, fees, destinations or raw session credentials are stored.
        setShippingZoneCreateMarker(scope, { key, commitment });
        current = { scope, key, commitment, body, phase: "original" };
        attempt.current = current;
        slot.write(current);
      }
      if (current.scope !== scope) return;

      if (phase === "reenter") {
        const values = currentValues();
        if (!values) return;
        const digest = await canonicalDigest(canonicalShippingZoneCreateValues(values));
        const proof = await shippingZoneCreateCommitment(scope, current.key, digest, csrf);
        if (!sameScope()) return;
        if (proof !== current.commitment) {
          setError(copy.createRecovery.mismatch);
          return;
        }
        current = { ...current, body: values };
        // The earlier missing read did not know the re-entered values.
        // Check again with the exact digest; this click can never write.
        phase = "check";
        setPhase(current, "check");
      }

      if (phase === "check") {
        const headers: Record<string, string> = { [SHIPPING_ZONE_CREATE_KEY_HEADER]: current.key };
        if (current.body) headers[SHIPPING_ZONE_CREATE_DIGEST_HEADER] = await canonicalDigest(canonicalShippingZoneCreateValues(current.body));
        if (!sameScope()) return;
        const result = await getJson<{ receipt: ShippingZoneCreateReceipt }>(endpoint, { timeoutMs: 10_000, headers });
        if (!sameScope()) return;
        const receipt = result?.receipt;
        if (receipt?.status === "saved" && current.body && receipt.feeMinor === current.body.feeMinor) {
          finishCreate(current, { fee: receipt.feeMinor, previous: false });
        } else if (receipt?.status === "previously-saved" && !current.body) {
          const proof = await shippingZoneCreateCommitment(scope, current.key, receipt.commandDigest, csrf);
          if (!sameScope()) return;
          if (proof === current.commitment) finishCreate(current, { fee: receipt.feeMinor, previous: true });
          else setPhase(current, "review");
        } else if (receipt?.status === "missing") {
          setPhase(current, current.body ? "retry" : "reenter");
        } else {
          setPhase(current, "review");
        }
        return;
      }

      if (!current.body) { setPhase(current, "reenter"); return; }
      const result = await postJson<{ zone: Zone & { storeId: string } }>(endpoint,
        { ...current.body, operationKey: current.key }, { csrf, timeoutMs: 15_000 });
      if (!sameScope()) return;
      const zone = result?.zone;
      if (!zone?.id || zone.storeId !== storeId || zone.revision !== 0 || zone.feeMinor !== current.body.feeMinor) {
        setPhase(current, "check");
        return;
      }
      finishCreate(current, phase === "retry" ? { fee: zone.feeMinor, previous: false } : null);
    } catch (caught) {
      if (!sameScope()) return;
      if (!current) { setRecovery("storage"); return; }
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      if (code === "conflict" || code === "stale_revision") {
        setPhase(current, "review");
      } else if (phase === "original" && DEFINITE_ZONE_CREATE_DENIALS.includes(code)) {
        try { clearShippingZoneCreateMarker(current.scope, current); }
        catch { setPhase(current, "storage"); return; }
        if (slot.read()?.key === current.key && slot.read()?.scope === scope) slot.clear();
        attempt.current = null;
        setError(conflictMessage(copy, locale, caught) ?? errorMessage(errors, code));
        setFieldError(caught instanceof ApiClientError ? caught.field ?? null : null);
      } else if (phase === "original" || code === "network" || code === "internal" || code === "offline_before_send") {
        setPhase(current, phase === "reenter" ? "reenter" : "check");
      } else {
        setPhase(current, "review");
      }
    } finally {
      inFlight.current = false;
      if (sameScope()) setPending(false);
    }
  }

  return (
    <form className="subform" onSubmit={submit} noValidate aria-busy={pending}>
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
            disabled={frozen}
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
            disabled={frozen}
            aria-invalid={fieldError === "nameEn" || undefined}
          />
        </div>
      </div>
      <ZoneDestinationsInput id="new-zone-destinations" copy={copy} value={destinations}
        onChange={setDestinations} disabled={frozen} />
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
            disabled={frozen}
            aria-invalid={fieldError === "feeMinor" || undefined}
          />
        </div>
        <label className="check-field" htmlFor="new-zone-enabled">
          <input
            id="new-zone-enabled"
            type="checkbox"
            checked={enabled}
            disabled={frozen}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          {labels.enabled}
        </label>
      </div>
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {recovery ? <StateMessage kind="warning">{copy.createRecovery[recovery === "reenter" ? "missing" : recovery]}</StateMessage> : null}
      {recovery === "review" ? (
        <a href={pathname} target="_blank" rel="noopener noreferrer">{common.editRecovery.openLatest}</a>
      ) : recovery !== "storage" ? (
        <button className="button button-small" type="submit" disabled={!ready || !online || pending}>
          {recovery === "check" ? common.editRecovery[pending ? "checking" : "check"]
            : recovery === "reenter" ? pending ? common.editRecovery.checking : copy.createRecovery.verifyEntry
            : pending ? common.adding : recovery === "retry" ? copy.createRecovery.retryAction : copy.add}
        </button>
      ) : null}
      {verified ? (
        <StateMessage kind="success">
          {copy.createRecovery[verified.previous ? "previousVerified" : "verified"]
            .replace("{fee}", formatMoneyMinor(verified.fee, locale, "EGP"))}
        </StateMessage>
      ) : null}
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
  const inputRef = useRef<HTMLInputElement>(null);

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
              onClick={() => {
                remove(index);
                inputRef.current?.focus();
              }}
            >
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          ref={inputRef}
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
