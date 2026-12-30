"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import type { MerchantV2PaymentsShippingCopy } from "@/i18n/merchant-v2-payments-shipping";
import {
  canonicalShippingZoneCreateValues,
  SHIPPING_ZONE_CREATE_DIGEST_HEADER,
  SHIPPING_ZONE_CREATE_KEY_HEADER,
  type ShippingZoneCreateReceipt,
  type ShippingZoneCreateValues,
} from "@/shared/shipping-zone-create";
import { ApiClientError, clearUncertainOperation, getJson, postJson } from "@/ui/api";
import { canonicalDigest } from "@/ui/create-recovery-proof";
import { errorMessage } from "@/ui/error-message";
import { MerchantEditRecovery, useMerchantEditSave } from "@/ui/merchant-edit-save";
import { useMerchantOnline } from "@/ui/merchant-online";
import { formatMoneyMinor, moneyInputValue, parseMoneyInput } from "@/ui/money";
import {
  clearShippingZoneCreateMarker,
  matchesShippingZoneMarker,
  readShippingZoneCreateMarker,
  setShippingZoneCreateMarker,
  shippingZoneCreateCommitment,
  shippingZoneCreateScope,
  type ShippingZoneCreateMarker,
} from "@/ui/shipping-zone-create-tab";
import { useWorkspaceSlot } from "@/ui/workspace-drafts";
import { MerchantButton, MerchantNotice, MerchantStatusBadge } from "../index";
import styles from "./shipping.module.css";

export type ShippingZoneItem = {
  id: string;
  nameAr: string;
  nameEn: string;
  feeMinor: number;
  destinations: string[];
  enabled: boolean;
  revision: number;
};

/**
 * M59 & M60 — Shipping Groups list & create/edit (Stitch m68 + m69).
 * Reuses all proof-only create recovery (shipping-zone-create-tab.ts),
 * edit recovery (useMerchantEditSave), and exact legacy selectors/IDs.
 */
