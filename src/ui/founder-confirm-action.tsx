"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import type { Locale } from "@/i18n/locale";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { FounderStepUp, FounderStepUpNotice, useFounderStepUp } from "./founder-step-up";

function subscribe() {
  return () => {};
}

/**
 * Shared accessible confirmation dialog for sensitive single-target Founder
 * mutations (e.g. invitation revocation, user disabling) with mandatory MFA step-up
 * support, in-flight submission lock, and focus restoration.
 *
 * Safety contract:
 * - Initial focus lands on Cancel, never on the destructive action.
 * - Cancel is rendered before the confirm action in DOM and visual order.
 * - Target identity is snapshotted when the dialog opens; it cannot silently
 *   change while the dialog is open.
 * - Escape and Cancel close the dialog only when no request is in flight.
 * - A duplicate submit while a request is in flight is ignored.
 * - MFA step-up requires an explicit new confirm click; no automatic retry.
 * - After a successful mutation, focus returns to the trigger if it still
 *   exists, otherwise to a caller-provided visible fallback container.
 */
export function FounderConfirmAction({
  endpoint,
  locale,
  csrf,
  triggerLabel,
  pendingLabel,
  dialogTitle,
  dialogBody,
  confirmLabel,
  cancelLabel,
  targetEmail,
  targetRoleLabel,
  errors,
  restoreFallbackId,
  danger = false,
}: {
  endpoint: string;
  locale: Locale;
  csrf: string;
  triggerLabel: string;
  pendingLabel: string;
  dialogTitle: string;
  dialogBody: string;
  confirmLabel: string;
  cancelLabel: string;
  targetEmail?: string;
  targetRoleLabel?: string;
  errors: IdentityCopy["errors"];
  /** Focus target when a successful mutation removes the trigger from the DOM. */
  restoreFallbackId?: string;
  danger?: boolean;
}) {
  const router = useRouter();
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [identity, setIdentity] = useState<{ email?: string; role?: string }>({});
  const inFlight = useRef(false);
  const skipRestore = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const stepUp = useFounderStepUp(confirmRef);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      // Safe initial focus: a destructive dialog must never start focused on
      // its action, so Enter cannot execute the mutation by accident.
      cancelRef.current?.focus();
    } else if (dialog.open) {
      dialog.close();
      if (skipRestore.current) return;
      window.requestAnimationFrame(() => {
        const trigger = triggerRef.current;
        if (trigger && trigger.isConnected) trigger.focus();
        else document.getElementById(restoreFallbackId ?? "")?.focus();
      });
    }
  }, [open, restoreFallbackId]);

  function openDialog() {
    if (!ready || inFlight.current) return;
    setDialogError(null);
    stepUp.reset();
    // Freeze the target identity at open time so it cannot change silently.
    setIdentity({ email: targetEmail, role: targetRoleLabel });
    setOpen(true);
  }

  function closeDialog() {
    if (inFlight.current) return;
    setDialogError(null);
    stepUp.reset();
    setOpen(false);
  }

  async function submit() {
    if (!ready || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setDialogError(null);
    stepUp.reset();
    try {
      await postJson(endpoint, {}, { csrf });
      skipRestore.current = true;
      setOpen(false);
      // Close synchronously so the fallback below can receive focus: the
      // open->false commit may be delayed by the refresh transition, and a
      // still-modal dialog would keep the fallback inert.
      if (dialogRef.current?.open) dialogRef.current.close();
      await router.refresh();
      skipRestore.current = false;
      // After a destructive success the refreshed tree may remove the trigger.
      // Focus the stable fallback container when one is provided; otherwise
      // return focus to the trigger when it survived the refresh.
      window.requestAnimationFrame(() => {
        const fallback = restoreFallbackId ? document.getElementById(restoreFallbackId) : null;
        if (fallback) {
          fallback.focus();
          return;
        }
        const trigger = triggerRef.current;
        if (trigger && trigger.isConnected) trigger.focus();
      });
    } catch (caught) {
      if (stepUp.handleError(caught)) return;
      setDialogError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      inFlight.current = false;
      skipRestore.current = false;
      setPending(false);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        className={`button button-small button-secondary${danger ? " founder-button-danger" : ""}`}
        type="button"
        disabled={!ready || pending}
        onClick={openDialog}
      >
        {pending ? pendingLabel : triggerLabel}
      </button>

      <dialog
        ref={dialogRef}
        className="founder-confirmation"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onCancel={(event) => {
          if (inFlight.current) {
            event.preventDefault();
            return;
          }
          event.preventDefault();
          closeDialog();
        }}
      >
        {open ? (
          <div className="founder-confirmation-panel">
            <h2 id={titleId}>{dialogTitle}</h2>
            <div id={bodyId} className="founder-confirmation-copy">
              {identity.email ? (
                <p className="founder-dialog-identity">
                  <bdi dir="ltr">{identity.email}</bdi>
                  {identity.role ? <> · {identity.role}</> : null}
                </p>
              ) : null}
              <p>{dialogBody}</p>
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
                ref={cancelRef}
                className="button button-secondary"
                type="button"
                disabled={pending}
                onClick={() => closeDialog()}
              >
                {cancelLabel}
              </button>
              <button
                ref={confirmRef}
                className="button"
                type="button"
                disabled={!ready || pending}
                aria-busy={pending ? true : undefined}
                onClick={submit}
              >
                {pending ? pendingLabel : confirmLabel}
              </button>
            </div>
          </div>
        ) : null}
      </dialog>
    </>
  );
}
