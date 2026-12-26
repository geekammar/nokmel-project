"use client";

import { ManagedBotPanel } from "./managed-bot-panel";
import { openTelegramBot } from "./telegram-bot-link";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { getJson, postJson } from "./api";
import { errorMessage } from "./error-message";
import { StateMessage } from "./state-message";
import type {
  AssistantConnectionStage,
  AssistantConnectionState,
  AssistantOperationalStatus,
  NotificationsCopy,
} from "@/i18n/notifications";
import { myStoreCopy } from "@/i18n/my-store";

type AttemptState =
  | "awaiting_telegram"
  | "candidate_recorded"
  | "confirmed"
  | "expired"
  | "ambiguous"
  | "superseded";

type ConversationEndpointStatus =
  | "ready"
  | "disabled"
  | "not_configured"
  | "inactive"
  | "revoked"
  | "stale"
  | "unpaired"
  | "untested"
  | "fallback_off"
  | "unavailable";

type AssistantReadiness = {
  state: AssistantConnectionState;
  connection: {
    state: AssistantConnectionStage;
    managed: boolean;
  };
  testEvidence: {
    outcome: "none" | "current" | "stale" | "failed" | "unknown";
    testedAt: string | Date | null;
    currentTestedAt: string | Date | null;
    errorCode: string | null;
  };
  operational: {
    eligible: boolean;
    status: AssistantOperationalStatus;
    reason:
      | "not_configured"
      | "linking"
      | "revoked"
      | "store_suspended"
      | "recipient_unverified"
      | "test_required"
      | "target_inactive"
      | null;
  };
  deliveryHealth: {
    pending: number;
    processing: number;
    sent: number;
    unknown: number;
    failed: number;
    superseded: number;
    abandoned: number;
    degraded: boolean;
  };
  conversations: {
    applicable: boolean;
    featureEnabled: boolean;
    primary: "notification_bot" | "store_bot" | "dashboard" | null;
    notificationBotStatus: ConversationEndpointStatus | null;
    storeBotStatus: ConversationEndpointStatus | null;
    notificationBotReuseAvailable: boolean;
    storeBotReuseAvailable: boolean;
    storeBotFallbackEnabled: boolean;
    merchantRelayDisabled: boolean;
  };
};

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
  readiness: AssistantReadiness;
};

type PendingAction =
  | "setup"
  | "rotate"
  | "confirm"
  | "test"
  | "disconnect"
  | "conversation_enable"
  | "conversation_test"
  | `recover:${string}`;

// Whether the rendered overview is the currently verified server state.
// "current"  — the displayed evidence came from the last successful read or a
//              server-confirmed mutation result.
// "checking" — a retry read is in flight after verification was lost.
// "stale"    — the last read failed; displayed evidence is historical only.
type ReadState = "current" | "checking" | "stale";

const OVERVIEW_POLL_MS = 4_000;
const OVERVIEW_TIMEOUT_MS = 15_000;

function newKey(): string {
  return crypto.randomUUID();
}

