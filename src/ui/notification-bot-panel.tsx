"use client";

import { ManagedBotPanel } from "./managed-bot-panel";
import { useEffect, useState, type FormEvent } from "react";
import { postJson } from "./api";
import { errorMessage } from "./error-message";
import { StateMessage } from "./state-message";
import type { AssistantConnectionState, NotificationsCopy } from "@/i18n/notifications";
import { myStoreCopy } from "@/i18n/my-store";

type AttemptState =
  | "awaiting_telegram"
  | "candidate_recorded"
  | "confirmed"
  | "expired"
  | "ambiguous"
  | "superseded";

type Overview = {
  bot: {
    id: string;
    status: "linking" | "active" | "revoked";
    generation: number;
    botUsername: string | null;
    linkedTelegramUsername: string | null;
    activatedAt: string | Date | null;
    lastTestAt: string | Date | null;
    lastTestStatus: string | null;
    lastTestErrorCode: string | null;
  } | null;
  attempt: {
    id: string;
    state: AttemptState;
    expiresAt: string | Date;
    deepLink: string | null;
    candidate: {
      username: string | null;
      displayName: string | null;
    } | null;
  } | null;
  target: { id: string; active: boolean; generation: number } | null;
  eventCounts: Partial<Record<string, number>>;
  intentCounts: Partial<Record<string, number>>;
  events: {
    id: string;
    eventType: string;
    eventVersion: number;
    status: string;
    attempts: number;
    nextAttemptAt: string | Date | null;
    lastErrorCode: string | null;
    aggregateId: string;
    orderNumber: string | null;
    createdAt: string | Date;
    sentAt: string | Date | null;
  }[];
};

type PendingAction =
  | "setup"
  | "rotate"
  | "confirm"
  | "test"
  | "disconnect"
  | `recover:${string}`;

function newKey(): string {
  return crypto.randomUUID();
}

