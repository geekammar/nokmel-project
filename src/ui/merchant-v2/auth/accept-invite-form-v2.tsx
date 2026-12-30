"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import type { IdentityCopy } from "@/i18n/identity";
import { merchantV2AuthCopy } from "@/i18n/merchant-v2-auth";
import { PREAUTH_COOKIE } from "@/shared/cookies";
import { postJson, readCookie } from "../../api";
import { errorMessage } from "../../error-message";
import { useMerchantOnline } from "../../merchant-online";
import { redactMerchantTabDrafts } from "../../merchant-tab-privacy";
import { MerchantButton, MerchantLinkButton } from "../components/button";
import { MerchantCard } from "../components/card";
import { MerchantIcon } from "../components/icons";
import { MerchantLoadingState } from "../components/states";
import { MerchantNotice, MerchantStatusBadge } from "../components/status-indicator";
import {
  classifyInviteAcceptError,
  classifyInviteLookupError,
  parseInviteFragment,
} from "./helpers";
import styles from "./auth.module.css";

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
  return parseInviteFragment(window.location.hash);
}

export function AcceptInviteFormV2(props: InviteProps) {
  const token = useSyncExternalStore(subscribeToHash, readInviteToken, () => null);
  if (token === null) {
    return (
      <div data-merchant-v2="invite-checking">
        <MerchantLoadingState label={props.copy.checking} rows={3} />
      </div>
    );
  }
  return <RecipientInvitationV2 key={token} token={token} {...props} />;
}

type ViewState =
  | "checking"
  | "ready"
  | "invalid"
  | "conflict"
  | "uncertain";

