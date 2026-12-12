"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FounderConsoleCopy } from "@/i18n/founder-console";
import type { IdentityCopy } from "@/i18n/identity";
import { getJson, postJson } from "./api";
import { errorMessage } from "./error-message";
import {
  availableControlAction,
  effectiveAcceptance,
  isReady,
  missingReadiness,
  reconcileControlSnapshot,
  resolveControlIntent,
  type ControlCommand,
  type ControlIntent,
  type ReadinessFacts,
  type ReadinessKey,
  type StoreLifecycle,
} from "./founder-console-view";
import { FounderStepUp, FounderStepUpNotice, useFounderStepUp } from "./founder-step-up";

export type FounderStoreControlValue = {
  storeId: string;
  lifecycleStatus: StoreLifecycle;
  orderIntakeEnabled: boolean;
  orderIntakeRevision: number;
  acceptingNewOrders: boolean;
};

type ControlResponse = {
  store: FounderStoreControlValue;
  changed: boolean;
  replayed: boolean;
};

const commandSuccess = {
  activate: "successActivate",
  pause: "successPause",
  resume: "successResume",
} as const;

const commandTitle = {
  activate: "activateTitle",
  pause: "pauseTitle",
  resume: "resumeTitle",
} as const;

const commandBody = {
  activate: "activateBody",
  pause: "pauseBody",
  resume: "resumeBody",
} as const;

const commandConfirm = {
  activate: "confirmActivate",
  pause: "confirmPause",
  resume: "confirmResume",
} as const;

const commandPending = {
  activate: "activating",
  pause: "pausing",
  resume: "resuming",
} as const;

const commandAction = {
  activate: "activate",
  pause: "pause",
  resume: "resume",
} as const;

const readinessKey = {
  identity: "identity",
  catalog: "catalog",
  buyerLink: "buyerLink",
} as const;

function subscribe() {
  return () => {};
}

function getClientSnapshot() {
  return true;
}

function getServerSnapshot() {
  return false;
}

function lifecycleTone(status: StoreLifecycle): string {
  if (status === "active") return "badge-active";
  if (status === "suspended") return "badge-suspended";
  return "badge-draft";
}

function acceptanceTone(acceptance: ReturnType<typeof effectiveAcceptance>): string {
  if (acceptance === "accepting") return "badge-tone-success";
  if (acceptance === "paused") return "badge-tone-warning";
  if (acceptance === "suspended") return "badge-tone-error";
  return "badge-tone-neutral";
}

function ReadinessList({
  copy,
  readiness,
}: {
  copy: FounderConsoleCopy;
  readiness: ReadinessFacts | null;
}) {
  if (!readiness) {
    return <p className="form-note" role="status">{copy.control.readinessUnavailable}</p>;
  }
  const missing = missingReadiness(readiness);
  const values: Record<ReadinessKey, boolean> = {
    identity: readiness.storefrontIdentityConfigured,
    catalog: readiness.hasPublishedCatalogItem,
    buyerLink: readiness.hasVerifiedBuyerLink,
  };
  return (
    <div className="activation-readiness">
      <h3>{missing?.length === 0 ? copy.control.readyTitle : copy.control.missingTitle}</h3>
      <ul className="readiness-checklist">
        {(Object.keys(values) as ReadinessKey[]).map((key) => (
          <li key={key} className={values[key] ? "is-ready" : "is-missing"}>
            <span aria-hidden="true">{values[key] ? "✓" : "!"}</span>
            <span>{copy.readiness[readinessKey[key]]}</span>
            <span className={`badge ${values[key] ? "badge-tone-success" : "badge-tone-warning"}`}>
              {values[key] ? copy.readiness.ready : copy.readiness.missing}
            </span>
          </li>
        ))}
      </ul>
      {missing?.length === 0 ? (
        <p className="form-success" role="status">{copy.control.readyBody}</p>
      ) : (
        <p className="form-note">{copy.readiness.incomplete}</p>
      )}
    </div>
  );
}

