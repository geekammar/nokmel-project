"use client";

import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import { merchantV2AuthCopy } from "@/i18n/merchant-v2-auth";
import { PREAUTH_COOKIE } from "@/shared/cookies";
import { postJson, readCookie } from "../../api";
import { errorMessage } from "../../error-message";
import { useMerchantOnline } from "../../merchant-online";
import { redactMerchantTabDrafts } from "../../merchant-tab-privacy";
import { MerchantButton } from "../components/button";
import { MerchantCard } from "../components/card";
import { MerchantIcon } from "../components/icons";
import { MerchantNotice } from "../components/status-indicator";
import styles from "./auth.module.css";

// Keep submit disabled during SSR until React hydrates so credentials can
// never be submitted natively as a plain HTML form POST.
function subscribe() {
  return () => {};
}
function getClientSnapshot() {
  return true;
}
function getServerSnapshot() {
  return false;
}

export function LoginFormV2({
  locale,
  copy,
  errors,
  returnTo,
  showInvitationNote = true,
}: {
  locale: "ar" | "en";
  copy: IdentityCopy["login"];
  errors: IdentityCopy["errors"];
  returnTo: string | null;
  showInvitationNote?: boolean;
}) {
  const v2 = merchantV2AuthCopy[locale].login;
  const online = useMerchantOnline();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const ready = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busyRef.current) return;
    if (!online) {
      setError(errors.offline_before_send);
      return;
    }
    busyRef.current = true;
    setPending(true);
    setError(null);
    try {
      const csrf = readCookie(PREAUTH_COOKIE) ?? "";
      const result = await postJson<{ redirectTo: string }>(
        "/api/auth/login",
        { email, password, locale, next: returnTo },
        { csrf },
      );
      redactMerchantTabDrafts();
      window.location.assign(result.redirectTo);
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
      setPending(false);
      busyRef.current = false;
    }
  }

  return (
    <div className={styles.form} data-merchant-v2={returnTo ? "m08-login" : "m01-login"}>
      {returnTo ? (
        <MerchantNotice
          tone="info"
          icon="lock"
          role="status"
          title={v2.returnNoticeTitle}
          data-merchant-v2="m08-return-notice"
        >
          {v2.returnNoticeBody}
        </MerchantNotice>
      ) : null}

      {!online ? (
        <MerchantNotice
          id="auth-offline-notice"
          tone="warning"
          icon="warning"
          role="status"
          data-merchant-v2="auth-offline-notice"
        >
          {v2.offlineNotice}
        </MerchantNotice>
      ) : null}

      <MerchantCard>
        <form className={styles.form} method="post" onSubmit={submit} noValidate>
          <div className={styles.field}>
            <label htmlFor="login-email" className={styles.label}>
              {copy.email}
            </label>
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
              disabled={pending}
              className={styles.input}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="login-password" className={styles.label}>
              {copy.password}
            </label>
            <div className={styles.passwordWrap}>
              <input
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                minLength={12}
                maxLength={256}
                required
                disabled={pending}
                className={`${styles.input} ${styles.passwordInput}`}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <button
                type="button"
                className={styles.passwordToggle}
                aria-label={showPassword ? v2.passwordHide : v2.passwordShow}
                aria-controls="login-password"
                aria-pressed={showPassword}
                onClick={() => setShowPassword((prev) => !prev)}
                data-merchant-v2="toggle-password"
              >
                <MerchantIcon name={showPassword ? "eyeOff" : "eye"} size={20} />
              </button>
            </div>
          </div>

          {/* F-011: Suppress duplicate inline error when the top offline warning banner
              already displays the exact same message. Real auth/uncertain errors always show. */}
          {error && (online || (error !== v2.offlineNotice && error !== errors.offline_before_send)) ? (
            <p className={`form-error ${styles.errorBox}`} role="alert">
              {error}
            </p>
          ) : null}

          <MerchantButton
            type="submit"
            variant="primary"
            fullWidth
            loading={pending}
            disabled={pending || !ready}
            aria-disabled={!online || undefined}
            aria-describedby={!online ? "auth-offline-notice" : undefined}
            data-merchant-v2="login-submit"
          >
            {pending ? copy.submitting : copy.submit}
          </MerchantButton>

          {showInvitationNote ? (
            <p className={styles.note}>{copy.invitationOnly}</p>
          ) : null}
        </form>
      </MerchantCard>
    </div>
  );
}