function RecipientInvitationV2({ token, locale, copy, errors }: InviteProps & { token: string }) {
  const v2 = merchantV2AuthCopy[locale].invite;
  const online = useMerchantOnline();
  const [view, setView] = useState<ViewState>("checking");
  const [invalidMessage, setInvalidMessage] = useState<string>(copy.missingToken);
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const [storeName, setStoreName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [verificationCode, setVerificationCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [recheckPending, setRecheckPending] = useState(false);
  const [recheckMessage, setRecheckMessage] = useState<string | null>(null);
  const [reconnectedWhileUncertain, setReconnectedWhileUncertain] = useState(false);
  const submitBusyRef = useRef(false);
  const recheckBusyRef = useRef(false);
  const stateHeadingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (view === "invalid" || view === "conflict" || view === "uncertain") {
      stateHeadingRef.current?.focus({ preventScroll: false });
    }
  }, [view]);

  useEffect(() => {
    if (view !== "uncertain") return;
    function onOnline() {
      setReconnectedWhileUncertain(true);
    }
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [view]);

  useEffect(() => {
    let cancelled = false;

    async function lookup() {
      await Promise.resolve();
      if (cancelled) return;
      if (!token) {
        setView("invalid");
        setInvalidMessage(copy.missingToken);
        return;
      }
      const csrf = readCookie(PREAUTH_COOKIE) ?? "";
      try {
        const result = await postJson<Inspection>("/api/invitations/lookup", { token }, { csrf });
        if (cancelled) return;
        setInspection(result);
        setView("ready");
      } catch (caught) {
        if (cancelled) return;
        const code = caught instanceof Error ? caught.message : "internal";
        const kind = classifyInviteLookupError(code);
        setInvalidMessage(
          kind === "rate_limited"
            ? v2.invalidRateLimited
            : kind === "csrf"
              ? v2.invalidCsrf
              : kind === "network"
                ? v2.invalidNetwork
                : errorMessage(errors, code),
        );
        setView("invalid");
      }
    }

    void lookup();
    return () => {
      cancelled = true;
    };
  }, [token, copy.missingToken, errors, v2.invalidCsrf, v2.invalidNetwork, v2.invalidRateLimited]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitBusyRef.current || !token || !inspection || view !== "ready") return;
    if (!online) {
      setSubmitError(v2.offlineNotice);
      return;
    }
    if (!inspection.accountExists && password !== confirmPassword) {
      setSubmitError(copy.passwordMismatch);
      return;
    }

    submitBusyRef.current = true;
    setPending(true);
    setSubmitError(null);
    setRecheckMessage(null);
    try {
      const csrf = readCookie(PREAUTH_COOKIE) ?? "";
      const result = await postJson<{ redirectTo: string }>(
        "/api/invitations/accept",
        {
          token,
          password,
          locale,
          ...(inspection.linkOnly ? { email } : { verificationCode }),
          ...(inspection.selfSetup ? { storeName } : {}),
        },
        { csrf },
      );
      redactMerchantTabDrafts();
      window.location.replace(result.redirectTo);
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "internal";
      const kind = classifyInviteAcceptError(code, Boolean(inspection.linkOnly));
      setPending(false);
      submitBusyRef.current = false;

      if (kind === "conflict_link_only") {
        setView("conflict");
        return;
      }
      if (kind === "uncertain") {
        setReconnectedWhileUncertain(false);
        setView("uncertain");
        return;
      }
      if (kind === "terminal_invalid") {
        setInvalidMessage(errorMessage(errors, code));
        setView("invalid");
        return;
      }
      setSubmitError(errorMessage(errors, code));
    }
  }

  async function recheckLinkStatus() {
    if (recheckBusyRef.current || !token) return;
    if (!online) {
      setRecheckMessage(v2.uncertainOfflineNotice);
      return;
    }
    recheckBusyRef.current = true;
    setRecheckPending(true);
    setRecheckMessage(null);
    setReconnectedWhileUncertain(false);
    try {
      const csrf = readCookie(PREAUTH_COOKIE) ?? "";
      const result = await postJson<Inspection>("/api/invitations/lookup", { token }, { csrf });
      setInspection(result);
      setRecheckMessage(v2.uncertainStillValid);
      setView("ready");
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "internal";
      if (code === "invitation_used") {
        setRecheckMessage(v2.uncertainUsed);
      } else if (code === "invitation_expired" || code === "invitation_revoked" || code === "invitation_invalid") {
        setInvalidMessage(errorMessage(errors, code));
        setView("invalid");
      } else {
        setRecheckMessage(v2.uncertainFailedCheck);
      }
    } finally {
      setRecheckPending(false);
      recheckBusyRef.current = false;
    }
  }

  if (view === "checking") {
    return (
      <div data-merchant-v2="invite-checking">
        <MerchantLoadingState label={copy.checking} rows={3} />
      </div>
    );
  }

  if (view === "invalid") {
    return (
      <MerchantCard data-merchant-v2="m04-invalid">
        <div className={styles.stateHero}>
          <span className={`${styles.stateIconCircle} ${styles.stateIconError}`} aria-hidden="true">
            <MerchantIcon name="error" size={26} />
          </span>
          <h2 ref={stateHeadingRef} tabIndex={-1} className={styles.stateTitle}>{v2.invalidTitle}</h2>
        </div>
        <p className={`form-error ${styles.errorBox}`} role="alert">
          {invalidMessage}
        </p>
        <p className={styles.note}>{v2.invalidHelpNote}</p>
        <div className={styles.actionsStack}>
          <MerchantLinkButton href={`/${locale}/login`} variant="primary" fullWidth>
            {v2.backToLogin}
          </MerchantLinkButton>
        </div>
      </MerchantCard>
    );
  }

  if (view === "conflict") {
    return (
      <MerchantCard data-merchant-v2="m05-conflict">
        <div className={styles.stateHero}>
          <span className={`${styles.stateIconCircle} ${styles.stateIconWarning}`} aria-hidden="true">
            <MerchantIcon name="warning" size={26} />
          </span>
          <h2 ref={stateHeadingRef} tabIndex={-1} className={styles.stateTitle}>{v2.conflictTitle}</h2>
          <p className={styles.stateBody}>{v2.conflictBody}</p>
        </div>
        <MerchantNotice tone="warning" icon="info" role="status">
          {v2.conflictSafeNote}
        </MerchantNotice>
        <div className={styles.actionsStack}>
          <MerchantButton
            type="button"
            variant="primary"
            fullWidth
            onClick={() => {
              setEmail("");
              setSubmitError(null);
              setView("ready");
            }}
            data-merchant-v2="m05-try-another"
          >
            {v2.conflictTryAnother}
          </MerchantButton>
          <MerchantLinkButton
            href={`/${locale}/login`}
            variant="secondary"
            fullWidth
            data-merchant-v2="m05-sign-in"
          >
            {v2.conflictSignIn}
          </MerchantLinkButton>
        </div>
      </MerchantCard>
    );
  }

  if (view === "uncertain") {
    return (
      <MerchantCard data-merchant-v2="m02-uncertain">
        <div className={styles.stateHero}>
          <span className={`${styles.stateIconCircle} ${styles.stateIconWarning}`} aria-hidden="true">
            <MerchantIcon name="warning" size={26} />
          </span>
          <h2 ref={stateHeadingRef} tabIndex={-1} className={styles.stateTitle}>{v2.uncertainTitle}</h2>
          <p className={styles.stateBody}>{v2.uncertainBody}</p>
        </div>
        {!online ? (
          <MerchantNotice
            id="invite-uncertain-offline-notice"
            tone="warning"
            icon="warning"
            role="status"
            data-merchant-v2="invite-uncertain-offline-notice"
          >
            {v2.uncertainOfflineNotice}
          </MerchantNotice>
        ) : reconnectedWhileUncertain && !recheckMessage ? (
          <MerchantNotice
            tone="info"
            icon="info"
            role="status"
            data-merchant-v2="invite-uncertain-reconnected-notice"
          >
            {v2.uncertainReconnectedNotice}
          </MerchantNotice>
        ) : null}
        {recheckMessage ? (
          <MerchantNotice tone="info" icon="info" role="status" data-merchant-v2="invite-recheck-note">
            {recheckMessage}
          </MerchantNotice>
        ) : null}
        <div className={styles.actionsStack}>
          <MerchantButton
            type="button"
            variant="primary"
            fullWidth
            loading={recheckPending}
            disabled={recheckPending || !online}
            aria-describedby={!online ? "invite-uncertain-offline-reason" : undefined}
            onClick={() => void recheckLinkStatus()}
            data-merchant-v2="invite-recheck-status"
          >
            <MerchantIcon name="refresh" size={18} />
            <span>{recheckPending ? v2.uncertainChecking : v2.uncertainRecheck}</span>
          </MerchantButton>
          {!online ? (
            <p id="invite-uncertain-offline-reason" className={styles.note}>
              {v2.uncertainOfflineReason}
            </p>
          ) : null}
          <MerchantLinkButton href={`/${locale}/login`} variant="secondary" fullWidth>
            {v2.uncertainSignIn}
          </MerchantLinkButton>
        </div>
      </MerchantCard>
    );
  }

  const formattedExpiry = inspection
    ? new Intl.DateTimeFormat(locale === "ar" ? "ar" : "en", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(inspection.expiresAt))
    : "";

  const isLinkOnly = Boolean(inspection?.linkOnly);

  return (
    <div
      className={styles.form}
      data-merchant-v2={isLinkOnly ? "m02-discovery-invite" : "m03-legacy-invite"}
    >
      {!online ? (
        <MerchantNotice tone="warning" icon="warning" role="status" data-merchant-v2="invite-offline-notice">
          {v2.offlineNotice}
        </MerchantNotice>
      ) : null}

      {recheckMessage ? (
        <MerchantNotice tone="info" icon="info" role="status" data-merchant-v2="invite-recheck-note">
          {recheckMessage}
        </MerchantNotice>
      ) : null}

      <MerchantCard>
        <div className={styles.form}>
          <div>
            <MerchantStatusBadge tone="success" icon="checkCircle">
              {v2.linkValidTitle}
            </MerchantStatusBadge>
            <p className={styles.hint} style={{ marginTop: "0.5rem" }}>
              {isLinkOnly ? v2.linkValidDiscoveryBody : v2.linkValidLegacyBody}
            </p>
          </div>

          {inspection ? (
            <dl className={styles.detailList} aria-label={v2.summaryLabel}>
              {!inspection.selfSetup ? (
                <div className={styles.detailRow}>
                  <dt className={styles.detailTerm}>{copy.store}</dt>
                  <dd className={styles.detailValue} dir="auto">{inspection.storeName}</dd>
                </div>
              ) : null}
              {!isLinkOnly ? (
                <div className={styles.detailRow}>
                  <dt className={styles.detailTerm}>{copy.email}</dt>
                  <dd className={styles.detailValue} dir="ltr">{inspection.email}</dd>
                </div>
              ) : null}
              <div className={styles.detailRow}>
                <dt className={styles.detailTerm}>{copy.expires}</dt>
                <dd className={styles.detailValue}>{formattedExpiry}</dd>
              </div>
            </dl>
          ) : null}

          <form className={styles.form} method="post" onSubmit={submit} noValidate>
            {inspection?.selfSetup ? (
              <div className={styles.field}>
                <label htmlFor="invite-store-name" className={styles.label}>
                  {v2.storeNameLabel}
                </label>
                <input
                  id="invite-store-name"
                  type="text"
                  maxLength={80}
                  required
                  disabled={pending}
                  aria-describedby="invite-store-name-hint"
                  className={styles.input}
                  value={storeName}
                  onChange={(event) => setStoreName(event.target.value)}
                />
                <p id="invite-store-name-hint" className={styles.hint}>
                  {v2.storeNameHint}
                </p>
              </div>
            ) : null}

            {isLinkOnly ? (
              <div className={styles.field}>
                <label htmlFor="invite-email" className={styles.label}>
                  {copy.email}
                </label>
                <input
                  id="invite-email"
                  type="email"
                  dir="ltr"
                  autoComplete="email"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={254}
                  required
                  disabled={pending}
                  aria-describedby="invite-email-hint"
                  className={styles.input}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
                <p id="invite-email-hint" className={styles.hint}>
                  {v2.emailDiscoveryHint}
                </p>
              </div>
            ) : (
              <div className={styles.field}>
                <label htmlFor="recipient-code" className={styles.label}>
                  {copy.verificationCode}
                </label>
                <input
                  id="recipient-code"
                  dir="ltr"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={32}
                  required
                  disabled={pending}
                  aria-describedby="recipient-code-help"
                  className={styles.input}
                  value={verificationCode}
                  onChange={(event) => setVerificationCode(event.target.value)}
                />
                <p id="recipient-code-help" className={styles.hint}>
                  {copy.verificationHelp}
                </p>
              </div>
            )}

            <div className={styles.field}>
              <label htmlFor="invite-password" className={styles.label}>
                {inspection?.accountExists ? copy.existingPassword : copy.newPassword}
              </label>
              <div className={styles.passwordWrap}>
                <input
                  id="invite-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={inspection?.accountExists ? "current-password" : "new-password"}
                  minLength={12}
                  maxLength={256}
                  required
                  disabled={pending}
                  aria-describedby={!inspection?.accountExists ? "invite-password-hint" : undefined}
                  className={`${styles.input} ${styles.passwordInput}`}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  className={styles.passwordToggle}
                  aria-label={showPassword ? v2.passwordHide : v2.passwordShow}
                  aria-controls="invite-password"
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  <MerchantIcon name={showPassword ? "eyeOff" : "eye"} size={20} />
                </button>
              </div>
              {!inspection?.accountExists ? (
                <p id="invite-password-hint" className={styles.hint}>
                  {v2.passwordHint}
                </p>
              ) : null}
            </div>

            {inspection?.accountExists ? null : (
              <div className={styles.field}>
                <label htmlFor="invite-confirm" className={styles.label}>
                  {copy.confirmPassword}
                </label>
                <div className={styles.passwordWrap}>
                  <input
                    id="invite-confirm"
                    name="confirmPassword"
                    type={showConfirm ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={256}
                    required
                    disabled={pending}
                    className={`${styles.input} ${styles.passwordInput}`}
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                  />
                  <button
                    type="button"
                    className={styles.passwordToggle}
                    aria-label={showConfirm ? v2.confirmHide : v2.confirmShow}
                    aria-controls="invite-confirm"
                    aria-pressed={showConfirm}
                    onClick={() => setShowConfirm((prev) => !prev)}
                  >
                    <MerchantIcon name={showConfirm ? "eyeOff" : "eye"} size={20} />
                  </button>
                </div>
              </div>
            )}

            {submitError ? (
              <p className={`form-error ${styles.errorBox}`} role="alert">
                {submitError}
              </p>
            ) : null}

            <MerchantButton
              type="submit"
              variant="primary"
              fullWidth
              loading={pending}
              disabled={pending || !online}
              data-merchant-v2="invite-submit"
            >
              {pending ? copy.accepting : copy.accept}
            </MerchantButton>

            <p className={`${styles.note} ${styles.noteStart}`}>
              {v2.starterNote}
              {isLinkOnly ? ` ${v2.emailNotVerifiedNote}` : ""}
            </p>
          </form>
        </div>
      </MerchantCard>

      <div className={styles.footerLinks}>
        <Link className={styles.textLink} href={`/${locale}/login`}>
          {v2.backToLogin}
        </Link>
      </div>
    </div>
  );
}