export function ShippingZonesV2({
  storeId,
  zones,
  savedDefaultGroupId,
  draftDefaultGroupId,
  optionalDefaultEnabled = false,
  conflictingZoneIds,
  csrf,
  copy,
  common,
  labels,
  v2Copy,
  errors,
  disabled,
  locale,
}: {
  storeId: string;
  zones: ShippingZoneItem[];
  savedDefaultGroupId: string | null;
  draftDefaultGroupId: string | null;
  optionalDefaultEnabled?: boolean;
  conflictingZoneIds: ReadonlySet<string>;
  csrf: string;
  copy: CatalogCopy["zones"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  v2Copy: MerchantV2PaymentsShippingCopy;
  errors: Record<string, string>;
  disabled: boolean;
  locale: "ar" | "en";
}) {
  const [addOpen, setAddOpen] = useState(false);
  const [recoveryDetected, setRecoveryDetected] = useState<"marker" | "storage" | null>(null);

  // Read-only probe for an existing store+session-scoped proof-only marker.
  // Never reads markers from other stores and never dispatches a POST.
  useEffect(() => {
    if (disabled) return;
    let active = true;
    shippingZoneCreateScope(storeId, csrf)
      .then((scope) => {
        if (!active) return;
        const marker = readShippingZoneCreateMarker(scope);
        setRecoveryDetected(marker ? "marker" : null);
      })
      .catch(() => {
        if (active) setRecoveryDetected("storage");
      });
    return () => {
      active = false;
    };
  }, [storeId, csrf, disabled]);

  return (
    <div className="shipping-zones-embedded" data-merchant-v2="m59-zones-panel">
      {zones.length === 0 ? (
        <MerchantNotice className={styles.noticeIsolate} tone="info" icon="info">
          {copy.noZones}
        </MerchantNotice>
      ) : (
        <ul className={`entity-list ${styles.zoneList}`}>
          {zones.map((zone) => {
            const isSavedDefault = savedDefaultGroupId === zone.id;
            const isDraftSelected = draftDefaultGroupId === zone.id && !isSavedDefault;
            const isDraftRemoval = isSavedDefault && draftDefaultGroupId !== zone.id;
            return (
              <ZoneRowV2
                key={zone.id}
                zone={zone}
                isSavedDefault={isSavedDefault}
                isDraftSelected={isDraftSelected}
                isDraftRemoval={isDraftRemoval}
                optionalDefaultEnabled={optionalDefaultEnabled}
                hasConflict={conflictingZoneIds.has(zone.id)}
                storeId={storeId}
                csrf={csrf}
                copy={copy}
                common={common}
                labels={labels}
                v2Copy={v2Copy}
                errors={errors}
                disabled={disabled}
                locale={locale}
              />
            );
          })}
        </ul>
      )}

      {!disabled && !addOpen && recoveryDetected === "marker" ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="warning"
          icon="warning"
          role="status"
          data-merchant-v2="m60-recovery-detected"
          style={{ marginTop: "0.75rem" }}
        >
          {v2Copy.zoneRecoveryDetectedNotice}
        </MerchantNotice>
      ) : !disabled && !addOpen && recoveryDetected === "storage" ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="warning"
          icon="warning"
          role="status"
          data-merchant-v2="m60-recovery-storage"
          style={{ marginTop: "0.75rem" }}
        >
          {v2Copy.zoneRecoveryStorageNotice}
        </MerchantNotice>
      ) : null}

      {disabled ? null : addOpen ? (
        <AddZoneFormV2
          storeId={storeId}
          csrf={csrf}
          copy={copy}
          common={common}
          labels={labels}
          v2Copy={v2Copy}
          errors={errors}
          locale={locale}
          onRecoveryResolved={() => setRecoveryDetected(null)}
        />
      ) : (
        <div className={styles.inlineStatusRow} style={{ marginTop: "0.75rem" }}>
          <MerchantButton
            type="button"
            variant="secondary"
            onClick={() => setAddOpen(true)}
            data-merchant-v2="m59-add-zone-trigger"
          >
            {copy.addZoneAction}
          </MerchantButton>
        </div>
      )}

      <div className={styles.dividerRow} style={{ marginTop: "0.75rem" }}>
        <p className={styles.noteText}>{copy.disabledNote}</p>
        <p className={styles.noteText}>
          {v2Copy.zoneIndependenceNote} {v2Copy.zoneNoDeleteNote}
        </p>
        <p className={styles.metaFooter}>{v2Copy.zoneDraftSafeNote}</p>
      </div>
    </div>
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
      ? typeof details?.zoneNameAr === "string"
        ? details.zoneNameAr
        : ""
      : typeof details?.zoneNameEn === "string"
        ? details.zoneNameEn
        : "";
  return copy.destinationConflict
    .replace("{destination}", destination)
    .replace("{zoneName}", zoneName);
}

