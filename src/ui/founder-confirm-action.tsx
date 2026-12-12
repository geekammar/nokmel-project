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
  danger?: boolean;
}) {
  const router = useRouter();
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const stepUp = useFounderStepUp(confirmRef);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  function openDialog() {
    if (!ready || inFlight.current) return;
    setDialogError(null);
    stepUp.reset();
    setOpen(true);
  }

  function closeDialog(restoreFocus = true) {
    if (inFlight.current) return;
    setOpen(false);
    setDialogError(null);
    stepUp.reset();
    if (restoreFocus) window.requestAnimationFrame(() => triggerRef.current?.focus());
  }

  async function submit() {
    if (!ready || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setDialogError(null);
    stepUp.reset();
    try {
      await postJson(endpoint, {}, { csrf });
      setOpen(false);
      router.refresh();
    } catch (caught) {
      if (stepUp.handleError(caught)) return;
      setDialogError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      inFlight.current = false;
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
              {targetEmail ? (
                <p className="founder-dialog-identity">
                  <bdi dir="ltr">{targetEmail}</bdi>
                  {targetRoleLabel ? <> · {targetRoleLabel}</> : null}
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
                ref={confirmRef}
                className="button"
                type="button"
                disabled={!ready || pending}
                aria-busy={pending ? true : undefined}
                onClick={submit}
              >
                {pending ? pendingLabel : confirmLabel}
              </button>
              <button
                className="button button-secondary"
                type="button"
                disabled={pending}
                onClick={() => closeDialog()}
              >
                {cancelLabel}
              </button>
            </div>
          </div>
        ) : null}
      </dialog>
    </>
  );
}
