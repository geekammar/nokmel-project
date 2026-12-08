"use client";

import { useState, useSyncExternalStore, type FormEvent } from "react";
import { founderMfaCopy } from "@/i18n/founder-mfa";
import type { IdentityCopy } from "@/i18n/identity";
import { PREAUTH_COOKIE } from "@/shared/cookies";
import { postJson, readCookie } from "./api";
import { errorMessage } from "./error-message";

function subscribe() {
  return () => {};
}

export function FounderMfaForm({ locale, errors, csrf }: {
  locale: keyof typeof founderMfaCopy;
  errors: IdentityCopy["errors"];
  csrf?: string;
}) {
  const copy = founderMfaCopy[locale];
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const [action, setAction] = useState<"verify" | "recover" | "enroll">("verify");
  const [code, setCode] = useState("");
  const [seed, setSeed] = useState<string>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [verified, setVerified] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(undefined);
    setVerified(false);
    try {
      if (csrf) {
        await postJson("/api/admin/mfa/step-up", { code }, { csrf });
        setVerified(true);
      } else {
        const result = await postJson<{ redirectTo?: string; seed?: string; recoveryCodes?: string[] }>(
          "/api/auth/mfa", { action, code }, { csrf: readCookie(PREAUTH_COOKIE) ?? "" },
        );
        if (result.redirectTo) window.location.assign(result.redirectTo);
        if (result.seed) {
          setSeed(result.seed);
          setAction("enroll");
        }
        if (result.recoveryCodes) {
          setSeed(undefined);
          setRecoveryCodes(result.recoveryCodes);
        }
      }
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setCode("");
      setPending(false);
    }
  }

  async function cancel() {
    setPending(true);
    setError(undefined);
    try {
      await postJson("/api/auth/mfa", { action: "cancel" }, { csrf: readCookie(PREAUTH_COOKIE) ?? "" });
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Drop the client router cache and recovery form state.
      window.location.assign(`/${locale}/login`);
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setPending(false);
    }
  }

  const recovery = action === "recover";
  const enrolling = action === "enroll";
  return (
    <section className="panel">
      {csrf ? <><h2>{copy.stepUp}</h2><p>{copy.stepUpHint}</p></> : null}
      {seed ? <p>{copy.setup} <code dir="ltr" style={{ overflowWrap: "anywhere" }}>{seed}</code></p> : null}
      {recoveryCodes ? (
        <>
          <p>{copy.save}</p>
          <ul>{recoveryCodes.map((value) => <li key={value}><code dir="ltr" style={{ overflowWrap: "anywhere" }}>{value}</code></li>)}</ul>
        </>
      ) : (
        <form method="post" onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="founder-mfa-code">{recovery ? copy.recovery : copy.code}</label>
            <input id="founder-mfa-code" dir="ltr" type={recovery ? "password" : "text"}
              inputMode={recovery ? "text" : "numeric"} autoComplete={recovery ? "off" : "one-time-code"}
              autoCapitalize="none" spellCheck={false} maxLength={recovery ? 43 : 6} required
              value={code} onChange={(event) => setCode(event.target.value)} />
          </div>
          <button className="button" type="submit" disabled={!ready || pending || !code}>
            {recovery ? copy.recover : enrolling ? copy.enroll : copy.verify}
          </button>
        </form>
      )}
      {verified ? <p role="status">{copy.verified}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {!csrf ? (
        <div className="actions">
          {!recovery && !enrolling ? (
            <button className="button button-secondary" type="button" disabled={!ready || pending}
              onClick={() => { setCode(""); setError(undefined); setAction("recover"); }}>
              {copy.useRecovery}
            </button>
          ) : null}
          <button className="button button-secondary" type="button" disabled={!ready || pending} onClick={cancel}>
            {copy.startOver}
          </button>
        </div>
      ) : null}
    </section>
  );
}