function ZoneRowV2({
  zone,
  isSavedDefault,
  isDraftSelected,
  isDraftRemoval,
  optionalDefaultEnabled,
  hasConflict,
  storeId,
  csrf,
  copy,
  common,
  labels,
  v2Copy,
  errors,
  disabled,
  locale,
}: {
  zone: ShippingZoneItem;
  isSavedDefault: boolean;
  isDraftSelected: boolean;
  isDraftRemoval: boolean;
  optionalDefaultEnabled: boolean;
  hasConflict: boolean;
  storeId: string;
  csrf: string;
  copy: CatalogCopy["zones"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  v2Copy: MerchantV2PaymentsShippingCopy;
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
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const mutation = useMerchantEditSave<ShippingZoneItem & { storeId: string }>({
    endpoint: `/api/stores/${storeId}/zones/${zone.id}`,
    id: zone.id,
    storeId,
    csrf,
    resultKey: "zone",
  });
  const pending = mutation.pending;
  const feeMinor = parseMoneyInput(fee);
  const body = { nameAr, nameEn, feeMinor, destinations, enabled, expectedRevision: revision };
  const blocked = mutation.blocked(body);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const dirty =
    nameAr !== zone.nameAr ||
    nameEn !== zone.nameEn ||
    feeMinor !== zone.feeMinor ||
    enabled !== zone.enabled ||
    JSON.stringify(destinations) !== JSON.stringify(zone.destinations);

  // Recovery must remain discoverable even if a reload restores an ambiguous save.
  useEffect(() => {
    if (mutation.recovery && disclosure.current) disclosure.current.open = true;
  }, [mutation.recovery]);

  // API errors arrive while fields are disabled during submit; focus after re-enabling.
  useEffect(() => {
    if (!pending && fieldError) {
      if (disclosure.current) disclosure.current.open = true;
      const id =
        fieldError === "destinations"
          ? `zone-destinations-${zone.id}`
          : fieldError === "feeMinor"
            ? `zone-fee-${zone.id}`
            : fieldError === "nameAr"
              ? `zone-ar-${zone.id}`
              : fieldError === "nameEn"
                ? `zone-en-${zone.id}`
                : null;
      if (id) document.getElementById(id)?.focus();
    }
  }, [pending, fieldError, zone.id]);

  function focusErrorField(field: string | null) {
    if (!field) return;
    if (disclosure.current) disclosure.current.open = true;
    const id =
      field === "destinations"
        ? `zone-destinations-${zone.id}`
        : field === "feeMinor"
          ? `zone-fee-${zone.id}`
          : field === "nameAr"
            ? `zone-ar-${zone.id}`
            : field === "nameEn"
              ? `zone-en-${zone.id}`
              : null;
    if (id) document.getElementById(id)?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || pending || blocked) return;
    if (feeMinor === null) {
      setError(errorMessage(errors, "invalid_input"));
      setFieldError("feeMinor");
      focusErrorField("feeMinor");
      return;
    }
    setError(null);
    setFieldError(null);
    setStatus(null);
    const result = await mutation.save(body);
    if (result.kind === "saved") {
      setRevision(result.row.revision);
      setStatus(copy.saved);
      router.refresh();
    } else if (result.kind === "error") {
      const caught = result.error;
      const errField = caught instanceof ApiClientError ? caught.field ?? null : null;
      setFieldError(errField);
      setError(
        conflictMessage(copy, locale, caught) ??
          errorMessage(errors, caught instanceof Error ? caught.message : "internal"),
      );
      if (errField) focusErrorField(errField);
    }
  }

  const displayName = (locale === "ar" ? zone.nameAr : zone.nameEn) || zone.nameAr || zone.nameEn;

  return (
    <li className={styles.zoneItem} data-merchant-v2="m59-zone-row" data-zone-id={zone.id}>
      <details
        className={`advanced-options shipping-zone-disclosure ${styles.disclosure}`}
        ref={disclosure}
      >
        <summary className={styles.disclosureSummary}>
          <span className={`shipping-zone-summary ${styles.summaryMeta}`}>
            <span className={styles.summaryTop}>
              <strong className={styles.zoneName} dir="auto">
                {displayName}
              </strong>
              <MerchantStatusBadge
                tone={zone.enabled ? "success" : "neutral"}
                className={styles.badgeIsolate}
              >
                {zone.enabled ? labels.enabled : labels.disabled}
              </MerchantStatusBadge>
              {isSavedDefault ? (
                <span data-merchant-v2="m59-zone-saved-default">
                  <MerchantStatusBadge
                    tone={zone.enabled ? "info" : "warning"}
                    className={styles.badgeIsolate}
                  >
                    {zone.enabled
                      ? optionalDefaultEnabled
                        ? v2Copy.zoneSuggestedBadge
                        : v2Copy.zoneDefaultBadge
                      : v2Copy.zoneDefaultDisabledBadge}
                  </MerchantStatusBadge>
                </span>
              ) : null}
              {isDraftSelected ? (
                <span data-merchant-v2="m59-zone-draft-selected">
                  <MerchantStatusBadge
                    tone="warning"
                    className={styles.badgeIsolate}
                  >
                    {v2Copy.zoneDraftSelectedBadge}
                  </MerchantStatusBadge>
                </span>
              ) : null}
              {isDraftRemoval ? (
                <span data-merchant-v2="m59-zone-draft-removal">
                  <MerchantStatusBadge
                    tone="warning"
                    className={styles.badgeIsolate}
                  >
                    {v2Copy.zoneDraftChangeBadge}
                  </MerchantStatusBadge>
                </span>
              ) : null}
              {hasConflict ? (
                <MerchantStatusBadge tone="warning" className={styles.badgeIsolate}>
                  {v2Copy.zoneConflictBadge}
                </MerchantStatusBadge>
              ) : null}
            </span>
            <span className={styles.zoneSub}>
              <bdi>{formatMoneyMinor(zone.feeMinor, locale, "EGP")}</bdi>
              {zone.destinations.length > 0 ? (
                <>
                  {" · "}
                  <bdi>{zone.destinations.join(locale === "ar" ? "، " : ", ")}</bdi>
                </>
              ) : null}
            </span>
            {mutation.recovery || error ? (
              <span className="form-error" style={{ fontSize: "var(--mv2-text-micro)" }}>
                {locale === "ar" ? "تحتاج مراجعة" : "Needs review"}
              </span>
            ) : dirty ? (
              <span className={styles.noteText} style={{ color: "var(--mv2-warning-text)" }}>
                {locale === "ar" ? "تعديلات غير محفوظة" : "Unsaved changes"}
              </span>
            ) : null}
          </span>
        </summary>

        <div className={styles.disclosureBody}>
          <form className={`zone-row ${styles.zoneForm}`} onSubmit={save} noValidate>
            <div className={styles.fieldGrid}>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={`zone-ar-${zone.id}`}>
                  {copy.nameAr}
                </label>
                <input
                  id={`zone-ar-${zone.id}`}
                  className={styles.input}
                  lang="ar"
                  dir="rtl"
                  maxLength={80}
                  required
                  value={nameAr}
                  onChange={(event) => setNameAr(event.target.value)}
                  disabled={disabled || pending}
                  aria-invalid={fieldError === "nameAr" || undefined}
                />
              </div>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={`zone-en-${zone.id}`}>
                  {copy.nameEn}
                </label>
                <input
                  id={`zone-en-${zone.id}`}
                  className={styles.input}
                  lang="en"
                  dir="ltr"
                  maxLength={80}
                  required
                  value={nameEn}
                  onChange={(event) => setNameEn(event.target.value)}
                  disabled={disabled || pending}
                  aria-invalid={fieldError === "nameEn" || undefined}
                />
              </div>
            </div>

            <ZoneDestinationsInputV2
              id={`zone-destinations-${zone.id}`}
              copy={copy}
              value={destinations}
              onChange={setDestinations}
              disabled={disabled || pending}
              invalid={fieldError === "destinations"}
            />

            <div className={styles.fieldGrid}>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={`zone-fee-${zone.id}`}>
                  {copy.fee}
                </label>
                <input
                  id={`zone-fee-${zone.id}`}
                  className={styles.input}
                  inputMode="decimal"
                  dir="ltr"
                  required
                  value={fee}
                  onChange={(event) => setFee(event.target.value)}
                  disabled={disabled || pending}
                  aria-invalid={fieldError === "feeMinor" || undefined}
                />
                <p className={styles.noteText}>{v2Copy.zoneFeeZeroAllowed}</p>
              </div>
              <label
                className={`check-field ${styles.checkRow}`}
                htmlFor={`zone-enabled-${zone.id}`}
                style={{ alignSelf: "end" }}
              >
                <input
                  id={`zone-enabled-${zone.id}`}
                  className={styles.checkInput}
                  type="checkbox"
                  checked={enabled}
                  onChange={(event) => setEnabled(event.target.checked)}
                  disabled={disabled || pending}
                />
                <span>{copy.enabled}</span>
              </label>
            </div>

            <div className={styles.inlineStatusRow}>
              <MerchantStatusBadge tone={enabled ? "success" : "neutral"} className={styles.badgeIsolate}>
                {enabled ? labels.enabled : labels.disabled}
              </MerchantStatusBadge>
              {disabled ? null : (
                <MerchantButton
                  type="submit"
                  variant="secondary"
                  compact
                  disabled={!online || pending || blocked}
                >
                  {mutation.label(common, copy.saveZone)}
                </MerchantButton>
              )}
            </div>

            {error ? (
              <MerchantNotice
                className={`form-error ${styles.noticeIsolate}`}
                tone="error"
                icon="error"
                role="alert"
              >
                {error}
              </MerchantNotice>
            ) : null}
            {status ? (
              <MerchantNotice className={styles.noticeIsolate} tone="success" role="status">
                {status}
              </MerchantNotice>
            ) : null}

            <div className={styles.recoveryWrap}>
              <MerchantEditRecovery
                recovery={mutation.recovery}
                blocked={blocked}
                copy={common.editRecovery}
                onDismiss={mutation.abandon}
              />
            </div>
          </form>
        </div>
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
  "offline_before_send",
  "invalid_input",
  "shipping_destination_conflict",
  "origin_rejected",
  "csrf_rejected",
  "forbidden",
  "store_suspended",
];

function AddZoneFormV2({
  storeId,
  csrf,
  copy,
  common,
  labels,
  v2Copy,
  errors,
  locale,
  onRecoveryResolved,
}: {
  storeId: string;
  csrf: string;
  copy: CatalogCopy["zones"];
  common: CatalogCopy["common"];
  labels: CatalogCopy["labels"];
  v2Copy: MerchantV2PaymentsShippingCopy;
  errors: Record<string, string>;
  locale: "ar" | "en";
  onRecoveryResolved?: () => void;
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

  // API errors arrive while fields are disabled during submit; focus after re-enabling.
  useEffect(() => {
    if (!frozen && fieldError) {
      const id =
        fieldError === "destinations"
          ? "new-zone-destinations"
          : fieldError === "feeMinor"
            ? "new-zone-fee"
            : fieldError === "nameAr"
              ? "new-zone-ar"
              : fieldError === "nameEn"
                ? "new-zone-en"
                : null;
      if (id) document.getElementById(id)?.focus();
    }
  }, [frozen, fieldError]);

  useEffect(() => {
    let mounted = true;
    shippingZoneCreateScope(storeId, csrf)
      .then((scope) => {
        if (!mounted) return;
        const marker = readShippingZoneCreateMarker(scope);
        const body =
          retained?.scope === scope && matchesShippingZoneMarker(marker, retained)
            ? retained.body
            : null;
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
      })
      .catch(() => {
        if (mounted) setRecovery("storage");
      });
    return () => {
      mounted = false;
      activeScope.current = null;
    };
  }, [storeId, csrf, retained]);

  function setPhase(current: ZoneCreateAttempt, phase: ZoneCreatePhase) {
    const next = { ...current, phase };
    attempt.current = next;
    slot.write(next);
    setRecovery(phase);
  }

  function finishCreate(
    current: ZoneCreateAttempt,
    confirmed: { fee: number; previous: boolean } | null,
  ) {
    clearShippingZoneCreateMarker(current.scope, current);
    clearUncertainOperation(`zone-create:${storeId}`);
    if (slot.read()?.key === current.key && slot.read()?.scope === current.scope) slot.clear();
    attempt.current = null;
    setRecovery(null);
    setNameAr("");
    setNameEn("");
    setFee("");
    setDestinations([]);
    setEnabled(true);
    setVerified(confirmed);
    onRecoveryResolved?.();
    router.refresh();
  }

  function currentValues(): ShippingZoneCreateValues | null {
    const feeMinor = parseMoneyInput(fee);
    if (feeMinor === null) {
      setError(errorMessage(errors, "invalid_input"));
      setFieldError("feeMinor");
      document.getElementById("new-zone-fee")?.focus();
      return null;
    }
    return { nameAr, nameEn, feeMinor, enabled, destinations: [...destinations] };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const scope = activeScope.current;
    if (!scope || !ready || !online || inFlight.current || recovery === "review" || recovery === "storage") {
      return;
    }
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
          const body =
            memory?.scope === scope && matchesShippingZoneMarker(prior, memory)
              ? memory.body
              : null;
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
        phase = "check";
        setPhase(current, "check");
      }

      if (phase === "check") {
        const headers: Record<string, string> = { [SHIPPING_ZONE_CREATE_KEY_HEADER]: current.key };
        if (current.body) {
          headers[SHIPPING_ZONE_CREATE_DIGEST_HEADER] = await canonicalDigest(
            canonicalShippingZoneCreateValues(current.body),
          );
        }
        if (!sameScope()) return;
        const result = await getJson<{ receipt: ShippingZoneCreateReceipt }>(endpoint, {
          timeoutMs: 10_000,
          headers,
        });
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

      if (!current.body) {
        setPhase(current, "reenter");
        return;
      }
      const result = await postJson<{ zone: ShippingZoneItem & { storeId: string } }>(
        endpoint,
        { ...current.body, operationKey: current.key },
        {
          csrf,
          timeoutMs: 15_000,
          uncertainHold: { id: `zone-create:${storeId}`, scope: storeId, domain: "shipping" },
        },
      );
      if (!sameScope()) return;
      const zone = result?.zone;
      if (
        !zone?.id ||
        zone.storeId !== storeId ||
        zone.revision !== 0 ||
        zone.feeMinor !== current.body.feeMinor
      ) {
        setPhase(current, "check");
        return;
      }
      finishCreate(current, phase === "retry" ? { fee: zone.feeMinor, previous: false } : null);
    } catch (caught) {
      if (!sameScope()) return;
      if (!current) {
        setRecovery("storage");
        return;
      }
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      if (code === "conflict" || code === "stale_revision") {
        setPhase(current, "review");
      } else if (phase === "original" && DEFINITE_ZONE_CREATE_DENIALS.includes(code)) {
        try {
          clearShippingZoneCreateMarker(current.scope, current);
        } catch {
          setPhase(current, "storage");
          return;
        }
        if (slot.read()?.key === current.key && slot.read()?.scope === scope) slot.clear();
        attempt.current = null;
        setError(conflictMessage(copy, locale, caught) ?? errorMessage(errors, code));
        const errField = caught instanceof ApiClientError ? caught.field ?? null : null;
        setFieldError(errField);
        if (errField === "destinations") document.getElementById("new-zone-destinations")?.focus();
        else if (errField === "feeMinor") document.getElementById("new-zone-fee")?.focus();
        else if (errField === "nameAr") document.getElementById("new-zone-ar")?.focus();
        else if (errField === "nameEn") document.getElementById("new-zone-en")?.focus();
      } else if (
        phase === "original" ||
        code === "network" ||
        code === "internal" ||
        code === "offline_before_send"
      ) {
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
    <form
      className={`subform ${styles.addZoneForm}`}
      onSubmit={submit}
      noValidate
      aria-busy={pending}
      data-merchant-v2="m60-add-zone-form"
      style={{ marginTop: "0.75rem" }}
    >
      <h3 className={styles.subTitle}>{copy.addTitle}</h3>

      <div className={styles.fieldGrid}>
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="new-zone-ar">
            {copy.nameAr}
          </label>
          <input
            id="new-zone-ar"
            className={styles.input}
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
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="new-zone-en">
            {copy.nameEn}
          </label>
          <input
            id="new-zone-en"
            className={styles.input}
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

      <ZoneDestinationsInputV2
        id="new-zone-destinations"
        copy={copy}
        value={destinations}
        onChange={setDestinations}
        disabled={frozen}
        invalid={fieldError === "destinations"}
      />

      <div className={styles.fieldGrid}>
        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="new-zone-fee">
            {copy.fee}
          </label>
          <input
            id="new-zone-fee"
            className={styles.input}
            inputMode="decimal"
            dir="ltr"
            required
            value={fee}
            onChange={(event) => setFee(event.target.value)}
            disabled={frozen}
            aria-invalid={fieldError === "feeMinor" || undefined}
          />
          <p className={styles.noteText}>{v2Copy.zoneFeeZeroAllowed}</p>
        </div>
        <label className={`check-field ${styles.checkRow}`} htmlFor="new-zone-enabled" style={{ alignSelf: "end" }}>
          <input
            id="new-zone-enabled"
            className={styles.checkInput}
            type="checkbox"
            checked={enabled}
            disabled={frozen}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <span>{labels.enabled}</span>
        </label>
      </div>

      {error ? (
        <MerchantNotice
          className={`form-error ${styles.noticeIsolate}`}
          tone="error"
          icon="error"
          role="alert"
        >
          {error}
        </MerchantNotice>
      ) : null}

      {recovery ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="warning"
          icon="warning"
          role="status"
          data-merchant-v2="m60-create-recovery"
        >
          {copy.createRecovery[recovery === "reenter" ? "missing" : recovery]}
        </MerchantNotice>
      ) : null}

      {recovery === "review" ? (
        <a
          className={styles.actionLink}
          href={pathname}
          target="_blank"
          rel="noopener noreferrer"
        >
          {common.editRecovery.openLatest}
        </a>
      ) : recovery !== "storage" ? (
        <MerchantButton
          type="submit"
          variant="primary"
          compact
          disabled={!ready || !online || pending}
          data-merchant-v2="m60-submit-zone"
        >
          {recovery === "check"
            ? common.editRecovery[pending ? "checking" : "check"]
            : recovery === "reenter"
              ? pending
                ? common.editRecovery.checking
                : copy.createRecovery.verifyEntry
              : pending
                ? common.adding
                : recovery === "retry"
                  ? copy.createRecovery.retryAction
                  : copy.add}
        </MerchantButton>
      ) : null}

      {verified ? (
        <MerchantNotice className={styles.noticeIsolate} tone="success" role="status">
          {copy.createRecovery[verified.previous ? "previousVerified" : "verified"].replace(
            "{fee}",
            formatMoneyMinor(verified.fee, locale, "EGP"),
          )}
        </MerchantNotice>
      ) : null}
    </form>
  );
}

function ZoneDestinationsInputV2({
  id,
  copy,
  value,
  onChange,
  disabled,
  invalid,
}: {
  id: string;
  copy: CatalogCopy["zones"];
  value: string[];
  onChange: (value: string[]) => void;
  disabled: boolean;
  invalid?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  function commit() {
    const parts = draft
      .split(/[,،]/)
      .map((part) => part.trim())
      .filter(Boolean);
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
    <div className={styles.field}>
      <label className={styles.fieldLabel} htmlFor={id}>
        {copy.destinations}
      </label>
      <div className={`destination-tags ${styles.tagBox}`}>
        {value.map((destination, index) => (
          <span key={`${id}-tag-${index}`} className={`destination-tag ${styles.tagChip}`}>
            <span dir="auto">{destination}</span>
            <button
              type="button"
              className={`destination-tag-remove ${styles.tagRemoveBtn}`}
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
          className={styles.tagInput}
          type="text"
          dir="auto"
          maxLength={80}
          value={draft}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          onBlur={commit}
          aria-invalid={invalid || undefined}
          aria-describedby={`${id}-hint`}
        />
      </div>
      <p id={`${id}-hint`} className={styles.noteText}>
        {copy.destinationsHint}
      </p>
    </div>
  );
}
