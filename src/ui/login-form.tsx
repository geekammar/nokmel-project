"use client";

import { useState } from "react";
import { postJson, readCookie } from "./api";
import { errorMessage } from "./error-message";
import { PREAUTH_COOKIE } from "@/shared/cookies";
import type { IdentityCopy } from "@/i18n/identity";

export function LoginForm({
  locale,
  copy,
  errors,
  returnTo,
}: {
  locale: "ar" | "en";
  copy: IdentityCopy["login"];
  errors: IdentityCopy["errors"];
  returnTo: string | null;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const csrf = readCookie(PREAUTH_COOKIE) ?? "";
      const result = await postJson<{ redirectTo: string }>(
        "/api/auth/login",
        { email, password, locale, next: returnTo },
        { csrf },
      );
      window.location.assign(result.redirectTo);
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setPending(false);
    }
  }

  return (
    <form className="form-card" onSubmit={submit} noValidate>
      <div className="field">
        <label htmlFor="login-email">{copy.email}</label>
        <input
          id="login-email"
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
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
      <button className="button" type="submit" disabled={pending}>
        {pending ? copy.submitting : copy.submit}
      </button>
      <p className="form-note">{copy.invitationOnly}</p>
    </form>
  );
}
