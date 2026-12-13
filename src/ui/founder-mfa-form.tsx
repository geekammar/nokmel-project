"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { founderMfaCopy } from "@/i18n/founder-mfa";
import type { IdentityCopy } from "@/i18n/identity";
import { PREAUTH_COOKIE } from "@/shared/cookies";
import { postJson, readCookie } from "./api";
import { errorMessage } from "./error-message";
import { MfaCodeForm, MfaEnrollmentForm, MfaRecoveryCodes } from "./mfa-enrollment-form";

function subscribe() {
  return () => {};
}

function normalizeAuthenticatorDigits(value: string): string {
  const localizedDigits = "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹";
  return value.replace(/[٠-٩۰-۹]/g, (digit) => String(localizedDigits.indexOf(digit) % 10));
}

export function FounderMfaForm({ locale, errors, csrf, mode = "verify", embedded = false, onVerified, onCancel }: {
  locale: keyof typeof founderMfaCopy;
  errors: IdentityCopy["errors"];
  csrf?: string;
  mode?: "activation" | "verify" | "restart";
  embedded?: boolean;
  onVerified?: () => void;
  onCancel?: () => void;
}) {
  const copy = founderMfaCopy[locale];
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const heading = useRef<HTMLHeadingElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const stepUpCodeId = useId();
  const [action, setAction] = useState<"activate" | "confirm-initial" | "verify" | "recover" | "enroll">(
    mode === "activation" ? "activate" : "verify",
  );
  const [code, setCode] = useState("");
  const [seed, setSeed] = useState<string>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [exitError, setExitError] = useState<string>();
  const [verified, setVerified] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const showingSecrets = Boolean(seed || recoveryCodes);

  useEffect(() => {
    if (!csrf) return;
    heading.current?.focus();
    // When the form mounts together with its enclosing dialog (proactive
    // verification from More), the heading focus above is discarded because
    // the dialog is not open yet; the dialog's showModal() then focuses its
    // first control. Move focus to the code input on the next frame in that
    // case, while preserving the established heading focus for in-dialog
    // step-up mounts.
    const frame = requestAnimationFrame(() => {
      if (!codeInput.current) return;
      if (document.activeElement === heading.current) return;
      codeInput.current.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [csrf]);

  useEffect(() => {
    if (!showingSecrets) return;
    function clearSecrets() {
      // Also clear the DOM before a browser snapshots it for history navigation.
      // Switching to an authenticator app only hides the tab and keeps this state.
      flushSync(() => {
        setSeed(undefined);
        setRecoveryCodes(undefined);
        setCode("");
        setInterrupted(true);
      });
    }
    window.addEventListener("pagehide", clearSecrets);
    return () => window.removeEventListener("pagehide", clearSecrets);
  }, [showingSecrets]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || pending) return;
    if (action === "activate" && !/^[A-Za-z0-9_-]{43}$/.test(code.trim())) {
      setError(copy.activationFormat);
      return;
    }
    if (action === "confirm-initial" && !/^[0-9]{6}$/.test(code)) {
      setError(copy.totpFormat);
      return;
    }
    setPending(true);
    setError(undefined);
    setExitError(undefined);
    setVerified(false);
    try {
      if (csrf) {
        await postJson("/api/admin/mfa/step-up", { code }, { csrf });
        if (onVerified) onVerified();
        else setVerified(true);
      } else {
        const result = await postJson<{ redirectTo?: string; seed?: string; recoveryCodes?: string[] }>(
          "/api/auth/mfa", { action, code: action === "activate" ? code.trim() : code }, { csrf: readCookie(PREAUTH_COOKIE) ?? "" },
        );
        if (result.redirectTo) window.location.assign(result.redirectTo);
        if (result.seed) {
          setSeed(result.seed);
          setAction(action === "activate" ? "confirm-initial" : "enroll");
        }
        if (result.recoveryCodes) {
          setSeed(undefined);
          setRecoveryCodes(result.recoveryCodes);
        }
      }
    } catch (caught) {
      const errorCode = caught instanceof Error ? caught.message : "internal";
      if (!csrf && errorCode === "mfa_expired") {
        setSeed(undefined);
        setInterrupted(true);
      }
      setError(action === "activate" && errorCode === "mfa_invalid" ? copy.activationRetry : errorMessage(errors, errorCode));
    } finally {
      setCode("");
      setPending(false);
    }
  }

  async function cancel() {
    setPending(true);
    setError(undefined);
    setExitError(undefined);
    try {
      await postJson("/api/auth/mfa", { action: "cancel" }, { csrf: readCookie(PREAUTH_COOKIE) ?? "" });
      window.location.replace(`/${locale}/admin/login`);
    } catch (caught) {
      setExitError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setPending(false);
    }
  }

  function dismissStepUp() {
    setCode("");
    setError(undefined);
    onCancel?.();
  }

  const recovery = action === "recover";
  const enrolling = action === "enroll";
  const activating = action === "activate";
  const initial = mode === "activation";
  const form = {
    fieldId: csrf ? stepUpCodeId : "founder-mfa-code", code, disabled: !ready || pending, error, onSubmit: submit,
    onCodeChange: (value: string) => {
      setCode(activating || recovery ? value : normalizeAuthenticatorDigits(value));
      setError(undefined);
    },
    label: activating ? copy.activationCode : recovery ? copy.recovery : copy.code,
    submitLabel: activating ? copy.activate : action === "confirm-initial" ? copy.confirmInitial
      : recovery ? copy.recover : enrolling ? copy.enroll : copy.verify,
    secret: activating || recovery,
  };
  if (initial && !interrupted) {
    const exit = { exitLabel: copy.startOver, disabled: !ready || pending, exitError, onExit: cancel };
    if (recoveryCodes) {
      return <MfaEnrollmentForm {...exit} step={{ kind: "recovery", codes: recoveryCodes }} title={copy.codesStep} hint={copy.save} />;
    }
    if (seed) {
      return <MfaEnrollmentForm {...exit} step={{ kind: "setup", form, seed, seedLabel: copy.setupKey }}
        title={copy.setupStep} hint={copy.manualSetup} />;
    }
    return <MfaEnrollmentForm {...exit} step={{ kind: "activation", form }} title={copy.activationStep} hint={copy.activationHint} />;
  }
  return (
    <section className={embedded ? undefined : "panel"}>
      {csrf && !embedded ? <><h2 ref={heading} tabIndex={-1}>{copy.stepUp}</h2><p>{copy.stepUpHint}</p></> : null}
      {seed ? <p>{copy.setup} <code dir="ltr" style={{ overflowWrap: "anywhere" }}>{seed}</code></p> : null}
      {mode === "restart" || interrupted ? <p role="status">{copy.interrupted}</p> : recoveryCodes ? <MfaRecoveryCodes hint={copy.save} codes={recoveryCodes} />
        : <MfaCodeForm {...form} disabled={form.disabled || !code} inputRef={codeInput} />}
      {verified ? <p role="status">{copy.verified}</p> : null}
      {exitError ? <p className="form-error" role="alert">{exitError}</p> : null}
      {!csrf ? (
        <div className="actions">
          {mode === "verify" && !interrupted && !recovery && !enrolling && !recoveryCodes ? (
            <button className="button button-secondary" type="button" disabled={!ready || pending}
              onClick={() => { setCode(""); setError(undefined); setAction("recover"); }}>
              {copy.useRecovery}
            </button>
          ) : null}
          <button className="button button-secondary" type="button" disabled={!ready || pending} onClick={cancel}>
            {copy.startOver}
          </button>
        </div>
      ) : onCancel && !embedded ? (
        <div className="actions">
          <button className="button button-secondary" type="button" disabled={pending} onClick={dismissStepUp}>
            {copy.cancel}
          </button>
        </div>
      ) : null}
    </section>
  );
}
