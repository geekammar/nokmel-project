"use client";

import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import type { CatalogCopy } from "@/i18n/catalog";
import {
  ApiClientError,
  clearUncertainOperation,
  getJson,
  getUncertainEpoch,
  postJson,
  type UncertainOperationDomain,
} from "./api";

const EDIT_WRITE_TIMEOUT_MS = 15_000;
const EDIT_READ_TIMEOUT_MS = 10_000;

type EditResultKey = "category" | "zone" | "settings";
type EditPayload = { expectedRevision: number };
type EditRow = { id: string; storeId: string; revision: number };
type EditRecovery = { kind: "uncertain"; intent: string; checked: boolean } | { kind: "review" };
type EditNotice = EditRecovery | { kind: "abandoned" };
type EditReply<T> = { kind: "saved"; row: T } | { kind: "error"; error: unknown } | { kind: "ignored" };

function editHoldDomain(endpoint: string, resultKey: EditResultKey): UncertainOperationDomain {
  if (resultKey === "category") return "catalog";
  if (resultKey === "zone" || endpoint.includes("/shipping-fulfillment")) return "shipping";
  if (endpoint.includes("/cash-on-delivery") || endpoint.includes("/wallet")) return "payments";
  return "settings";
}

export function editHoldId(endpoint: string): string {
  return `edit:${endpoint}`;
}

export function editIntent<T extends EditPayload>(endpoint: string, body: T): string {
  return JSON.stringify([endpoint, body]);
}

export function needsEditReview(recovery: EditRecovery | null, intent: string): boolean {
  return recovery?.kind === "review" ||
    (recovery?.kind === "uncertain" && recovery.intent !== intent);
}

export function isExactEditResult(
  row: EditRow | undefined,
  id: string,
  storeId: string,
  expectedRevision: number,
): row is EditRow {
  return row?.id === id && row.storeId === storeId && row.revision === expectedRevision + 1;
}

export function isEligibleEditRead(row: EditRow | undefined, id: string, storeId: string, revision: number): boolean {
  return (row?.id === id && row.storeId === storeId && row.revision === revision) ||
    isExactEditResult(row, id, storeId, revision);
}

export function editSaveFailure(error: unknown, previouslyUncertain: boolean): "uncertain" | "review" | "error" {
  const code = error instanceof ApiClientError ? error.code : "internal";
  if (code === "network" || code === "internal" || (code === "offline_before_send" && previouslyUncertain)) {
    return "uncertain";
  }
  return previouslyUncertain || code === "stale_revision" || code === "conflict" ? "review" : "error";
}

