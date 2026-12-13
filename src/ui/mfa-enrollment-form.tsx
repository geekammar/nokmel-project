"use client";

import { useEffect, useId, useRef, type FormEvent, type RefObject } from "react";

type CodeFormProps = {
  label: string;
  submitLabel: string;
  code: string;
  secret: boolean;
  disabled: boolean;
  error?: string;
  onCodeChange: (code: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  fieldId: string;
};

export function MfaCodeForm({ label, submitLabel, code, secret, disabled, error, onCodeChange, onSubmit, fieldId, inputRef }: CodeFormProps & { inputRef?: RefObject<HTMLInputElement | null> }) {
  const errorId = useId();
  return (
    <form className="mfa-code-form" method="post" onSubmit={onSubmit} noValidate>
      <div className="field">
        <label htmlFor={fieldId}>{label}</label>
        <input id={fieldId} ref={inputRef} dir="ltr" type={secret ? "password" : "text"}
          inputMode={secret ? "text" : "numeric"} autoComplete={secret ? "off" : "one-time-code"}
          autoCapitalize="none" spellCheck={false} maxLength={secret ? 43 : 6} required
          aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}
          value={code} onChange={(event) => onCodeChange(event.target.value)} />
      </div>
      {error ? <p className="form-error" id={errorId} role="alert">{error}</p> : null}
      <button className="button" type="submit" disabled={disabled}>{submitLabel}</button>
    </form>
  );
}

export function MfaRecoveryCodes({ hint, codes }: { hint: string; codes: string[] }) {
  return (
    <>
      <p>{hint}</p>
      <ul>{codes.map((code) => <li key={code}><code dir="ltr" style={{ overflowWrap: "anywhere" }}>{code}</code></li>)}</ul>
    </>
  );
}

type EnrollmentStep =
  | { kind: "activation"; form: CodeFormProps }
  | { kind: "setup"; form: CodeFormProps; seed: string; seedLabel: string }
  | { kind: "recovery"; codes: string[] };

export function MfaEnrollmentForm({ step, title, hint, exitLabel, disabled, exitError, onExit }: {
  step: EnrollmentStep;
  title: string;
  hint: string;
  exitLabel: string;
  disabled: boolean;
  exitError?: string;
  onExit: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const seedId = useId();
  useEffect(() => {
    if (step.kind !== "activation") heading.current?.focus();
  }, [step.kind]);

  return (
    <section className="panel">
      <h2 tabIndex={-1} ref={heading}>{title}</h2>
      {step.kind === "recovery" ? <MfaRecoveryCodes hint={hint} codes={step.codes} /> : (
        <>
          <p>{hint}</p>
          {step.kind === "setup" ? (
            <div className="field">
              <label htmlFor={seedId}>{step.seedLabel}</label>
              <input id={seedId} dir="ltr" readOnly value={step.seed} autoComplete="off" spellCheck={false}
                onFocus={(event) => event.currentTarget.select()} />
            </div>
          ) : null}
          <MfaCodeForm key={step.kind} {...step.form} />
        </>
      )}
      {exitError ? <p className="form-error" role="alert">{exitError}</p> : null}
      <div className="actions">
        <button className="button button-secondary" type="button" disabled={disabled} onClick={onExit}>{exitLabel}</button>
      </div>
    </section>
  );
}
