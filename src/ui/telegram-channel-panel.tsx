"use client";

import { ConnectionState } from "./connection-state";
import { ManagedBotPanel } from "./managed-bot-panel";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import type { ChannelCopy } from "@/i18n/channel";

type AttemptState =
  | "awaiting_telegram"
  | "candidate_recorded"
  | "confirmed"
  | "expired"
  | "ambiguous"
  | "superseded";

type ChannelStatus = {
  connection: {
    id: string;
    status: "linking" | "active" | "suspended";
    botUsername: string | null;
    providerBotId: string | null;
    activatedAt: string | Date | null;
    linkedTelegramUsername: string | null;
  } | null;
  attempt: {
    id: string;
    state: AttemptState;
    expiresAt: string | Date;
    deepLink: string | null;
    candidate: {
      username: string | null;
      displayName: string | null;
      telegramUserId: string;
    } | null;
  } | null;
};

function newKey(): string {
  return crypto.randomUUID();
}

export function TelegramChannelPanel({
  storeId,
  locale,
  status: initialStatus,
  csrf,
  copy,
  errors,
  approved,
  disabled,
  managed,
  owner,
}: {
  storeId: string;
  locale: "ar" | "en";
  status: ChannelStatus;
  csrf: string;
  copy: ChannelCopy;
  errors: Record<string, string>;
  approved: boolean;
  disabled: boolean;
  managed: boolean;
  owner: boolean;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [botToken, setBotToken] = useState("");
  const [linkKey, setLinkKey] = useState(() => newKey());
  const [pending, setPending] = useState<"link" | "confirm" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokenMissing, setTokenMissing] = useState(false);
  const tokenInput = useRef<HTMLInputElement>(null);

  const attempt = status.attempt;
  const [confirmState, setConfirmState] = useState(() => ({
    attemptId: attempt?.id ?? "",
    key: newKey(),
  }));
  const active = status.connection?.status === "active";
  const polling =
    attempt?.state === "awaiting_telegram" || attempt?.state === "candidate_recorded";

  useEffect(() => {
    if (!polling || active) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`/api/stores/${storeId}/channel`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) return;
        const payload = (await response.json()) as { status: ChannelStatus };
        if (!cancelled) setStatus(payload.status);
      } catch {
        // The panel keeps the last verified state when polling fails.
      }
    }, 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, polling, storeId]);

  async function startLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || pending) return;
    if (!botToken.trim()) {
      setTokenMissing(true);
      tokenInput.current?.focus();
      return;
    }
    setPending("link");
    setError(null);
    try {
      const result = await postJson<{ status: ChannelStatus }>(
        `/api/stores/${storeId}/channel/telegram/link`,
        { botToken, operationKey: linkKey },
        { csrf },
      );
      setStatus(result.status);
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(null);
    }
  }

  async function confirmLink() {
    if (!attempt || !status.connection || pending) return;
    setPending("confirm");
    setError(null);
    let operationKey = confirmState.key;
    if (confirmState.attemptId !== attempt.id) {
      operationKey = newKey();
      setConfirmState({ attemptId: attempt.id, key: operationKey });
    }
    try {
      const result = await postJson<{ status: ChannelStatus }>(
        `/api/stores/${storeId}/channel/telegram/confirm`,
        {
          connectionId: status.connection.id,
          attemptId: attempt.id,
          operationKey,
        },
        { csrf },
      );
      setStatus(result.status);
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(null);
    }
  }

  function resetAttempt() {
    setLinkKey(newKey());
    setBotToken("");
    setError(null);
  }

  const expires =
    attempt && attempt.expiresAt
      ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(
          new Date(attempt.expiresAt),
        )
      : null;

  return (
    <section className="panel channel-panel" aria-labelledby="channel-title">
      <h2 id="channel-title">{copy.title}</h2>
      <p className="muted">{copy.description}</p>
      <ConnectionState
        kind={active ? "connected" : status.connection?.status === "linking" || polling ? "linking" : "unlinked"}
        label={copy.state.label}
        text={
          active
            ? copy.state.connected
            : status.connection?.status === "linking" || polling
              ? copy.state.linking
              : copy.state.unlinked
        }
      />

      {active ? (
        <div className="channel-state">
          <p className="form-success">{copy.connectionActive}</p>
          <dl className="detail-list">
            <div>
              <dt>{copy.botLabel}</dt>
              <dd dir="ltr">
                {status.connection?.botUsername ? `@${status.connection.botUsername}` : "—"}
              </dd>
            </div>
            <div>
              <dt>{copy.sellerLabel}</dt>
              <dd dir="ltr">
                {status.connection?.linkedTelegramUsername
                  ? `@${status.connection.linkedTelegramUsername}`
                  : copy.sellerWithoutUsername}
              </dd>
            </div>
          </dl>
        </div>
      ) : disabled ? (
        <p className="form-notice">{copy.readOnly}</p>
      ) : !approved ? (
        <p className="form-notice">{copy.disabledNotice}</p>
      ) : (
        <>
          {managed && approved && owner && !polling ? (
            <ManagedBotPanel storeId={storeId} purpose="storefront" csrf={csrf} locale={locale} errors={errors} />
          ) : null}
          {attempt && (!managed || polling) ? (
            <div className="channel-state">
              {attempt.state === "candidate_recorded" && attempt.candidate ? (
                <>
                  <h3>{copy.candidateTitle}</h3>
                  <p className="muted">{copy.candidateBody}</p>
                  <p dir="ltr">
                    {attempt.candidate.username
                      ? `@${attempt.candidate.username}`
                      : copy.candidateWithoutUsername}
                    {attempt.candidate.displayName ? ` — ${attempt.candidate.displayName}` : ""}
                  </p>
                  <button
                    className="button"
                    type="button"
                    onClick={confirmLink}
                    disabled={pending !== null}
                  >
                    {pending === "confirm" ? copy.confirming : copy.confirm}
                  </button>
                </>
              ) : attempt.state === "awaiting_telegram" ? (
                <>
                  <p className="form-notice">{copy.waiting}</p>
                  {attempt.deepLink ? (
                    <a
                      className="button"
                      href={attempt.deepLink}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {copy.openTelegram}
                    </a>
                  ) : null}
                </>
              ) : attempt.state === "expired" ? (
                <p className="form-error">{copy.expired}</p>
              ) : attempt.state === "ambiguous" ? (
                <p className="form-error">{copy.ambiguous}</p>
              ) : (
                <p className="form-notice">{copy.superseded}</p>
              )}
              {expires && attempt.state !== "confirmed" ? (
                <p className="form-note">
                  {copy.expires}: <span dir="ltr">{expires}</span>
                </p>
              ) : null}
              {!managed && ["expired", "ambiguous", "superseded"].includes(attempt.state) ? (
                <button className="button button-secondary" type="button" onClick={resetAttempt}>
                  {copy.newAttempt}
                </button>
              ) : null}
            </div>
          ) : null}

          {!managed && (!attempt || ["expired", "ambiguous", "superseded"].includes(attempt.state)) ? (
            <form className="form-card form-card-flat" onSubmit={startLink} noValidate>
              <h3>{copy.setupTitle}</h3>
              <div className="field">
                <label htmlFor="telegram-bot-token">{copy.tokenLabel}</label>
                <input
                  id="telegram-bot-token"
                  type="password"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                  required
                  ref={tokenInput}
                  aria-invalid={tokenMissing ? true : undefined}
                  aria-describedby={tokenMissing ? "telegram-bot-token-hint telegram-bot-token-error" : "telegram-bot-token-hint"}
                  value={botToken}
                  onChange={(event) => {
                    setBotToken(event.target.value);
                    setTokenMissing(false);
                    setLinkKey(newKey());
                  }}
                />
                <p className="form-note" id="telegram-bot-token-hint">{copy.tokenHint}</p>
                {tokenMissing ? (
                  <p className="field-error" id="telegram-bot-token-error">{copy.tokenRequired}</p>
                ) : null}
              </div>
              <button
                className="button"
                type="submit"
                disabled={pending !== null}
                aria-busy={pending === "link" ? true : undefined}
              >
                {pending === "link" ? copy.creating : copy.create}
              </button>
            </form>
          ) : null}
        </>
      )}

      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {!active && approved && !managed ? <p className="form-note">{copy.approvalNote}</p> : null}
    </section>
  );
}