export function useMerchantEditSave<T extends EditRow>({
  endpoint, id, storeId, csrf, resultKey,
}: {
  endpoint: string;
  id: string;
  storeId: string;
  csrf: string;
  resultKey: EditResultKey;
}) {
  const inFlight = useRef(false);
  const mustReview = useRef(false);
  const command = useRef<{ intent: string; operationKey: string; csrf: string; checked: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const [recovery, setRecovery] = useState<EditRecovery | null>(null);
  const holdId = editHoldId(endpoint);
  const holdDomain = editHoldDomain(endpoint, resultKey);

  function abandon() {
    command.current = null;
    mustReview.current = false;
    clearUncertainOperation(holdId);
    setRecovery(null);
  }

  async function save(body: EditPayload): Promise<EditReply<T>> {
    const intent = editIntent(endpoint, body);
    if (inFlight.current || mustReview.current || needsEditReview(recovery, intent) ||
        (command.current && command.current.intent !== intent)) return { kind: "ignored" };
    if (command.current && command.current.csrf !== csrf) {
      command.current = null;
      mustReview.current = true;
      setRecovery({ kind: "review" });
      return { kind: "ignored" };
    }
    const previouslyUncertain = command.current !== null;
    command.current ??= { intent, operationKey: crypto.randomUUID(), csrf, checked: false };
    const current = command.current;
    const startEpoch = getUncertainEpoch();
    inFlight.current = true;
    setPending(true);

    try {
      // An uncertain outcome must first be checked with a fresh read. A
      // separate click can then submit the original command, never a rebase.
      if (previouslyUncertain && !current.checked) {
        const latest = await getJson<Partial<Record<EditResultKey, EditRow>>>(endpoint, {
          timeoutMs: EDIT_READ_TIMEOUT_MS,
        });
        if (startEpoch !== getUncertainEpoch()) return { kind: "ignored" };
        if (!isEligibleEditRead(latest?.[resultKey], id, storeId, body.expectedRevision)) {
          command.current = null;
          mustReview.current = true;
          clearUncertainOperation(holdId, startEpoch);
          setRecovery({ kind: "review" });
        } else {
          current.checked = true;
          setRecovery({ kind: "uncertain", intent, checked: true });
        }
        return { kind: "ignored" };
      }

      const result = await postJson<Partial<Record<EditResultKey, T>>>(
        endpoint,
        { ...body, operationKey: current.operationKey },
        {
          csrf,
          timeoutMs: EDIT_WRITE_TIMEOUT_MS,
          uncertainHold: { id: holdId, scope: storeId, domain: holdDomain },
        },
      );
      if (startEpoch !== getUncertainEpoch()) return { kind: "ignored" };
      command.current = null;
      const row = result?.[resultKey];
      // These endpoints can replay a receipt while returning a newer live
      // row. Never rebase an old draft or display success against that row.
      if (!isExactEditResult(row, id, storeId, body.expectedRevision)) {
        mustReview.current = true;
        clearUncertainOperation(holdId, startEpoch);
        setRecovery({ kind: "review" });
        return { kind: "ignored" };
      }
      clearUncertainOperation(holdId, startEpoch);
      setRecovery(null);
      return { kind: "saved", row };
    } catch (error) {
      if (startEpoch !== getUncertainEpoch()) return { kind: "ignored" };
      const outcome = editSaveFailure(error, previouslyUncertain);
      if (outcome === "uncertain") {
        current.checked = false;
        setRecovery({ kind: "uncertain", intent, checked: false });
      } else {
        command.current = null;
        mustReview.current = outcome === "review";
        // Clear hold on definite rejection OR confirmed review transition
        // (server returned authoritative response resolving the prior uncertainty).
        clearUncertainOperation(holdId, startEpoch);
        setRecovery(outcome === "review" ? { kind: "review" } : null);
      }
      return outcome === "error" ? { kind: "error", error } : { kind: "ignored" };
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const blocked = (body: EditPayload) => needsEditReview(recovery, editIntent(endpoint, body));
  const label = (common: CatalogCopy["common"], normal: string) => {
    if (recovery?.kind === "uncertain" && !recovery.checked) {
      return common.editRecovery[pending ? "checking" : "check"];
    }
    if (pending) return common.saving;
    return recovery?.kind === "uncertain" ? common.editRecovery.retry : normal;
  };
  return { save, abandon, pending, recovery, blocked, label };
}

export function MerchantEditRecovery({
  recovery, blocked, copy, onDismiss, dismissLabel,
}: {
  recovery: EditNotice | null;
  blocked: boolean;
  copy: CatalogCopy["common"]["editRecovery"];
  onDismiss?: () => void;
  dismissLabel?: string;
}) {
  if (!recovery) return null;
  return (
    <EditRecoveryNotice
      recovery={recovery}
      blocked={blocked}
      copy={copy}
      onDismiss={onDismiss}
      dismissLabel={dismissLabel}
    />
  );
}

function EditRecoveryNotice({
  recovery, blocked, copy, onDismiss, dismissLabel,
}: {
  recovery: EditNotice;
  blocked: boolean;
  copy: CatalogCopy["common"]["editRecovery"];
  onDismiss?: () => void;
  dismissLabel?: string;
}) {
  const pathname = usePathname();
  const isArabic = /[\u0600-\u06FF]/.test(copy.openLatest);
  const resolvedDismissLabel =
    dismissLabel ?? (isArabic ? "راجعت الحالة — تجاهل التنبيه والمتابعة" : "Reviewed — dismiss notice");
  const message = recovery.kind === "abandoned" ? copy.abandoned
    : blocked ? copy.review : recovery.kind === "uncertain" && recovery.checked ? copy.checked : copy.uncertain;
  return (
    <div data-merchant-v2="edit-recovery-notice">
      <p className="form-error" role="alert">{message}</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", alignItems: "center" }}>
        <a href={pathname} target="_blank" rel="noopener noreferrer">{copy.openLatest}</a>
        {onDismiss && recovery.kind !== "abandoned" ? (
          <button
            type="button"
            className="button button-secondary button-small"
            style={{ minBlockSize: "44px" }}
            onClick={onDismiss}
            data-merchant-v2="edit-recovery-dismiss"
          >
            {resolvedDismissLabel}
          </button>
        ) : null}
      </div>
    </div>
  );
}
