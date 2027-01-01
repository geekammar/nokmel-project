"use client";

import { TelegramLink } from "@/ui/telegram-link";
import { ConnectionState } from "./connection-state";
import { ManagedBotPanel } from "./managed-bot-panel";
import { StoreLinkPanel } from "./store-link-panel";
import { myStoreCopy } from "@/i18n/my-store";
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
    buyerLink: string | null;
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
  canShareStore,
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
  canShareStore: boolean;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [botToken, setBotToken] = useState("");
  const [linkKey, setLinkKey] = useState(() => newKey());
  const [pending, setPending] = useState<"link" | "confirm" | "disconnect" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<string | null>(null);
  const refreshRef = useRef<(manual?: boolean) => void>(() => {});
  const ar = locale === "ar";
  const settingsCopy = myStoreCopy[locale];
  const [tokenMissing, setTokenMissing] = useState(false);
  const tokenInput = useRef<HTMLInputElement>(null);

  const attempt = status.attempt;
  const [confirmState, setConfirmState] = useState(() => ({
    attemptId: attempt?.id ?? "",
    key: newKey(),
  }));
  const active = status.connection?.status === "active";
  const awaitingTelegram = attempt?.state === "awaiting_telegram";
  const polling = awaitingTelegram || attempt?.state === "candidate_recorded";

  useEffect(() => {
    if (!awaitingTelegram || active || disabled || !approved || pending === "disconnect") return;
    let cancelled = false;
    let request: AbortController | null = null;

    async function refresh(manual = false) {
      if (cancelled) return;
      if (request) {
        if (!manual) return;
        request.abort();
      }
      const controller = new AbortController();
      request = controller;
      if (manual) {
        setChecking(true);
        setCheckFeedback(null);
      }
      const timeout = window.setTimeout(() => controller.abort(), 12_000);
      try {
        const response = await fetch(`/api/stores/${storeId}/channel`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Status unavailable");
        const payload = (await response.json()) as { status: ChannelStatus };
        if (cancelled || controller.signal.aborted) return;
        setStatus(payload.status);
        if (manual && payload.status.attempt?.state === "awaiting_telegram") {
          setCheckFeedback(ar
            ? "لم يصل بدء المحادثة بعد. افتح البوت من هذا الزر واضغط «بدء»، ثم أعد التحقق."
            : "We haven't received Start yet. Open the bot with this button, tap Start, and check again.");
        }
      } catch {
        if (manual && !cancelled) {
          setCheckFeedback(ar ? "تعذّر التحقق الآن. حاول مرة أخرى." : "Couldn't check right now. Try again.");
        }
      } finally {
        window.clearTimeout(timeout);
        if (request === controller) request = null;
        if (manual && !cancelled) setChecking(false);
      }
    }

    refreshRef.current = (manual) => { void refresh(manual); };
    const resume = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = window.setInterval(resume, 4_000);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      cancelled = true;
      request?.abort();
      refreshRef.current = () => {};
      window.clearInterval(timer);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [active, approved, ar, awaitingTelegram, disabled, pending, storeId]);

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

  async function disconnect() {
    if (!owner || disabled || pending) return;
    if (!window.confirm(ar
      ? "سيُفصل البوت عن هذا المتجر. سيظل موجودًا في تيليجرام. هل تريد المتابعة؟"
      : "Disconnect this bot from the store? It will still exist in Telegram.")) return;
    setPending("disconnect");
    setError(null);
    try {
      const result = await postJson<{ status: ChannelStatus }>(
        `/api/stores/${storeId}/channel/telegram/disconnect`, {}, { csrf },
      );
      setStatus(result.status);
      setChecking(false);
      setCheckFeedback(null);
      resetAttempt();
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
      {!managed ? <p className="muted">{copy.description}</p> : null}
      {(!managed || active || polling || !approved || disabled || !owner) ? <ConnectionState
        kind={status.connection?.buyerLink ? "connected" : status.connection?.status === "linking" || polling ? "linking" : "unlinked"}
        label={copy.state.label}
        text={
          active
            ? (status.connection?.buyerLink ? copy.state.connected : settingsCopy.connectionNeedsAttention)
            : attempt?.state === "awaiting_telegram"
              ? (ar ? "بانتظار بدء المحادثة في تيليجرام" : "Waiting for Start in Telegram")
              : attempt?.state === "candidate_recorded"
                ? copy.state.linking
                : status.connection?.status === "suspended" ? settingsCopy.connectionSuspended : copy.state.unlinked
        }
      /> : null}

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
          {canShareStore && status.connection?.buyerLink ? (
            <StoreLinkPanel link={status.connection.buyerLink} copy={copy} />
          ) : null}
        </div>
      ) : disabled ? (
        <p className="form-notice">{copy.readOnly}</p>
      ) : !approved ? (
        <p className="form-notice">{settingsCopy.linkingUnavailable}</p>
      ) : (
        <>
          {managed && !owner && !polling ? <p className="form-note">{settingsCopy.linkingOwner}</p> : null}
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
                  <p className="form-notice">
                    {ar
                      ? "افتح البوت من الرابط أدناه واضغط «بدء» داخل تيليجرام. ارجع هنا لتأكيد الحساب بعد ظهوره."
                      : "Open the bot using the link below and tap Start in Telegram. Return here to confirm the account once it appears."}
                  </p>
                  {attempt.deepLink ? (
                    <TelegramLink
                      className="button"
                      href={attempt.deepLink}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {copy.openTelegram}
                    </TelegramLink>
                  ) : null}
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={checking}
                    onClick={() => refreshRef.current(true)}
                  >
                    {checking
                      ? (ar ? "جارٍ التحقق…" : "Checking…")
                      : (ar ? "تحقق من الربط الآن" : "Check linking status")}
                  </button>
                  {checkFeedback ? <p className="form-note" role="status">{checkFeedback}</p> : null}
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

      {owner && !disabled && (active || polling) ? (
        <button type="button" className="button button-secondary" onClick={disconnect} disabled={pending !== null}>
          {active
            ? (ar ? "فصل بوت المتجر" : "Disconnect store bot")
            : (ar ? "إلغاء محاولة الربط" : "Cancel linking attempt")}
        </button>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {!active && approved && !managed ? <p className="form-note">{copy.approvalNote}</p> : null}
    </section>
  );
}