export function NotificationBotPanel({
  storeId,
  locale,
  initialOverview,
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
  initialOverview: Overview;
  csrf: string;
  copy: NotificationsCopy;
  errors: Record<string, string>;
  approved: boolean;
  disabled: boolean;
  managed: boolean;
  owner: boolean;
}) {
  const [overview, setOverview] = useState(initialOverview);
  const [token, setToken] = useState("");
  const [setupKey, setSetupKey] = useState(() => newKey());
  const [rotateKey, setRotateKey] = useState(() => newKey());
  const [confirmKey, setConfirmKey] = useState(() => newKey());
  const [testKey, setTestKey] = useState(() => newKey());
  const [disconnectKey, setDisconnectKey] = useState(() => newKey());
  const [recoverKeys, setRecoverKeys] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokenMissing, setTokenMissing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [rotateOpen, setRotateOpen] = useState(false);

  const bot = overview.bot;
  const settingsCopy = myStoreCopy[locale];
  const attempt = overview.attempt;
  const active = bot?.status === "active";
  const hasTarget = active && overview.target?.active && overview.target.generation === bot.generation;
  const polling =
    attempt?.state === "awaiting_telegram" || attempt?.state === "candidate_recorded";
  const currentTestAt = bot?.lastTestAt && bot.activatedAt &&
    new Date(bot.lastTestAt).getTime() >= new Date(bot.activatedAt).getTime()
    ? new Date(bot.lastTestAt)
    : null;
  const testOutcome = bot?.lastTestStatus === "sent"
    ? currentTestAt ? "current" as const : "stale" as const
    : bot?.lastTestStatus === "unknown"
      ? "unknown" as const
      : bot?.lastTestStatus === "failed"
        ? "failed" as const
        : "none" as const;
  const eventCounts = overview.eventCounts;
  const failedDeliveries = (eventCounts.failed ?? 0) + (eventCounts.unknown ?? 0);
  const attemptProblem = attempt?.state === "expired"
    ? copy.expired
    : attempt?.state === "ambiguous"
      ? copy.ambiguous
      : attempt?.state === "superseded"
        ? copy.superseded
        : null;
  const connectionState: AssistantConnectionState = !bot
    ? "unconfigured"
    : bot.status === "revoked"
      ? "revoked"
      : bot.status === "linking"
        ? attempt?.state === "candidate_recorded"
          ? "awaiting_confirm"
          : attempt?.state === "awaiting_telegram"
            ? "awaiting_start"
            : attemptProblem
              ? "attention"
              : "creating"
        : !hasTarget || failedDeliveries > 0
          ? "attention"
          : testOutcome === "current"
            ? "ready"
            : testOutcome === "none"
              ? "connected_untested"
              : "attention";
  const stateMessage = connectionState === "ready"
    ? "success" as const
    : connectionState === "attention" || connectionState === "revoked"
      ? "warning" as const
      : "info" as const;
  const stateDetail = connectionState === "attention"
    ? attemptProblem ?? (!hasTarget
      ? copy.statusNoTarget
      : failedDeliveries > 0
        ? copy.statusAttention
        : testOutcome === "stale"
          ? copy.testResultStale
          : testOutcome === "unknown"
            ? copy.testResultUnknown
            : testOutcome === "failed"
              ? copy.testResultFailed
              : copy.stateHelp.attention)
    : copy.stateHelp[connectionState];

  useEffect(() => {
    if (!polling || disabled || !approved) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`/api/stores/${storeId}/notifications`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) return;
        const payload = (await response.json()) as { overview: Overview };
        if (!cancelled) setOverview(payload.overview);
      } catch {
        // Keep the last verified state when polling fails.
      }
    }, 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [polling, storeId, disabled, approved]);

  // Returning from Telegram, another tab or a reload reads the same server
  // status. This never starts, renews or replaces an attempt.
  useEffect(() => {
    if (disabled || !approved) return;
    let inflight = false;
    const resume = async () => {
      if (document.visibilityState !== "visible" || inflight) return;
      inflight = true;
      try {
        const response = await fetch(`/api/stores/${storeId}/notifications`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!response.ok) return;
        const payload = (await response.json()) as { overview: Overview };
        setOverview(payload.overview);
      } catch {
        // Keep the last verified state when the resume read fails.
      } finally {
        inflight = false;
      }
    };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [storeId, disabled, approved]);

  function fail(caught: unknown) {
    setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
  }

  async function refresh() {
    const response = await fetch(`/api/stores/${storeId}/notifications`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!response.ok) return;
    const payload = (await response.json()) as { overview: Overview };
    setOverview(payload.overview);
  }

  async function startSetup(event: FormEvent<HTMLFormElement>, rotate: boolean) {
    event.preventDefault();
    if (disabled || pending) return;
    if (!token.trim()) {
      setTokenMissing(true);
      setNotice(null);
      setError(copy.tokenRequired);
      return;
    }
    setPending(rotate ? "rotate" : "setup");
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<{ status: Overview }>(
        `/api/stores/${storeId}/notifications/bot/setup`,
        {
          botToken: token,
          operationKey: rotate ? rotateKey : setupKey,
          rotate,
        },
        { csrf },
      );
      setOverview({ ...overview, bot: result.status.bot, attempt: result.status.attempt });
      setToken("");
      setRotateOpen(false);
      if (rotate) setRotateKey(newKey());
      else setSetupKey(newKey());
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  async function confirm() {
    if (!attempt || !bot || pending) return;
    setPending("confirm");
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<{ status: Overview }>(
        `/api/stores/${storeId}/notifications/bot/confirm`,
        {
          botId: bot.id,
          attemptId: attempt.id,
          operationKey: confirmKey,
        },
        { csrf },
      );
      setOverview({ ...overview, bot: result.status.bot, attempt: result.status.attempt });
      setConfirmKey(newKey());
      await refresh();
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  async function sendTest() {
    if (disabled || pending || !active || !bot.botUsername) return;
    setPending("test");
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<{
        result: { status: "sent" | "failed" | "unknown" };
      }>(
        `/api/stores/${storeId}/notifications/bot/test`,
        { operationKey: testKey },
        { csrf },
      );
      setNotice(
        result.result.status === "sent"
          ? copy.testSent
          : result.result.status === "unknown"
            ? copy.testUnknown
            : copy.testFailed,
      );
      setTestKey(newKey());
      await refresh();
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  async function disconnect() {
    if (pending || !bot) return;
    setPending("disconnect");
    setError(null);
    setNotice(null);
    try {
      await postJson(
        `/api/stores/${storeId}/notifications/bot/disconnect`,
        { operationKey: disconnectKey },
        { csrf },
      );
      setDisconnectKey(newKey());
      await refresh();
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  async function recover(eventId: string) {
    if (pending) return;
    setPending(`recover:${eventId}`);
    setError(null);
    setNotice(null);
    try {
      const operationKey = recoverKeys[eventId] ?? newKey();
      await postJson(
        `/api/stores/${storeId}/notifications/events/${eventId}/recover`,
        { operationKey },
        { csrf },
      );
      setRecoverKeys((current) => ({ ...current, [eventId]: newKey() }));
      await refresh();
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  const expires = attempt
    ? new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date(attempt.expiresAt))
    : null;
  const lastTest = bot?.lastTestAt
    ? new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date(bot.lastTestAt))
    : copy.neverTested;
  const testLabel = testOutcome === "current"
    ? copy.testResultCurrent
    : testOutcome === "stale"
      ? copy.testResultStale
      : testOutcome === "unknown"
        ? copy.testResultUnknown
        : testOutcome === "failed"
          ? copy.testResultFailed
          : copy.testResultNone;
  const recoverable = new Set(["unknown", "failed", "superseded", "abandoned"]);
  const eventStatusLabels: Record<string, string> = {
    pending: copy.counts.pending,
    processing: copy.counts.processing,
    sent: copy.counts.sent,
    unknown: copy.counts.unknown,
    failed: copy.counts.failed,
    superseded: copy.counts.superseded,
    abandoned: copy.counts.abandoned,
  };

  const managedPanelVisible = !disabled && managed && approved && owner && !active && !polling;

  return (
    <section className="panel notification-panel" aria-labelledby="notifications-title">
      <p className="form-note">{copy.assistantLabel}</p>
      <h2 id="notifications-title">{copy.title}</h2>
      <p className="muted">{copy.description}</p>
      <p className="form-note">{copy.optionalNote}</p>

      {disabled ? <p className="form-notice">{copy.readOnly}</p> : null}

      <div className="channel-state">
        <StateMessage kind={stateMessage}>
          <strong>{copy.states[connectionState]}</strong>
          {" — "}
          {stateDetail}
        </StateMessage>
        <p className="form-note">{copy.dashboardNote}</p>
      </div>

      {bot && bot.status !== "revoked" ? (
        <div className="channel-state">
          <dl className="detail-list">
            <div>
              <dt>{copy.botLabel}</dt>
              <dd dir="ltr">{bot.botUsername ? `@${bot.botUsername}` : "—"}</dd>
            </div>
            {bot.linkedTelegramUsername ? (
              <div>
                <dt>{copy.sellerLabel}</dt>
                <dd dir="ltr">@{bot.linkedTelegramUsername}</dd>
              </div>
            ) : null}
            <div>
              <dt>{copy.generation}</dt>
              <dd dir="ltr">{bot.generation}</dd>
            </div>
            <div>
              <dt>{copy.lastTest}</dt>
              <dd dir="auto">{lastTest}</dd>
            </div>
            <div>
              <dt>{copy.testResult}</dt>
              <dd dir="auto">{testLabel}</dd>
            </div>
          </dl>
          <p className="form-note">{copy.testReadinessNote}</p>
        </div>
      ) : null}

      {!disabled && !approved && !active ? (
        <p className="form-notice">{settingsCopy.linkingUnavailable}</p>
      ) : null}
      {!disabled && (approved || active) ? (
        <>
          {managed && !owner && !active && !polling ? <p className="form-note">{settingsCopy.linkingOwner}</p> : null}
          {managedPanelVisible ? (
            <ManagedBotPanel storeId={storeId} purpose="merchant" csrf={csrf} locale={locale} errors={errors} />
          ) : null}
          {attempt && !managedPanelVisible ? (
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
                    onClick={confirm}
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
              ) : attempt.state === "superseded" ? (
                <p className="form-notice">{copy.superseded}</p>
              ) : null}
              {expires && attempt.state !== "confirmed" ? (
                <p className="form-note">
                  {copy.expires}: <span dir="ltr">{expires}</span>
                </p>
              ) : null}
            </div>
          ) : null}

          {active ? (
            <div className="top-actions notification-actions">
              {bot.botUsername ? <button
                className="button"
                type="button"
                onClick={sendTest}
                disabled={pending !== null}
              >
                {pending === "test" ? copy.testing : copy.test}
              </button> : null}
              {!managed && approved ? <button
                className="button button-secondary"
                type="button"
                onClick={() => setRotateOpen((value) => !value)}
                disabled={pending !== null}
              >
                {copy.rotateTitle}
              </button> : null}
              {(!managed || owner) ? <button
                className="button button-secondary"
                type="button"
                onClick={disconnect}
                disabled={pending !== null}
              >
                {pending === "disconnect" ? copy.disconnecting : copy.disconnect}
              </button> : null}
            </div>
          ) : null}

          {!managed && approved && active && rotateOpen ? (
            <form className="form-card form-card-flat" onSubmit={(event) => startSetup(event, true)} noValidate>
              <h3>{copy.rotateTitle}</h3>
              <p className="muted">{copy.rotateHint}</p>
              <div className="field">
                <label htmlFor="notification-rotate-token">{copy.tokenLabel}</label>
                <input
                  id="notification-rotate-token"
                  type="password"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                  required
                  aria-invalid={tokenMissing ? true : undefined}
                  value={token}
                  onChange={(event) => {
                    setToken(event.target.value);
                    setTokenMissing(false);
                    setRotateKey(newKey());
                  }}
                />
              </div>
              <button className="button" type="submit" disabled={pending !== null}>
                {pending === "rotate" ? copy.rotating : copy.rotate}
              </button>
            </form>
          ) : null}

          {!managed && !active && !attempt ? (
            <form className="form-card form-card-flat" onSubmit={(event) => startSetup(event, false)} noValidate>
              <h3>{copy.setupTitle}</h3>
              <div className="field">
                <label htmlFor="notification-bot-token">{copy.tokenLabel}</label>
                <input
                  id="notification-bot-token"
                  type="password"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                  required
                  aria-invalid={tokenMissing ? true : undefined}
                  value={token}
                  onChange={(event) => {
                    setToken(event.target.value);
                    setTokenMissing(false);
                    setSetupKey(newKey());
                  }}
                />
                <p className="form-note">{copy.tokenHint}</p>
              </div>
              <button className="button" type="submit" disabled={pending !== null}>
                {pending === "setup" ? copy.creating : copy.create}
              </button>
            </form>
          ) : null}

          {!managed && !active &&
          attempt &&
          ["expired", "ambiguous", "superseded"].includes(attempt.state) ? (
            <form className="form-card form-card-flat" onSubmit={(event) => startSetup(event, false)} noValidate>
              <h3>{copy.newAttempt}</h3>
              <div className="field">
                <label htmlFor="notification-bot-token-retry">{copy.tokenLabel}</label>
                <input
                  id="notification-bot-token-retry"
                  type="password"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                  required
                  aria-invalid={tokenMissing ? true : undefined}
                  value={token}
                  onChange={(event) => {
                    setToken(event.target.value);
                    setTokenMissing(false);
                    setSetupKey(newKey());
                  }}
                />
              </div>
              <button className="button" type="submit" disabled={pending !== null}>
                {pending === "setup" ? copy.creating : copy.create}
              </button>
            </form>
          ) : null}
        </>
      ) : null}

      {notice ? <StateMessage kind="success">{notice}</StateMessage> : null}
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}
      {!active && approved ? <p className="form-note">{copy.approvalNote}</p> : null}

      <details className="notification-details">
        <summary>{copy.detailsTitle}</summary>
        <div className="notification-delivery">
          <h3>{copy.deliveryTitle}</h3>
          <p className="muted">{copy.deliveryDescription}</p>
          <dl className="notification-counts">
            {(["pending", "processing", "sent", "unknown", "failed", "superseded", "abandoned"] as const).map(
              (status) => (
                <div key={status}>
                  <dt>{copy.counts[status]}</dt>
                  <dd dir="ltr">{eventCounts[status] ?? 0}</dd>
                </div>
              ),
            )}
            <div>
              <dt>{copy.counts.intents}</dt>
              <dd dir="ltr">
                {(["pending", "sent", "unknown", "failed"] as const)
                  .map((status) => `${copy.counts[status]}: ${overview.intentCounts[status] ?? 0}`)
                  .join(" · ")}
              </dd>
            </div>
          </dl>

          <h3>{copy.eventsTitle}</h3>
          {overview.events.length === 0 ? (
            <p className="muted">{copy.noEvents}</p>
          ) : (
            <ul className="entity-list notification-events">
              {overview.events.map((event) => (
                <li key={event.id}>
                  <div>
                    <span className="entity-title">
                      {copy.eventTypes[event.eventType] ?? event.eventType}
                    </span>
                    <span className="muted" dir="auto">
                      {copy.orderLabel}: <span dir="ltr">{event.orderNumber ?? event.aggregateId}</span>
                      {" · "}
                      {copy.attemptsLabel}: <span dir="ltr">{event.attempts}</span>
                      {" · "}
                      {eventStatusLabels[event.status] ?? event.status}
                    </span>
                    {event.nextAttemptAt ? (
                      <span className="muted" dir="auto">
                        {copy.nextAttemptLabel}:{" "}
                        <span dir="ltr">
                          {new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
                            dateStyle: "short",
                            timeStyle: "short",
                          }).format(new Date(event.nextAttemptAt))}
                        </span>
                      </span>
                    ) : null}
                    {event.lastErrorCode ? (
                      <span className="muted" dir="ltr">
                        {copy.errorLabel}: {event.lastErrorCode}
                      </span>
                    ) : null}
                  </div>
                  {recoverable.has(event.status) && !disabled ? (
                    <button
                      className="button button-secondary"
                      type="button"
                      onClick={() => recover(event.id)}
                      disabled={pending !== null}
                    >
                      {pending === `recover:${event.id}` ? copy.recovering : copy.recover}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </section>
  );
}
