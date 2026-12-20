"use client";

import { redactMerchantTabDrafts } from "./merchant-tab-privacy";

import { useState, useSyncExternalStore } from "react";
import { postJson, readCookie } from "./api";
import { errorMessage } from "./error-message";
import { PREAUTH_COOKIE } from "@/shared/cookies";
import type { IdentityCopy } from "@/i18n/identity";

// The server render must keep the submit disabled until React has attached the
// handler. useSyncExternalStore gives a hydration-safe false/true without an
// effect that would cascade a second render.
function subscribe() {
  return () => {};
}
function getClientSnapshot() {
  return true;
}
function getServerSnapshot() {
  return false;
}

export function LoginForm({
  locale,
  copy,
  errors,
  returnTo,
  entry,
  showInvitationNote = true,
}: {
  locale: "ar" | "en";
  copy: IdentityCopy["login"];
  errors: IdentityCopy["errors"];
  returnTo: string | null;
  /** Validated authentication-entry discriminator; merchant login omits it. */
  entry?: "founder";
  /** The Founder entry hides the merchant invitation-only guidance. */
  showInvitationNote?: boolean;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const csrf = readCookie(PREAUTH_COOKIE) ?? "";
      const result = await postJson<{ redirectTo: string }>(
        "/api/auth/login",
        { email, password, locale, next: returnTo, ...(entry ? { entry } : {}) },
        { csrf },
      );
      redactMerchantTabDrafts();
      window.location.assign(result.redirectTo);
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setPending(false);
    }
  }

  return (
    <form className="form-card" method="post" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="login-email">{copy.email}</label>
        <input
          id="login-email"
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          dir="ltr"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={254}
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="login-password">{copy.password}</label>
        <input
          id="login-password"
          name="password"
          type="password"
          autoComplete="current-password"
          minLength={12}
          maxLength={256}
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      <button className="button" type="submit" disabled={pending || !ready}>
        {pending ? copy.submitting : copy.submit}
      </button>
      {showInvitationNote ? <p className="form-note">{copy.invitationOnly}</p> : null}
    </form>
  );
}
