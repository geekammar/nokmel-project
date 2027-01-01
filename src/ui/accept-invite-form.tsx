"use client";

import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { postJson, readCookie } from "./api";
import { errorMessage } from "./error-message";
import { PREAUTH_COOKIE } from "@/shared/cookies";
import type { IdentityCopy } from "@/i18n/identity";

type Inspection = {
  storeName: string;
  email: string;
  expiresAt: string;
  accountExists: boolean;
  selfSetup?: boolean;
  linkOnly?: boolean;
};

type InviteProps = {
  locale: "ar" | "en";
  copy: IdentityCopy["invite"];
  errors: IdentityCopy["errors"];
};

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

function readInviteToken() {
  const fragment = window.location.hash.slice(1);
  return /^[A-Za-z0-9_-]{43}$/.test(fragment) ? fragment : "";
}

export function AcceptInviteForm(props: InviteProps) {
  const token = useSyncExternalStore(subscribeToHash, readInviteToken, () => null);
  if (token === null) return <p className="status-panel">{props.copy.checking}</p>;
  return <RecipientInvitation key={token} token={token} {...props} />;
}

function RecipientInvitation({ token, locale, copy, errors }: InviteProps & { token: string }) {
  const [state, setState] = useState<"checking" | "ready" | "error">("checking");
  const [error, setError] = useState<string>(copy.missingToken);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [storeName, setStoreName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function lookup() {
      await Promise.resolve();
      if (cancelled) return;
      if (!token) {
        setState("error");
        setError(copy.missingToken);
        return;
      }
      const csrf = readCookie(PREAUTH_COOKIE) ?? "";
      try {
        const result = await postJson<Inspection>("/api/invitations/lookup", { token }, { csrf });
        if (cancelled) return;
        setInspection(result);
        setState("ready");
      } catch (caught) {
        if (cancelled) return;
        setState("error");
        setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      }
    }

    void lookup();
    return () => {
      cancelled = true;
    };
  }, [token, copy.missingToken, errors]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !token || !inspection) return;
    if (!inspection.accountExists && password !== confirmPassword) {
      setSubmitError(copy.passwordMismatch);
      return;
    }
    setPending(true);
    setSubmitError(null);
    try {
      const csrf = readCookie(PREAUTH_COOKIE) ?? "";
      const result = await postJson<{ redirectTo: string }>(
        "/api/invitations/accept",
        { token, password, locale, ...(inspection.linkOnly ? { email } : { verificationCode }), ...(inspection.selfSetup ? { storeName } : {}) },
        { csrf },
      );
      window.location.replace(inspection.selfSetup ? `${result.redirectTo}?setup=activity` : result.redirectTo);
    } catch (caught) {
      setSubmitError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setPending(false);
    }
  }

  if (state === "checking") {
    return <p className="status-panel">{copy.checking}</p>;
  }
  if (state === "error") {
    return (
      <div className="status-panel">
        <p className="form-error" role="alert">{error}</p>
      </div>
    );
  }

  const formattedExpiry = inspection
    ? new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(inspection.expiresAt))
    : "";

  return (
    <form className="form-card" method="post" onSubmit={submit} noValidate>
      {inspection ? (
        <dl className="detail-list">
          {!inspection.selfSetup && <div>
            <dt>{copy.store}</dt>
            <dd>{inspection.storeName}</dd>
          </div>}
          {!inspection.linkOnly && <div>
            <dt>{copy.email}</dt>
            <dd dir="ltr">{inspection.email}</dd>
          </div>}
          <div>
            <dt>{copy.expires}</dt>
            <dd>{formattedExpiry}</dd>
          </div>
        </dl>
      ) : null}
      {inspection?.selfSetup && <div className="field">
        <label htmlFor="invite-store-name">{locale === "ar" ? "اسم متجرك" : "Your store name"}</label>
        <input id="invite-store-name" required maxLength={80} value={storeName} onChange={event=>setStoreName(event.target.value)} />
      </div>}
      {inspection?.linkOnly && <div className="field">
        <label htmlFor="invite-email">{copy.email}</label>
        <input id="invite-email" type="email" dir="ltr" autoComplete="email" maxLength={254} required value={email} onChange={event=>setEmail(event.target.value)} />
      </div>}
      {!inspection?.linkOnly && <div className="field">
        <label htmlFor="recipient-code">{copy.verificationCode}</label>
        <input
          id="recipient-code"
          dir="ltr"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={32}
          required
          aria-describedby="recipient-code-help"
          value={verificationCode}
          onChange={(event) => setVerificationCode(event.target.value)}
        />
        <p id="recipient-code-help" className="form-note">{copy.verificationHelp}</p>
      </div>}
      <div className="field">
        <label htmlFor="invite-password">
          {inspection?.accountExists ? copy.existingPassword : copy.newPassword}
        </label>
        <input
          id="invite-password"
          name="password"
          type="password"
          autoComplete={inspection?.accountExists ? "current-password" : "new-password"}
          minLength={12}
          maxLength={256}
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
      {inspection?.accountExists ? null : (
        <div className="field">
          <label htmlFor="invite-confirm">{copy.confirmPassword}</label>
          <input
            id="invite-confirm"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={256}
            required
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
        </div>
      )}
      {submitError ? <p className="form-error" role="alert">{submitError}</p> : null}
      <button className="button" type="submit" disabled={pending}>
        {pending ? copy.accepting : copy.accept}
      </button>
    </form>
  );
}