export function FounderStoreControl({
  locale,
  csrf,
  copy,
  errors,
  store: initialStore,
  readiness,
}: {
  locale: "ar" | "en";
  csrf: string;
  copy: FounderConsoleCopy;
  errors: IdentityCopy["errors"];
  store: FounderStoreControlValue;
  readiness: ReadinessFacts | null;
}) {
  const router = useRouter();
  const ready = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
  const [retained, setRetained] = useState(initialStore);
  const [confirmation, setConfirmation] = useState<ControlCommand | null>(null);
  const [intent, setIntent] = useState<ControlIntent | null>(null);
  const [pending, setPending] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionsBlocked, setActionsBlocked] = useState(false);
  const [focusStatusToken, setFocusStatusToken] = useState(0);
  const inFlight = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const stepUp = useFounderStepUp(trigger);

  // Fold newer server props into retained state so subsequent older GET or prop
  // snapshots cannot regress a revision that was already displayed.
  const current = reconcileControlSnapshot(retained, initialStore, "props");
  if (current !== retained) {
    setRetained(current);
    if (current.storeId !== retained.storeId) {
      setConfirmation(null);
      setIntent(null);
      setDialogError(null);
      setPageError(null);
      setNotice(null);
      setActionsBlocked(false);
      stepUp.reset();
    }
  }

  const action = availableControlAction(current.lifecycleStatus, current.orderIntakeEnabled);
  const acceptance = effectiveAcceptance(current.lifecycleStatus, current.orderIntakeEnabled);
  const canActivate = isReady(readiness);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (confirmation) {
      if (!element.open) element.showModal();
    } else if (element.open) {
      element.close();
    }
  }, [confirmation]);

  useEffect(() => {
    if (focusStatusToken > 0) status.current?.focus();
  }, [focusStatusToken]);

  function acceptanceLabel() {
    if (acceptance === "accepting") return copy.control.accepting;
    if (acceptance === "paused") return copy.control.paused;
    if (acceptance === "suspended") return copy.control.suspended;
    return copy.control.notActive;
  }

  function openConfirmation(command: ControlCommand) {
    if (!ready || inFlight.current || actionsBlocked) return;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDialogError(null);
    setPageError(null);
    setNotice(null);
    setIntent(resolveControlIntent(intent, command, current.orderIntakeRevision, crypto.randomUUID()));
    setConfirmation(command);
    stepUp.reset();
  }

  function closeConfirmation(restoreFocus = true) {
    setConfirmation(null);
    setDialogError(null);
    stepUp.reset();
    if (restoreFocus) window.requestAnimationFrame(() => returnFocus.current?.focus());
  }

  async function refreshAuthoritativeState(): Promise<boolean> {
    try {
      const result = await getJson<{ store: FounderStoreControlValue }>(
        `/api/admin/stores/${current.storeId}/control`,
        { timeoutMs: 10_000 },
      );
      setRetained((previous) => reconcileControlSnapshot(previous, result.store, "get"));
      router.refresh();
      return true;
    } catch {
      return false;
    }
  }

  async function reconcileStaleState(message: string) {
    setIntent(null);
    const refreshed = await refreshAuthoritativeState();
    setConfirmation(null);
    setDialogError(null);
    stepUp.reset();
    setNotice(refreshed ? message : null);
    setActionsBlocked(!refreshed);
    setPageError(refreshed ? null : copy.control.refreshFailed);
    setFocusStatusToken((value) => value + 1);
  }

  async function confirm() {
    if (!ready || !confirmation || !intent || inFlight.current || actionsBlocked) return;
    const command = confirmation;
    if (command === "activate" && !canActivate) return;
    // Bind the operation to the revision the founder actually reviewed.
    const nextIntent = intent;
    inFlight.current = true;
    setPending(true);
    setDialogError(null);
    setPageError(null);
    setNotice(null);
    stepUp.reset();
    try {
      if (nextIntent.expectedRevision !== current.orderIntakeRevision || command !== action) {
        await reconcileStaleState(copy.control.staleBody);
        return;
      }
      const result = await postJson<ControlResponse>(
        `/api/admin/stores/${current.storeId}/control`,
        {
          command,
          expectedRevision: nextIntent.expectedRevision,
          operationKey: nextIntent.operationKey,
        },
        { csrf },
      );
      // POST replays contain the historical operation snapshot, not today's state.
      // Refresh even on ordinary success; if that fails, require a reload.
      const refreshed = await refreshAuthoritativeState();
      setActionsBlocked(!refreshed);
      setPageError(refreshed ? null : copy.control.refreshFailedAfterCommand);
      setIntent(null);
      setConfirmation(null);
      const message = result.replayed
        ? copy.control.successReplay
        : result.changed
          ? copy.control[commandSuccess[command]]
          : copy.control.successNoChange;
      setNotice(refreshed ? message : null);
      setFocusStatusToken((value) => value + 1);
    } catch (caught) {
      if (stepUp.handleError(caught)) return;
      const code = caught instanceof Error ? caught.message : "internal";
      if (code === "stale_revision" || code === "conflict" || code === "store_suspended" || code === "store_inactive") {
        await reconcileStaleState(code === "conflict" ? copy.control.conflictBody : copy.control.staleBody);
        return;
      }
      if (code === "network") {
        setDialogError(copy.control.networkNotice);
        return;
      }
      setDialogError(errorMessage(errors, code));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function cancelDialog() {
    if (inFlight.current) return;
    closeConfirmation();
  }

  return (
    <section className="panel founder-control" aria-labelledby="founder-control-title">
      <div className="section-heading-inline">
        <div>
          <h2 id="founder-control-title">{copy.control.title}</h2>
          <p className="muted">{copy.control.description}</p>
        </div>
      </div>

      {!actionsBlocked ? <dl className="console-facts">
        <div>
          <dt>{copy.control.lifecycle}</dt>
          <dd>
            <span className={`badge ${lifecycleTone(current.lifecycleStatus)}`}>
              {copy.common.storeStatus[current.lifecycleStatus]}
            </span>
          </dd>
        </div>
        <div>
          <dt>{copy.control.configuredIntake}</dt>
          <dd>
            <span className={`badge ${current.orderIntakeEnabled ? "badge-tone-info" : "badge-tone-neutral"}`}>
              {current.orderIntakeEnabled ? copy.control.intakeOn : copy.control.intakeOff}
            </span>
          </dd>
        </div>
        <div>
          <dt>{copy.control.effectiveAcceptance}</dt>
          <dd>
            <span className={`badge ${acceptanceTone(acceptance)}`}>{acceptanceLabel()}</span>
          </dd>
        </div>
        <div>
          <dt>{copy.control.revision}</dt>
          <dd className="numeric" dir="ltr">{current.orderIntakeRevision}</dd>
        </div>
      </dl> : null}

      {pageError ? <div className="form-error" role="alert" tabIndex={-1} ref={status}>{pageError}</div> : null}
      {notice ? (
        <div className="console-notice" role="status" tabIndex={-1} ref={status}>
          {notice}
        </div>
      ) : null}

      <div className="founder-control-action">
        {actionsBlocked ? (
          <button className="button button-secondary" type="button" onClick={() => window.location.reload()}>
            {copy.control.refreshState}
          </button>
        ) : <>
        {action ? (
          <button
            className="button"
            type="button"
            disabled={!ready || pending || actionsBlocked}
            onClick={() => openConfirmation(action)}
          >
            {pending ? copy.control.working : copy.control[commandAction[action]]}
          </button>
        ) : (
          <p className="form-note" role="status">{copy.control.noActions}</p>
        )}
        {action === "activate" && !canActivate ? (
          <p className="form-note">{readiness ? copy.readiness.incomplete : copy.control.readinessUnavailable}</p>
        ) : null}
        {current.lifecycleStatus === "active" && current.orderIntakeEnabled ? (
          <p className="form-note">{copy.control.activeNote}</p>
        ) : null}
        {current.lifecycleStatus === "active" && !current.orderIntakeEnabled ? (
          <p className="form-note">{copy.control.pausedNote}</p>
        ) : null}
        {current.lifecycleStatus === "draft" ? <p className="form-note">{copy.control.draftNote}</p> : null}
        {current.lifecycleStatus === "suspended" ? <p className="form-note">{copy.control.suspendedNote}</p> : null}
        </>}
      </div>

      <dialog
        ref={dialog}
        className="founder-confirmation"
        aria-labelledby="founder-confirmation-title"
        aria-describedby="founder-confirmation-body"
        onCancel={(event) => {
          if (inFlight.current) event.preventDefault();
        }}
        onClose={() => {
          if (confirmation) closeConfirmation();
        }}
      >
        {confirmation ? (
          <div className="founder-confirmation-panel">
            <h2 id="founder-confirmation-title">{copy.control[commandTitle[confirmation]]}</h2>
            <div id="founder-confirmation-body" className="founder-confirmation-copy">
              <p>{copy.control[commandBody[confirmation]]}</p>
              {confirmation === "activate" ? (
                <>
                  <p>{copy.control.activateExisting}</p>
                  <ReadinessList copy={copy} readiness={readiness} />
                </>
              ) : null}
              {confirmation === "pause" ? <p>{copy.control.pauseExisting}</p> : null}
              {confirmation === "resume" ? <p>{copy.control.pausedNote}</p> : null}
              <p className="form-note">{copy.control.revisionHint}</p>
            </div>

            {dialogError ? <p className="form-error" role="alert">{dialogError}</p> : null}
            {stepUp.required ? (
              <FounderStepUp
                locale={locale}
                errors={errors}
                csrf={csrf}
                onVerified={stepUp.verified}
                onCancel={stepUp.cancelled}
              />
            ) : null}
            {stepUp.notice ? <FounderStepUpNotice locale={locale} notice={stepUp.notice} /> : null}

            <div className="actions">
              <button
                ref={trigger}
                className="button"
                type="button"
                disabled={!ready || pending || actionsBlocked || (confirmation === "activate" && !canActivate)}
                aria-busy={pending ? true : undefined}
                onClick={confirm}
              >
                {pending ? copy.control[commandPending[confirmation]] : copy.control[commandConfirm[confirmation]]}
              </button>
              <button
                className="button button-secondary"
                type="button"
                disabled={pending}
                onClick={cancelDialog}
              >
                {copy.control.cancel}
              </button>
            </div>
          </div>
        ) : null}
      </dialog>
    </section>
  );
}