export function NotificationBotPanel({
  storeId,
  locale,
  initialOverview,
  showDeliveryDetails = false,
  conversationSettings,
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
  showDeliveryDetails?: boolean;
  conversationSettings?: ReactNode;
  csrf: string;
  copy: NotificationsCopy;
  errors: Record<string, string>;
  approved: boolean;
  disabled: boolean;
  managed: boolean;
  owner: boolean;
}) {
  const [overview, setOverview] = useState(initialOverview);
  const initialOverviewRef = useRef(initialOverview);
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
  const [conversationConsent, setConversationConsent] = useState(false);
  const [readState, setReadState] = useState<ReadState>("current");
  const [resumeLink, setResumeLink] = useState<{ attemptId: string; url: string } | null>(null);
  const [resumeRetry, setResumeRetry] = useState(0);

  // Unified read coordination. All overview GETs (poll, focus/visibility
  // resume, explicit refresh) run through one single-flight loop so reads
  // never overlap. A monotonically increasing sequence makes the latest read
  // win, and a fence invalidates reads that started before a mutation result
  // or a store change. Every application is also guarded against unmount.
  const mountedRef = useRef(true);
  const storeIdRef = useRef(storeId);
  const fenceRef = useRef(0);
  const readSeqRef = useRef(0);
  const inflightRef = useRef(false);
  const pendingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (storeIdRef.current === storeId) return;
    // A different store: reads issued for the previous one must never apply.
    storeIdRef.current = storeId;
    fenceRef.current += 1;
    readSeqRef.current += 1;
  }, [storeId]);

  const applyReadResult = useCallback(
    (seq: number, fence: number, store: string, next: Overview | null) => {
      if (!mountedRef.current) return;
      if (store !== storeIdRef.current) return;
      if (seq !== readSeqRef.current) return; // a newer read has started
      if (fence !== fenceRef.current) return; // a mutation or store change landed
      if (next?.readiness) {
        setOverview(next);
        setReadState("current");
      } else {
        setReadState("stale");
      }
    },
    [],
  );

  const readOnce = useCallback(async () => {
    const store = storeIdRef.current;
    const seq = ++readSeqRef.current;
    const fence = fenceRef.current;
    let next: Overview | null = null;
    try {
      const payload = await getJson<{ overview: Overview }>(
        `/api/stores/${store}/notifications`,
        { timeoutMs: OVERVIEW_TIMEOUT_MS },
      );
      next = payload.overview;
    } catch {
      // A failed read marks the displayed evidence as unverified below.
    }
    applyReadResult(seq, fence, store, next);
  }, [applyReadResult]);

  const scheduleRead = useCallback(() => {
    if (!mountedRef.current) return;
    if (inflightRef.current) {
      // Coalesce: one more read runs after the in-flight one completes.
      pendingRef.current = true;
      return;
    }
    inflightRef.current = true;
    void (async () => {
      try {
        while (mountedRef.current) {
          pendingRef.current = false;
          await readOnce();
          if (!pendingRef.current) break;
        }
      } finally {
        inflightRef.current = false;
      }
    })();
  }, [readOnce]);

  // The additional conversation settings refresh the server page after a write.
  // Re-read the assistant projection instead of retaining the old destination.
  useEffect(() => {
    if (initialOverviewRef.current === initialOverview) return;
    initialOverviewRef.current = initialOverview;
    fenceRef.current += 1;
    scheduleRead();
  }, [initialOverview, scheduleRead]);

  const bot = overview.bot;
  const settingsCopy = myStoreCopy[locale];
  const attempt = overview.attempt;
  const readiness = overview.readiness;
  const active = bot?.status === "active";
  const polling =
    attempt?.state === "awaiting_telegram" || attempt?.state === "candidate_recorded";
  const testOutcome = readiness.testEvidence.outcome;
  const eventCounts = overview.eventCounts;
  const attemptProblem = attempt?.state === "expired"
    ? copy.expired
    : attempt?.state === "ambiguous"
      ? copy.ambiguous
      : attempt?.state === "superseded"
        ? copy.superseded
        : null;
  const connectionState = readiness.state;
  // Recorded evidence is informational, never a delivery guarantee: no state
  // renders as a success confirmation.
  const stateMessage = connectionState === "attention" || connectionState === "revoked"
    ? "warning" as const
    : "info" as const;
  const stateDetail = connectionState === "attention"
    ? attemptProblem ?? (readiness.operational.reason === "target_inactive"
      ? copy.statusNoTarget
      : readiness.operational.reason === "store_suspended"
        ? copy.readOnly
        : testOutcome === "stale"
          ? copy.testResultStale
          : testOutcome === "unknown"
            ? copy.testResultUnknown
            : testOutcome === "failed"
              ? copy.testResultFailed
              : readiness.operational.reason === "recipient_unverified"
                ? copy.operationalRecipientUnverified
                : readiness.deliveryHealth.degraded
                  ? copy.statusAttention
                  : copy.stateHelp.attention)
    : copy.stateHelp[connectionState];

  // State-dependent actions never run from unverified evidence.
  const actionsBlocked = readState !== "current";

  // Poll while an attempt awaits Telegram. Never overlaps; a burst of events
  // collapses into one extra read.
  useEffect(() => {
    if (!polling || disabled || !approved) return;
    const timer = window.setInterval(() => {
      scheduleRead();
    }, OVERVIEW_POLL_MS);
    return () => window.clearInterval(timer);
  }, [polling, disabled, approved, scheduleRead]);

  // Returning from Telegram, another tab or a reload reads the same server
  // status. This never starts, renews or replaces an attempt.
  useEffect(() => {
    if (disabled || !approved) return;
    const resume = () => {
      if (document.visibilityState !== "visible") return;
      scheduleRead();
    };
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [disabled, approved, scheduleRead]);

  function fail(caught: unknown) {
    setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
  }

  // A mutation result invalidates older reads. A complete overview is still
  // required before the panel can present current evidence or enable actions.
  function applyMutationResult(partial?: Pick<Overview, "bot" | "attempt">) {
    fenceRef.current += 1;
    setReadState("checking");
    if (partial) setOverview((current) => ({ ...current, ...partial }));
  }

  function retryRead() {
    if (readState === "checking") return;
    setReadState("checking");
    scheduleRead();
  }

  async function startSetup(event: FormEvent<HTMLFormElement>, rotate: boolean) {
    event.preventDefault();
    if (disabled || pending || actionsBlocked) return;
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
      applyMutationResult({ bot: result.status.bot, attempt: result.status.attempt });
      setToken("");
      setRotateOpen(false);
      if (rotate) setRotateKey(newKey());
      else setSetupKey(newKey());
      scheduleRead();
    } catch (caught) {
      fenceRef.current += 1;
      setReadState("stale");
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  // Fetch only the authorized pending challenge; no provisioning, no storage.
  // Keeping it in memory makes the actual click a synchronous Android intent.
  const resumableId = owner && managed && approved && !disabled && !actionsBlocked &&
    attempt?.state === "awaiting_telegram" ? attempt.id : null;
  useEffect(() => {
    if (!resumableId) return;
    let disposed = false;
    void postJson<{ deepLink: string | null }>(
      `/api/stores/${storeId}/managed-bots/merchant`,
      { action: "resume", attemptId: resumableId }, { csrf },
    ).then((result) => {
      if (!disposed && result.deepLink) setResumeLink({ attemptId: resumableId, url: result.deepLink });
    }).catch(() => {
      if (!disposed) setResumeLink(null);
    });
    return () => { disposed = true; };
  }, [resumableId, storeId, csrf, resumeRetry]);

  async function confirm() {
    if (!attempt || !bot || pending || actionsBlocked) return;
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
      applyMutationResult({ bot: result.status.bot, attempt: result.status.attempt });
      setConfirmKey(newKey());
      scheduleRead();
    } catch (caught) {
      fenceRef.current += 1;
      setReadState("stale");
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  async function sendTest() {
    if (disabled || pending || actionsBlocked || !active || !bot.botUsername) return;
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
      applyMutationResult();
      setNotice(
        result.result.status === "sent"
          ? copy.testSent
          : result.result.status === "unknown"
            ? copy.testUnknown
            : copy.testFailed,
      );
      setTestKey(newKey());
      scheduleRead();
    } catch (caught) {
      fenceRef.current += 1;
      setReadState("stale");
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  async function disconnect() {
    if (pending || actionsBlocked || !bot) return;
    setPending("disconnect");
    setError(null);
    setNotice(null);
    try {
      await postJson(
        `/api/stores/${storeId}/notifications/bot/disconnect`,
        { operationKey: disconnectKey },
        { csrf },
      );
      applyMutationResult();
      setDisconnectKey(newKey());
      scheduleRead();
    } catch (caught) {
      fenceRef.current += 1;
      setReadState("stale");
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  async function recover(eventId: string) {
    if (pending || actionsBlocked) return;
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
      applyMutationResult();
      setRecoverKeys((current) => ({ ...current, [eventId]: newKey() }));
      scheduleRead();
    } catch (caught) {
      fenceRef.current += 1;
      setReadState("stale");
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  // Customer conversation consent reuses the authenticated owner proof and the
  // current activation test evidence server-side; the explicit action never
  // starts a new Telegram linking journey on its own.
  async function submitConversationPairing(action: "reuse" | "test") {
    if (disabled || pending || actionsBlocked) return;
    setPending(action === "reuse" ? "conversation_enable" : "conversation_test");
    setError(null);
    setNotice(null);
    try {
      await postJson(
        `/api/stores/${storeId}/conversations/telegram-pairing`,
        {
          action,
          route: "notification_bot",
          consent: action === "reuse" ? true : undefined,
          enableStoreBotFallback: false,
        },
        { csrf },
      );
      setConversationConsent(false);
      setNotice(action === "reuse" ? copy.conversationsEnabledNote : copy.testSent);
      applyMutationResult();
      scheduleRead();
    } catch {
      fenceRef.current += 1;
      setReadState("stale");
      setError(copy.conversationsFailed);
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
  const lastTest = readiness.testEvidence.testedAt
    ? new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date(readiness.testEvidence.testedAt))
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
  const conversationsApplicable = readiness.conversations.applicable;
  const assistantConversationStatus = readiness.conversations.notificationBotStatus;
  const conversationPrimary = readiness.conversations.primary ?? "dashboard";
  const conversationEnableable = conversationsApplicable && !disabled && !actionsBlocked &&
    assistantConversationStatus !== null &&
    readiness.conversations.notificationBotReuseAvailable &&
    (assistantConversationStatus === "unpaired" || assistantConversationStatus === "stale" ||
      assistantConversationStatus === "revoked");
  const conversationUntested = conversationsApplicable && assistantConversationStatus === "untested";
  const conversationHint = assistantConversationStatus &&
    assistantConversationStatus in copy.conversationsHints
    ? copy.conversationsHints[assistantConversationStatus as keyof typeof copy.conversationsHints]
    : "";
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
      <h2 id="notifications-title">{copy.assistantLabel}</h2>
      <p className="muted">{copy.description}</p>
      {!active ? <p className="form-note">{copy.optionalNote}</p> : null}

      {disabled ? <p className="form-notice">{copy.readOnly}</p> : null}

      <div className="channel-state">
        {readState === "current" ? (
          <StateMessage kind={stateMessage}>
            <strong>{copy.states[connectionState]}</strong>
            {connectionState === "attention" || connectionState === "revoked" || connectionState === "ready" || connectionState === "connected_untested" ? <span> — {stateDetail}</span> : null}
          </StateMessage>
        ) : (
          <StateMessage kind={readState === "stale" ? "warning" : "info"}>
            <strong>{readState === "stale" ? copy.verifyUnavailable : copy.verifyChecking}</strong>
            {" — "}
            {readState === "stale" ? copy.verifyUnavailableDetail : copy.verifyCheckingDetail}
          </StateMessage>
        )}
        {readState !== "current" ? (
          <p className="inline-action">
            <button
              type="button"
              className="button button-secondary"
              onClick={retryRead}
              disabled={readState === "checking"}
              aria-busy={readState === "checking" ? true : undefined}
            >
              {readState === "checking" ? copy.retrying : copy.retry}
            </button>
          </p>
        ) : null}
      </div>

      {active && bot.botUsername ? (
        <p className="assistant-identity" dir="ltr">@{bot.botUsername}</p>
      ) : null}

      {!disabled && !approved && !active ? (
        <p className="form-notice">{settingsCopy.linkingUnavailable}</p>
      ) : null}
      {!disabled && (approved || active) ? (
        <>
          {managed && !owner && !active && !polling ? <p className="form-note">{settingsCopy.linkingOwner}</p> : null}
          {managedPanelVisible && !actionsBlocked ? (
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
                    disabled={pending !== null || actionsBlocked}
                  >
                    {pending === "confirm" ? copy.confirming : copy.confirm}
                  </button>
                </>
              ) : attempt.state === "awaiting_telegram" ? (
                <>
                  <p className="form-notice">{copy.waiting}</p>
                  {managed && owner ? (
                    resumeLink && resumeLink.attemptId === resumableId ? (
                      <button type="button" className="button" onClick={() => openTelegramBot(resumeLink.url)} disabled={pending !== null || actionsBlocked}>
                        {copy.openTelegram}
                      </button>
                    ) : (
                      <button type="button" className="button button-secondary" onClick={() => setResumeRetry((value) => value + 1)} disabled={pending !== null || actionsBlocked}>
                        {copy.retry}
                      </button>
                    )
                  ) : attempt.deepLink ? (
                    <a
                      className="button"
                      href={attempt.deepLink}
                      rel="noreferrer"
                      onClick={(event) => { event.preventDefault(); if (attempt.deepLink) openTelegramBot(attempt.deepLink); }}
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
              {!actionsBlocked && bot.botUsername && /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(bot.botUsername) ? (
                <a className="button" href={`https://t.me/${bot.botUsername}`} rel="noreferrer"
                  onClick={(event) => { if (openTelegramBot(event.currentTarget.href)) event.preventDefault(); }}>
                  {locale === "ar" ? "فتح مساعدي في تيليجرام" : "Open my assistant in Telegram"}
                </a>
              ) : null}
              {bot.botUsername ? <button
                className="button button-secondary"
                type="button"
                onClick={sendTest}
                disabled={pending !== null || actionsBlocked}
              >
                {pending === "test" ? copy.testing : copy.test}
              </button> : null}
              {!managed && approved ? <button
                className="button button-secondary"
                type="button"
                onClick={() => setRotateOpen((value) => !value)}
                disabled={pending !== null || actionsBlocked}
              >
                {copy.rotateTitle}
              </button> : null}
              {(!managed || owner) ? <button
                className="button button-secondary"
                type="button"
                onClick={disconnect}
                disabled={pending !== null || actionsBlocked}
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
              <button className="button" type="submit" disabled={pending !== null || actionsBlocked}>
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
              <button className="button" type="submit" disabled={pending !== null || actionsBlocked}>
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
              <button className="button" type="submit" disabled={pending !== null || actionsBlocked}>
                {pending === "setup" ? copy.creating : copy.create}
              </button>
            </form>
          ) : null}
        </>
      ) : null}

      {conversationsApplicable ? (
        <div className="assistant-conversations workspace-stack">
          <p className="form-note" role="status">
            <strong>{copy.conversationsDestination}:</strong> {copy.conversationsPrimary[conversationPrimary]}
            {assistantConversationStatus ? ` — ${copy.conversationsAssistantLabel}: ${copy.conversationsEndpoint[assistantConversationStatus]}` : ""}
          </p>
          {!active ? null : assistantConversationStatus === "ready" ? (
            <p className="form-notice" role="status">{copy.conversationsEnabledNote}</p>
          ) : (
            <>
              <p className="form-note">
                {bot?.status === "active" && assistantConversationStatus !== "not_configured" &&
                assistantConversationStatus !== "inactive" && assistantConversationStatus !== "disabled"
                  ? `${copy.conversationsNotifyOnly} `
                  : ""}
                {conversationHint}
              </p>
              {conversationEnableable ? (
                <div className="workspace-stack">
                  <label className="check-field">
                    <input type="checkbox" checked={conversationConsent} disabled={pending !== null || actionsBlocked}
                      onChange={(event) => setConversationConsent(event.target.checked)} /> {copy.conversationsConsent}
                  </label>
                  <div className="inline-action">
                    <button type="button" className="button"
                      disabled={!conversationConsent || pending !== null || actionsBlocked}
                      onClick={() => void submitConversationPairing("reuse")}>
                      {pending === "conversation_enable" ? copy.conversationsEnabling : copy.conversationsEnable}
                    </button>
                  </div>
                </div>
              ) : null}
              {conversationUntested ? (
                <div className="workspace-stack">
                  <p className="form-note">{copy.conversationsUntestedNote}</p>
                  <div className="inline-action">
                    <button type="button" className="button button-secondary"
                      disabled={pending !== null || actionsBlocked}
                      onClick={() => void submitConversationPairing("test")}>
                      {pending === "conversation_test" ? copy.conversationsTesting : copy.conversationsTest}
                    </button>
                  </div>
                </div>
              ) : null}
              {assistantConversationStatus === "unpaired" && !conversationEnableable ? (
                <a className="text-link" href="#conversation-pairing">{copy.conversationsPairHint}</a>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {notice ? <StateMessage kind="success">{notice}</StateMessage> : null}
      {error ? <StateMessage kind="error">{error}</StateMessage> : null}

      {conversationSettings}
      <details className="notification-details" open={showDeliveryDetails || undefined}>
        <summary>{copy.detailsTitle}</summary>
        <p className="form-note">{copy.dashboardNote}</p>
      {bot && bot.status !== "revoked" ? (
        <div className="channel-state">
          <dl className="detail-list">
            <div>
              <dt>{copy.connectionLabel}</dt>
              <dd dir="auto">{copy.connectionStates[readiness.connection.state]}</dd>
            </div>
            <div>
              <dt>{copy.operationalLabel}</dt>
              <dd dir="auto">{copy.operationalStatuses[readiness.operational.status]}</dd>
            </div>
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
            <div>
              <dt>{copy.healthLabel}</dt>
              <dd dir="auto">
                {readiness.deliveryHealth.degraded ? copy.healthDegraded : readiness.deliveryHealth.sent === 0 ? copy.healthNoEvidence : copy.healthHealthy}
              </dd>
            </div>
          </dl>
          <p className="form-note">{copy.testReadinessNote}</p>
        </div>
      ) : (
        <div className="channel-state">
          <dl className="detail-list">
            <div>
              <dt>{copy.connectionLabel}</dt>
              <dd dir="auto">{copy.connectionStates[readiness.connection.state]}</dd>
            </div>
            <div>
              <dt>{copy.operationalLabel}</dt>
              <dd dir="auto">{copy.operationalStatuses[readiness.operational.status]}</dd>
            </div>
            <div>
              <dt>{copy.healthLabel}</dt>
              <dd dir="auto">
                {readiness.deliveryHealth.degraded ? copy.healthDegraded : readiness.deliveryHealth.sent === 0 ? copy.healthNoEvidence : copy.healthHealthy}
              </dd>
            </div>
          </dl>
        </div>
      )}


        <div className="notification-delivery">
          <h3 id="notification-delivery-status">{copy.deliveryTitle}</h3>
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
                    <div>
                      {event.status === "unknown" ? (
                        <p className="form-note">{copy.recoverUnknownWarning}</p>
                      ) : null}
                      <button
                        className="button button-secondary"
                        type="button"
                        onClick={() => recover(event.id)}
                        disabled={pending !== null || actionsBlocked}
                      >
                        {pending === `recover:${event.id}` ? copy.recovering : copy.recover}
                      </button>
                    </div>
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
