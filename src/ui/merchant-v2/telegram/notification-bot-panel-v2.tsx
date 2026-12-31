"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import { myStoreCopy } from "@/i18n/my-store";
import type { NotificationsCopy } from "@/i18n/notifications";
import {
  ApiClientError,
  clearUncertainOperation,
  getJson,
  postJson,
  setUncertainOperation,
} from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { useMerchantOnline } from "@/ui/merchant-online";
import { openTelegramBot } from "@/ui/telegram-bot-link";
import {
  MerchantBottomSheet,
  MerchantButton,
  MerchantIcon,
  MerchantNotice,
  MerchantStatusBadge,
} from "../index";
import { ManagedBotPanelV2 } from "./managed-bot-panel-v2";
import { classifyTelegramErrorCode, type SheetOutcome } from "./recovery";
import type { AssistantOverviewDto } from "./types";
import styles from "./telegram.module.css";

type PendingAction =
  | "setup"
  | "rotate"
  | "confirm"
  | "test"
  | "disconnect"
  | "check_sheet"
  | `recover:${string}`;

type ReadState = "current" | "checking" | "stale";

type DisconnectIntent = { botId: string; generation: number; status: "active" | "linking" | "revoked" };
type RotateIntent = { botId: string; generation: number; attemptId: string | null };
type RecoverIntent = {
  eventId: string;
  targetId: string;
  targetGeneration: number;
};

const OVERVIEW_POLL_MS = 4_000;
const OVERVIEW_TIMEOUT_MS = 15_000;

function newKey(): string {
  return crypto.randomUUID();
}

/**
 * M79 / M80 / M82 — Merchant Assistant panel (independent from Store Bot).
 * - Keeps exact server readiness truth (`state-message-info` / `state-message-warning`, never success green).
 * - Syncs live overview & readState to M73 Hub without page reloads or clobbering drafts/keys.
 * - Offline blocks all mutations via `useMerchantOnline()`; reconnect triggers read-only GET only.
 * - In-sheet read-only `Check status now` inside Disconnect, Rotate, and Unknown Recovery Sheets
 *   verifies intent before allowing replay with the exact same `operationKey`.
 * - Enforces M82 `hasActiveTarget` recovery eligibility matching `recoverNotificationEvent`.
 */
export function NotificationBotPanelV2({
  storeId,
  locale,
  initialOverview,
  refreshNonce = 0,
  showDeliveryDetails = false,
  conversationSettings,
  csrf,
  copy,
  v2Copy,
  errors,
  approved,
  disabled,
  managed,
  manualSetupAllowed,
  owner,
  disconnectAllowed,
  onOverviewChange,
  onReadStateChange,
}: {
  storeId: string;
  locale: Locale;
  initialOverview: AssistantOverviewDto;
  refreshNonce?: number;
  showDeliveryDetails?: boolean;
  conversationSettings?: ReactNode;
  csrf: string;
  copy: NotificationsCopy;
  v2Copy: MerchantV2TelegramCopy;
  errors: Record<string, string>;
  approved: boolean;
  disabled: boolean;
  managed: boolean;
  manualSetupAllowed: boolean;
  owner: boolean;
  disconnectAllowed: boolean;
  onOverviewChange?: (overview: AssistantOverviewDto) => void;
  onReadStateChange?: (state: ReadState) => void;
}) {
  const online = useMerchantOnline();
  const [overview, setOverview] = useState(initialOverview);
  const initialOverviewRef = useRef(initialOverview);
  const lastRefreshNonceRef = useRef(refreshNonce);
  const prevOnlineRef = useRef(online);

  const [token, setToken] = useState("");
  const [setupUncertain, setSetupUncertain] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tokenMissing, setTokenMissing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Sheet open & recovery outcome states
  const [rotateOpen, setRotateOpen] = useState(false);
  const [rotateOutcome, setRotateOutcome] = useState<SheetOutcome | null>(null);
  const [rotateVerifiedRetry, setRotateVerifiedRetry] = useState(false);

  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnectOutcome, setDisconnectOutcome] = useState<SheetOutcome | null>(null);
  const [disconnectVerifiedRetry, setDisconnectVerifiedRetry] = useState(false);

  const [unknownRecoverEvent, setUnknownRecoverEvent] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const [unknownRecoverOutcome, setUnknownRecoverOutcome] = useState<SheetOutcome | null>(null);
  const [unknownRecoverVerifiedRetry, setUnknownRecoverVerifiedRetry] = useState(false);

  const [readState, setReadState] = useState<ReadState>("current");
  const [resumeLink, setResumeLink] = useState<{ attemptId: string; url: string } | null>(null);
  const [resumeRetry, setResumeRetry] = useState(0);

  // Preserve operation keys across uncertain retries; rotate only after confirmed success.
  const setupKeyRef = useRef<string>(newKey());
  const rotateKeyRef = useRef<string>(newKey());
  const confirmKeyRef = useRef<{ attemptId: string; key: string }>({
    attemptId: initialOverview.attempt?.id ?? "",
    key: newKey(),
  });
  const testKeyRef = useRef<string>(newKey());
  const disconnectKeyRef = useRef<string>(newKey());
  const recoverKeysRef = useRef<Record<string, string>>({});

  // Captured intents for in-sheet recovery verification
  const disconnectIntentRef = useRef<DisconnectIntent | null>(null);
  const rotateIntentRef = useRef<RotateIntent | null>(null);
  const recoverIntentRef = useRef<RecoverIntent | null>(null);

  const mountedRef = useRef(true);
  const busyRef = useRef(false);
  const storeIdRef = useRef(storeId);
  const fenceRef = useRef(0);
  const readSeqRef = useRef(0);
  const inflightRef = useRef(false);
  const pendingRef = useRef(false);
  const onOverviewChangeRef = useRef(onOverviewChange);
  const onReadStateChangeRef = useRef(onReadStateChange);

  useEffect(() => {
    onOverviewChangeRef.current = onOverviewChange;
  }, [onOverviewChange]);
  useEffect(() => {
    onReadStateChangeRef.current = onReadStateChange;
  }, [onReadStateChange]);

  const setSyncedReadState = useCallback((next: ReadState) => {
    setReadState(next);
    onReadStateChangeRef.current?.(next);
  }, []);

  const setSyncedOverview = useCallback((next: AssistantOverviewDto) => {
    setOverview(next);
    onOverviewChangeRef.current?.(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Intentionally do NOT clear telegram-assistant hold on unmount;
      // preserve across same-store SPA navigation.
    };
  }, [storeId]);

  useEffect(() => {
    const hasUncertain =
      setupUncertain ||
      disconnectOutcome?.kind === "uncertain" ||
      rotateOutcome?.kind === "uncertain" ||
      unknownRecoverOutcome?.kind === "uncertain";
    const holdId = `telegram-assistant:${storeId}`;
    if (hasUncertain) {
      setUncertainOperation({ id: holdId, scope: storeId, domain: "telegram" });
    }
    // Intentionally do NOT blindly clear on mount/unmount: holds are cleared
    // strictly on confirmed outcome, verified status read, or explicit abandon.
  }, [
    disconnectOutcome?.kind,
    rotateOutcome?.kind,
    setupUncertain,
    storeId,
    unknownRecoverOutcome?.kind,
  ]);

  useEffect(() => {
    if (storeIdRef.current === storeId) return;
    storeIdRef.current = storeId;
    fenceRef.current += 1;
    readSeqRef.current += 1;
  }, [storeId]);

  const applyReadResult = useCallback(
    (seq: number, fence: number, store: string, next: AssistantOverviewDto | null) => {
      if (!mountedRef.current) return;
      if (store !== storeIdRef.current) return;
      if (seq !== readSeqRef.current) return;
      if (fence !== fenceRef.current) return;
      if (next?.readiness) {
        setSyncedOverview(next);
        setSyncedReadState("current");
      } else {
        setSyncedReadState("stale");
      }
    },
    [setSyncedOverview, setSyncedReadState],
  );

  const readOnce = useCallback(async () => {
    const store = storeIdRef.current;
    const seq = ++readSeqRef.current;
    const fence = fenceRef.current;
    let next: AssistantOverviewDto | null = null;
    try {
      const payload = await getJson<{ overview: AssistantOverviewDto }>(
        `/api/stores/${store}/notifications`,
        { timeoutMs: OVERVIEW_TIMEOUT_MS },
      );
      next = payload.overview;
    } catch {
      // Failed read marks displayed evidence as historical only.
    }
    applyReadResult(seq, fence, store, next);
  }, [applyReadResult]);

  const scheduleRead = useCallback(() => {
    if (!mountedRef.current) return;
    if (inflightRef.current) {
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

  useEffect(() => {
    if (initialOverviewRef.current === initialOverview) return;
    initialOverviewRef.current = initialOverview;
    fenceRef.current += 1;
    scheduleRead();
  }, [initialOverview, scheduleRead]);

  // Read-only overview refresh triggered by ConversationPairingV2 (zero page reload).
  useEffect(() => {
    if (lastRefreshNonceRef.current === refreshNonce) return;
    lastRefreshNonceRef.current = refreshNonce;
    fenceRef.current += 1;
    scheduleRead();
  }, [refreshNonce, scheduleRead]);

  // On reconnect: trigger read-only overview refresh, NEVER auto-mutate.
  useEffect(() => {
    if (!prevOnlineRef.current && online) {
      scheduleRead();
    }
    prevOnlineRef.current = online;
  }, [online, scheduleRead]);

  const bot = overview.bot;
  const settingsCopy = myStoreCopy[locale];
  const attempt = overview.attempt;
  const readiness = overview.readiness;
  const active = bot?.status === "active";
  const hasActiveTarget = Boolean(overview.target?.active);
  const polling =
    attempt?.state === "awaiting_telegram" || attempt?.state === "candidate_recorded";
  const testOutcome = readiness.testEvidence.outcome;
  const eventCounts = overview.eventCounts;
  const attemptProblem =
    attempt?.state === "expired"
      ? copy.expired
      : attempt?.state === "ambiguous"
        ? copy.ambiguous
        : attempt?.state === "superseded"
          ? copy.superseded
          : null;
  const connectionState = readiness.state;
  const stateMessage =
    connectionState === "attention" || connectionState === "revoked"
      ? ("warning" as const)
      : ("info" as const);
  const stateDetail =
    connectionState === "attention"
      ? attemptProblem ??
        (readiness.operational.reason === "target_inactive"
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

  const actionsBlocked = readState !== "current";
  const anySheetOpen = disconnectOpen || rotateOpen || unknownRecoverEvent !== null;

  useEffect(() => {
    if (!polling || disabled || !approved || anySheetOpen) return;
    const timer = window.setInterval(() => {
      if (navigator.onLine) scheduleRead();
    }, OVERVIEW_POLL_MS);
    return () => window.clearInterval(timer);
  }, [polling, disabled, approved, anySheetOpen, scheduleRead]);

  useEffect(() => {
    if (disabled || !approved) return;
    const resume = () => {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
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

  function applyMutationResult(partial?: Pick<AssistantOverviewDto, "bot" | "attempt">) {
    fenceRef.current += 1;
    setSyncedReadState("checking");
    if (partial) {
      setOverview((current) => {
        const next = { ...current, ...partial };
        onOverviewChangeRef.current?.(next);
        return next;
      });
    }
  }

  function retryRead() {
    if (!online || readState === "checking") return;
    setSyncedReadState("checking");
    scheduleRead();
  }

  // Dedicated read-only GET /notifications check executed directly inside open Sheets.
  // Never issues any POST mutation.
  async function fetchFreshOverviewInSheet(): Promise<AssistantOverviewDto | null> {
    if (!online || busyRef.current) return null;
    busyRef.current = true;
    const fence = ++fenceRef.current;
    const seq = ++readSeqRef.current;
    setPending("check_sheet");
    setSyncedReadState("checking");
    try {
      const payload = await getJson<{ overview: AssistantOverviewDto }>(
        `/api/stores/${storeId}/notifications`,
        { timeoutMs: OVERVIEW_TIMEOUT_MS },
      );
      if (!mountedRef.current || fence !== fenceRef.current || seq !== readSeqRef.current) return null;
      setSyncedOverview(payload.overview);
      setSyncedReadState("current");
      return payload.overview;
    } catch {
      if (mountedRef.current && fence === fenceRef.current) {
        setSyncedReadState("stale");
      }
      return null;
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setPending(null);
    }
  }

  async function checkDisconnectInSheet() {
    const fresh = await fetchFreshOverviewInSheet();
    if (!fresh) {
      setDisconnectVerifiedRetry(false);
      setDisconnectOutcome({ kind: "uncertain", message: copy.verifyUnavailableDetail });
      return;
    }
    const intent = disconnectIntentRef.current;
    if (!fresh.bot || fresh.bot.status === "revoked") {
      disconnectKeyRef.current = newKey();
      setDisconnectVerifiedRetry(false);
      setDisconnectOutcome({ kind: "completed", message: v2Copy.completedAssistantDisconnected });
      setNotice(v2Copy.assistantDisconnectedNote);
      return;
    }
    if (!intent || fresh.bot.id !== intent.botId || fresh.bot.generation !== intent.generation || fresh.bot.status !== intent.status) {
      setDisconnectVerifiedRetry(false);
      setDisconnectOutcome({ kind: "changed", message: v2Copy.changedInSheetWarning });
      return;
    }
    setDisconnectVerifiedRetry(true);
    setDisconnectOutcome({ kind: "uncertain", message: v2Copy.retrySameKeyNote });
  }

  async function checkRotateInSheet() {
    const fresh = await fetchFreshOverviewInSheet();
    if (!fresh) {
      setRotateVerifiedRetry(false);
      setRotateOutcome({ kind: "uncertain", message: copy.verifyUnavailableDetail });
      return;
    }
    const intent = rotateIntentRef.current;
    if (!intent || !fresh.bot) {
      setRotateVerifiedRetry(false);
      setRotateOutcome({ kind: "changed", message: v2Copy.changedInSheetWarning });
      return;
    }
    if (
      fresh.bot.generation !== intent.generation ||
      (fresh.attempt?.id ?? null) !== intent.attemptId
    ) {
      rotateKeyRef.current = newKey();
      setToken("");
      setRotateVerifiedRetry(false);
      setRotateOutcome({ kind: "completed", message: v2Copy.completedRotateObserved });
      return;
    }
    setRotateVerifiedRetry(true);
    setRotateOutcome({ kind: "uncertain", message: v2Copy.retrySameKeyNote });
  }

  async function checkRecoverInSheet() {
    const fresh = await fetchFreshOverviewInSheet();
    if (!fresh) {
      setUnknownRecoverVerifiedRetry(false);
      setUnknownRecoverOutcome({ kind: "uncertain", message: copy.verifyUnavailableDetail });
      return;
    }
    const intent = recoverIntentRef.current;
    if (!intent) {
      setUnknownRecoverVerifiedRetry(false);
      setUnknownRecoverOutcome({ kind: "changed", message: v2Copy.changedInSheetWarning });
      return;
    }
    const freshEvent = fresh.events.find((entry) => entry.id === intent.eventId);
    if (!freshEvent) {
      setUnknownRecoverVerifiedRetry(false);
      setUnknownRecoverOutcome({ kind: "changed", message: v2Copy.changedInSheetWarning });
      return;
    }
    if (["pending", "processing", "sent"].includes(freshEvent.status)) {
      delete recoverKeysRef.current[intent.eventId];
      setUnknownRecoverVerifiedRetry(false);
      setUnknownRecoverOutcome({ kind: "completed", message: v2Copy.completedRecoverObserved });
      return;
    }
    if (
      freshEvent.status !== "unknown" ||
      !fresh.target?.active ||
      fresh.target.id !== intent.targetId ||
      fresh.target.generation !== intent.targetGeneration
    ) {
      setUnknownRecoverVerifiedRetry(false);
      setUnknownRecoverOutcome({ kind: "changed", message: v2Copy.changedInSheetWarning });
      return;
    }
    setUnknownRecoverVerifiedRetry(true);
    setUnknownRecoverOutcome({ kind: "uncertain", message: v2Copy.retrySameKeyNote });
  }

  async function startSetup(event: FormEvent<HTMLFormElement>, rotate: boolean) {
    event.preventDefault();
    if (!online || disabled || pending || busyRef.current || !manualSetupAllowed) return;
    if (!rotate && actionsBlocked) return;
    if (rotate && rotateOutcome && !rotateVerifiedRetry) return;
    if (!token.trim()) {
      setTokenMissing(true);
      setNotice(null);
      if (rotate) setRotateOutcome({ kind: "definite", message: copy.tokenRequired });
      else setError(copy.tokenRequired);
      return;
    }
    busyRef.current = true;
    setPending(rotate ? "rotate" : "setup");
    setError(null);
    if (rotate) {
      setRotateOutcome(null);
      setRotateVerifiedRetry(false);
    }
    setNotice(null);
    const operationKey = rotate ? rotateKeyRef.current : setupKeyRef.current;
    try {
      const result = await postJson<{ status: AssistantOverviewDto }>(
        `/api/stores/${storeId}/notifications/bot/setup`,
        {
          botToken: token,
          operationKey,
          rotate,
        },
        {
          csrf,
          uncertainHold: { id: `telegram-assistant:${storeId}`, scope: storeId, domain: "telegram" },
        },
      );
      clearUncertainOperation(`telegram-assistant:${storeId}`);
      applyMutationResult({ bot: result.status.bot, attempt: result.status.attempt });
      setToken("");
      setSetupUncertain(false);
      setRotateOpen(false);
      setRotateOutcome(null);
      rotateIntentRef.current = null;
      if (rotate) rotateKeyRef.current = newKey();
      else setupKeyRef.current = newKey();
      scheduleRead();
    } catch (caught) {
      fenceRef.current += 1;
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      const kind = classifyTelegramErrorCode(code);
      if (kind === "uncertain") setSyncedReadState("stale");
      if (rotate) {
        setRotateOutcome({ kind, message: errorMessage(errors, code) });
      } else {
        setSetupUncertain(kind === "uncertain");
        fail(caught);
      }
    } finally {
      busyRef.current = false;
      setPending(null);
    }
  }

  const resumableId =
    owner &&
    managed &&
    approved &&
    !disabled &&
    !actionsBlocked &&
    attempt?.state === "awaiting_telegram"
      ? attempt.id
      : null;

  useEffect(() => {
    if (!resumableId || !online) return;
    let disposed = false;
    void postJson<{ deepLink: string | null }>(
      `/api/stores/${storeId}/managed-bots/merchant`,
      { action: "resume", attemptId: resumableId },
      { csrf },
    )
      .then((result) => {
        if (!disposed && result.deepLink) setResumeLink({ attemptId: resumableId, url: result.deepLink });
      })
      .catch(() => {
        if (!disposed) setResumeLink(null);
      });
    return () => {
      disposed = true;
    };
  }, [resumableId, storeId, csrf, resumeRetry, online]);

  async function confirm() {
    if (!online || !attempt || !bot || pending || busyRef.current || actionsBlocked) return;
    busyRef.current = true;
    setPending("confirm");
    setError(null);
    setNotice(null);
    if (confirmKeyRef.current.attemptId !== attempt.id) {
      confirmKeyRef.current = { attemptId: attempt.id, key: newKey() };
    }
    const operationKey = confirmKeyRef.current.key;
    try {
      const result = await postJson<{ status: AssistantOverviewDto }>(
        `/api/stores/${storeId}/notifications/bot/confirm`,
        {
          botId: bot.id,
          attemptId: attempt.id,
          operationKey,
        },
        {
          csrf,
          uncertainHold: { id: `telegram-assistant:${storeId}:confirm`, scope: storeId, domain: "telegram" },
        },
      );
      clearUncertainOperation(`telegram-assistant:${storeId}:confirm`);
      applyMutationResult({ bot: result.status.bot, attempt: result.status.attempt });
      confirmKeyRef.current = { attemptId: "", key: newKey() };
      scheduleRead();
    } catch (caught) {
      fenceRef.current += 1;
      setSyncedReadState("stale");
      fail(caught);
    } finally {
      busyRef.current = false;
      setPending(null);
    }
  }

  async function sendTest() {
    if (!online || disabled || pending || busyRef.current || actionsBlocked || !active || !bot?.botUsername) return;
    busyRef.current = true;
    setPending("test");
    setError(null);
    setNotice(null);
    const operationKey = testKeyRef.current;
    try {
      const result = await postJson<{
        result: { status: "sent" | "failed" | "unknown" };
      }>(
        `/api/stores/${storeId}/notifications/bot/test`,
        { operationKey },
        {
          csrf,
          uncertainHold: { id: `telegram-assistant:${storeId}:test`, scope: storeId, domain: "telegram" },
        },
      );
      if (result.result.status !== "unknown") {
        clearUncertainOperation(`telegram-assistant:${storeId}:test`);
      }
      applyMutationResult();
      setNotice(
        result.result.status === "sent"
          ? copy.testSent
          : result.result.status === "unknown"
            ? copy.testUnknown
            : copy.testFailed,
      );
      testKeyRef.current = newKey();
      scheduleRead();
    } catch (caught) {
      fenceRef.current += 1;
      setSyncedReadState("stale");
      fail(caught);
    } finally {
      busyRef.current = false;
      setPending(null);
    }
  }

  function openDisconnectSheet() {
    if (!bot || !disconnectAllowed || actionsBlocked || !online) return;
    disconnectIntentRef.current = { botId: bot.id, generation: bot.generation, status: bot.status };
    setDisconnectOutcome(null);
    setDisconnectVerifiedRetry(false);
    setDisconnectOpen(true);
  }

  async function performDisconnect() {
    if (!online || pending || busyRef.current || !bot || !disconnectAllowed) return;
    if (disconnectOutcome && !disconnectVerifiedRetry) return;
    if (!disconnectOutcome && actionsBlocked) return;
    busyRef.current = true;
    setPending("disconnect");
    setDisconnectOutcome(null);
    setDisconnectVerifiedRetry(false);
    setError(null);
    setNotice(null);
    const operationKey = disconnectKeyRef.current;
    try {
      if (!disconnectIntentRef.current) return;
      await postJson(
        `/api/stores/${storeId}/notifications/bot/disconnect`,
        { operationKey, ...disconnectIntentRef.current },
        {
          csrf,
          uncertainHold: { id: `telegram-assistant:${storeId}`, scope: storeId, domain: "telegram" },
        },
      );
      clearUncertainOperation(`telegram-assistant:${storeId}`);
      applyMutationResult();
      disconnectKeyRef.current = newKey();
      disconnectIntentRef.current = null;
      setDisconnectOpen(false);
      setNotice(v2Copy.assistantDisconnectedNote);
      scheduleRead();
    } catch (caught) {
      fenceRef.current += 1;
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      const kind = classifyTelegramErrorCode(code);
      if (kind === "uncertain") setSyncedReadState("stale");
      setDisconnectOutcome({ kind, message: errorMessage(errors, code) });
    } finally {
      busyRef.current = false;
      setPending(null);
    }
  }

  async function recover(eventId: string, isUnknownSheet = false) {
    if (!online || pending || busyRef.current) return;
    if (isUnknownSheet && unknownRecoverOutcome && !unknownRecoverVerifiedRetry) return;
    if (!isUnknownSheet && actionsBlocked) return;
    busyRef.current = true;
    setPending(`recover:${eventId}`);
    setError(null);
    setNotice(null);
    if (isUnknownSheet) {
      setUnknownRecoverOutcome(null);
      setUnknownRecoverVerifiedRetry(false);
    }
    const operationKey = (recoverKeysRef.current[eventId] ??= newKey());
    try {
      await postJson(
        `/api/stores/${storeId}/notifications/events/${eventId}/recover`,
        { operationKey },
        {
          csrf,
          uncertainHold: { id: `telegram-assistant:${storeId}:recover:${eventId}`, scope: storeId, domain: "telegram" },
        },
      );
      clearUncertainOperation(`telegram-assistant:${storeId}:recover:${eventId}`);
      applyMutationResult();
      delete recoverKeysRef.current[eventId];
      if (isUnknownSheet) {
        recoverIntentRef.current = null;
        setUnknownRecoverEvent(null);
      }
      scheduleRead();
    } catch (caught) {
      fenceRef.current += 1;
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      const kind = classifyTelegramErrorCode(code);
      if (kind === "uncertain") setSyncedReadState("stale");
      const msg = errorMessage(errors, code);
      if (isUnknownSheet) setUnknownRecoverOutcome({ kind, message: msg });
      else setError(msg);
    } finally {
      busyRef.current = false;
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
  const testLabel =
    testOutcome === "current"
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
  const conversationHint =
    assistantConversationStatus && assistantConversationStatus in copy.conversationsHints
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
  const canDisconnect = disconnectAllowed;
  const showDisconnectBlockedNote = (!managed || owner) && active && !disabled && !disconnectAllowed;
  const canRotateLegacy = !managed && manualSetupAllowed && approved && active;

  const disconnectConfirmDisabled =
    !online ||
    pending !== null ||
    disconnectOutcome?.kind === "completed" ||
    disconnectOutcome?.kind === "changed" ||
    disconnectOutcome?.kind === "definite" ||
    (disconnectOutcome?.kind === "uncertain" && !disconnectVerifiedRetry) ||
    (!disconnectOutcome && actionsBlocked);

  const rotateConfirmDisabled =
    !online ||
    pending !== null ||
    rotateOutcome?.kind === "completed" ||
    rotateOutcome?.kind === "changed" ||
    (rotateOutcome?.kind === "uncertain" && !rotateVerifiedRetry) ||
    (!rotateOutcome && actionsBlocked);

  const unknownConfirmDisabled =
    !online ||
    pending !== null ||
    !unknownRecoverEvent ||
    unknownRecoverOutcome?.kind === "completed" ||
    unknownRecoverOutcome?.kind === "changed" ||
    unknownRecoverOutcome?.kind === "definite" ||
    (unknownRecoverOutcome?.kind === "uncertain" && !unknownRecoverVerifiedRetry) ||
    (!unknownRecoverOutcome && actionsBlocked);

  return (
    <section
      className={`panel notification-panel ${styles.panel}`}
      aria-labelledby="notifications-title"
      data-merchant-v2="m79-assistant-panel"
    >
      <div className={styles.hubCardTop}>
        <h2 id="notifications-title" className={`${styles.panelTitle} ${styles.anchorTarget}`}>
          {copy.assistantLabel}
        </h2>
        {!active ? (
          <MerchantStatusBadge tone="neutral" icon="circle" className={styles.badgeIsolate}>
            {v2Copy.optionalTag}
          </MerchantStatusBadge>
        ) : null}
      </div>

      <p className={`muted ${styles.mutedText}`}>{copy.description}</p>
      {!active ? <p className={`form-note ${styles.mutedText}`}>{copy.optionalNote}</p> : null}

      {disabled ? (
        <MerchantNotice className={`form-notice ${styles.noticeIsolate}`} tone="warning" icon="lock">
          {copy.readOnly}
        </MerchantNotice>
      ) : null}

      {/* First .channel-state contains the single honest readiness notice (never green success). */}
      <div className={`channel-state ${styles.stateStack}`} data-merchant-v2="m80-assistant-state">
        {readState === "current" ? (
          <MerchantNotice
            tone={stateMessage}
            className={`state-message state-message-${stateMessage} ${styles.noticeIsolate}`}
          >
            <strong>{copy.states[connectionState]}</strong>
            {connectionState === "attention" ||
            connectionState === "revoked" ||
            connectionState === "ready" ||
            connectionState === "connected_untested" ? (
              <span> — {stateDetail}</span>
            ) : null}
          </MerchantNotice>
        ) : (
          <MerchantNotice
            tone={readState === "stale" ? "warning" : "info"}
            className={`state-message state-message-${readState === "stale" ? "warning" : "info"} ${styles.noticeIsolate}`}
          >
            <strong>{readState === "stale" ? copy.verifyUnavailable : copy.verifyChecking}</strong>
            {" — "}
            {readState === "stale" ? copy.verifyUnavailableDetail : copy.verifyCheckingDetail}
          </MerchantNotice>
        )}

        {readState !== "current" ? (
          <div className={styles.actionRow}>
            <button
              type="button"
              className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
              onClick={retryRead}
              disabled={!online || readState === "checking"}
              aria-busy={readState === "checking" ? true : undefined}
            >
              <MerchantIcon name="refresh" size={16} />
              <span>{readState === "checking" ? copy.retrying : copy.retry}</span>
            </button>
          </div>
        ) : null}
      </div>

      {active && bot?.botUsername ? (
        <p className={`assistant-identity ${styles.assistantIdentity}`} dir="ltr">
          @{bot.botUsername}
        </p>
      ) : null}

      {!disabled && !approved && !active ? (
        <MerchantNotice className={`form-notice ${styles.noticeIsolate}`} tone="info" icon="lock">
          {settingsCopy.linkingUnavailable}
        </MerchantNotice>
      ) : null}

      {!disabled && (approved || active) ? (
        <>
          {managed && !owner && !active && !polling ? (
            <MerchantNotice className={styles.noticeIsolate} tone="info" icon="lock">
              {settingsCopy.linkingOwner}
            </MerchantNotice>
          ) : null}

          {managedPanelVisible && !actionsBlocked ? (
            <ManagedBotPanelV2
              storeId={storeId}
              purpose="merchant"
              csrf={csrf}
              locale={locale}
              errors={errors}
              v2Copy={v2Copy}
              onAttemptChange={() => scheduleRead()}
            />
          ) : null}

          {attempt && !managedPanelVisible ? (
            <div className={`channel-state ${styles.stateStack}`} data-merchant-v2="m79-assistant-attempt">
              {attempt.state === "candidate_recorded" && attempt.candidate ? (
                <>
                  <h3 className={styles.panelSubTitle}>{copy.candidateTitle}</h3>
                  <p className={`muted ${styles.mutedText}`}>{copy.candidateBody}</p>
                  <p className={styles.assistantIdentity} dir="ltr">
                    {attempt.candidate.username
                      ? `@${attempt.candidate.username}`
                      : copy.candidateWithoutUsername}
                    {attempt.candidate.displayName ? ` — ${attempt.candidate.displayName}` : ""}
                  </p>
                  <div className={styles.actionRow}>
                    <button
                      className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                      type="button"
                      onClick={confirm}
                      disabled={!online || pending !== null || actionsBlocked}
                    >
                      {pending === "confirm" ? copy.confirming : copy.confirm}
                    </button>
                  </div>
                </>
              ) : attempt.state === "awaiting_telegram" ? (
                <>
                  <MerchantNotice className={`form-notice ${styles.noticeIsolate}`} tone="info" icon="clock">
                    {copy.waiting}
                  </MerchantNotice>
                  <div className={styles.actionRow}>
                    {managed && owner ? (
                      resumeLink && resumeLink.attemptId === resumableId ? (
                        <button
                          type="button"
                          className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                          onClick={() => openTelegramBot(resumeLink.url)}
                          disabled={!online || pending !== null || actionsBlocked}
                        >
                          <MerchantIcon name="externalLink" size={16} />
                          <span>{copy.openTelegram}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                          onClick={() => setResumeRetry((value) => value + 1)}
                          disabled={!online || pending !== null || actionsBlocked}
                        >
                          <MerchantIcon name="refresh" size={16} />
                          <span>{copy.retry}</span>
                        </button>
                      )
                    ) : attempt.deepLink ? (
                      <a
                        className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                        href={attempt.deepLink}
                        rel="noreferrer"
                        onClick={(event) => {
                          event.preventDefault();
                          if (attempt.deepLink) openTelegramBot(attempt.deepLink);
                        }}
                      >
                        <MerchantIcon name="externalLink" size={16} />
                        <span>{copy.openTelegram}</span>
                      </a>
                    ) : null}
                  </div>
                </>
              ) : attempt.state === "expired" ? (
                <p className={`form-error ${styles.legacyNoticeOverride}`} data-tone="error">
                  {copy.expired}
                </p>
              ) : attempt.state === "ambiguous" ? (
                <p className={`form-error ${styles.legacyNoticeOverride}`} data-tone="error">
                  {copy.ambiguous}
                </p>
              ) : (
                <p className={`form-notice ${styles.legacyNoticeOverride}`} data-tone="warning">
                  {copy.superseded}
                </p>
              )}

              {expires && attempt.state !== "confirmed" ? (
                <p className={`form-note ${styles.mutedText}`}>
                  {copy.expires}: <span dir="ltr">{expires}</span>
                </p>
              ) : null}
            </div>
          ) : null}

          {bot?.status === "linking" && !managedPanelVisible && canDisconnect ? (
            <div className={styles.actionRow}>
              <button
                className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                type="button"
                onClick={openDisconnectSheet}
                disabled={!online || pending !== null || actionsBlocked}
                data-merchant-v2="m80-cancel-link-trigger"
              >
                {locale === "ar" ? "إلغاء محاولة الربط والبدء من جديد" : "Cancel linking and start over"}
              </button>
            </div>
          ) : null}

          {active ? (
            <div className={styles.stateStack} data-merchant-v2="m80-assistant-actions">
              <div className={styles.hubCardMeta} data-merchant-v2={`m80-test-badge-${testOutcome}`}>
                <MerchantStatusBadge
                  tone={testOutcome === "current" ? "info" : "warning"}
                  icon={testOutcome === "current" ? "checkCircle" : "warning"}
                  className={styles.badgeIsolate}
                >
                  {v2Copy.testEvidenceLabel}: {v2Copy.testEvidenceShort[testOutcome]}
                </MerchantStatusBadge>
              </div>
              <div className={`top-actions notification-actions ${styles.actionRow}`}>
                {!actionsBlocked &&
                bot?.botUsername &&
                /^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(bot.botUsername) ? (
                  <a
                    className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                    href={`https://t.me/${bot.botUsername}`}
                    rel="noreferrer"
                    onClick={(event) => {
                      if (openTelegramBot(event.currentTarget.href)) event.preventDefault();
                    }}
                  >
                    <MerchantIcon name="externalLink" size={16} />
                    <span>{v2Copy.openAssistantInTelegram}</span>
                  </a>
                ) : null}
                {bot?.botUsername ? (
                  <button
                    className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                    type="button"
                    onClick={sendTest}
                    disabled={!online || pending !== null || actionsBlocked}
                  >
                    {pending === "test" ? copy.testing : copy.test}
                  </button>
                ) : null}
                {canRotateLegacy ? (
                  <button
                    className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                    type="button"
                    onClick={() => {
                      if (!bot) return;
                      rotateIntentRef.current = {
                        botId: bot.id,
                        generation: bot.generation,
                        attemptId: attempt?.id ?? null,
                      };
                      setTokenMissing(false);
                      setRotateOutcome(null);
                      setRotateVerifiedRetry(false);
                      setError(null);
                      setRotateOpen(true);
                    }}
                    disabled={!online || pending !== null || actionsBlocked}
                    data-merchant-v2="m80-rotate-trigger"
                  >
                    {copy.rotateTitle}
                  </button>
                ) : null}
                {canDisconnect ? (
                  <button
                    className={`button button-secondary ${styles.actionBtn} ${styles.actionDestructive}`}
                    type="button"
                    onClick={openDisconnectSheet}
                    disabled={!online || pending !== null || actionsBlocked}
                    data-merchant-v2="m80-disconnect-trigger"
                  >
                    <MerchantIcon name="unlink" size={16} />
                    <span>{pending === "disconnect" ? copy.disconnecting : copy.disconnect}</span>
                  </button>
                ) : null}
              </div>
              {showDisconnectBlockedNote ? (
                <p className={styles.mutedText} data-merchant-v2="m80-disconnect-blocked-stage">
                  {v2Copy.disconnectBlockedStage}
                </p>
              ) : null}
            </div>
          ) : null}

          {!managed && manualSetupAllowed && !active && !attempt ? (
            <form
              className={`form-card form-card-flat ${styles.formBlock}`}
              onSubmit={(event) => startSetup(event, false)}
              noValidate
              data-merchant-v2="m78-manual-assistant-form"
            >
              <h3 className={styles.panelSubTitle}>{copy.setupTitle}</h3>
              <div className={`field ${styles.field}`}>
                <label className={styles.fieldLabel} htmlFor="notification-bot-token">
                  {copy.tokenLabel}
                </label>
                <input
                  id="notification-bot-token"
                  className={styles.input}
                  type="password"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                  required
                  disabled={!online || pending === "setup" || setupUncertain}
                  aria-invalid={tokenMissing ? true : undefined}
                  value={token}
                  onChange={(event) => {
                    setToken(event.target.value);
                    setTokenMissing(false);
                    setupKeyRef.current = newKey();
                  }}
                />
                <p className={`form-note ${styles.fieldHint}`}>{copy.tokenHint}</p>
              </div>
              <div className={styles.actionRow}>
                <button
                  className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                  type="submit"
                  disabled={!online || pending !== null || actionsBlocked}
                >
                  {pending === "setup" ? copy.creating : copy.create}
                </button>
                {setupUncertain ? (
                  <button
                    type="button"
                    className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                    disabled={pending !== null}
                    onClick={() => {
                      setToken("");
                      setSetupUncertain(false);
                      setupKeyRef.current = newKey();
                      setError(null);
                    }}
                  >
                    {v2Copy.resetTokenDraft}
                  </button>
                ) : null}
              </div>
            </form>
          ) : !managed && !manualSetupAllowed && !active && !attempt ? (
            <MerchantNotice className={styles.noticeIsolate} tone="info" icon="lock">
              {v2Copy.legacySetupUnavailableNote}
            </MerchantNotice>
          ) : null}

          {!managed &&
          manualSetupAllowed &&
          !active &&
          attempt &&
          ["expired", "ambiguous", "superseded"].includes(attempt.state) ? (
            <form
              className={`form-card form-card-flat ${styles.formBlock}`}
              onSubmit={(event) => startSetup(event, false)}
              noValidate
            >
              <h3 className={styles.panelSubTitle}>{copy.newAttempt}</h3>
              <div className={`field ${styles.field}`}>
                <label className={styles.fieldLabel} htmlFor="notification-bot-token-retry">
                  {copy.tokenLabel}
                </label>
                <input
                  id="notification-bot-token-retry"
                  className={styles.input}
                  type="password"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                  required
                  disabled={!online || pending === "setup" || setupUncertain}
                  aria-invalid={tokenMissing ? true : undefined}
                  value={token}
                  onChange={(event) => {
                    setToken(event.target.value);
                    setTokenMissing(false);
                    setupKeyRef.current = newKey();
                  }}
                />
              </div>
              <div className={styles.actionRow}>
                <button
                  className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                  type="submit"
                  disabled={!online || pending !== null || actionsBlocked}
                >
                  {pending === "setup" ? copy.creating : copy.create}
                </button>
              </div>
            </form>
          ) : null}
        </>
      ) : null}

      {/* M81 honest destination summary (single-path: interactive controls live ONLY in ConversationPairingV2) */}
      {conversationsApplicable ? (
        <div
          className={`assistant-conversations ${styles.conversationSummaryBox}`}
          data-merchant-v2="m81-destination-summary"
        >
          <p className={`form-note ${styles.bodyText}`} role="status">
            <strong>{copy.conversationsDestination}:</strong>{" "}
            {copy.conversationsPrimary[conversationPrimary]}
            {assistantConversationStatus
              ? ` — ${copy.conversationsAssistantLabel}: ${copy.conversationsEndpoint[assistantConversationStatus]}`
              : ""}
          </p>
          {!active ? null : assistantConversationStatus === "ready" ? (
            <p className={`form-notice ${styles.mutedText}`} role="status">
              {copy.conversationsEnabledNote}
            </p>
          ) : (
            <>
              <p className={`form-note ${styles.mutedText}`}>
                {bot?.status === "active" &&
                assistantConversationStatus !== "not_configured" &&
                assistantConversationStatus !== "inactive" &&
                assistantConversationStatus !== "disabled"
                  ? `${copy.conversationsNotifyOnly} `
                  : ""}
                {conversationHint}
              </p>
              <div>
                <a className={`text-link ${styles.inlineLink}`} href="#conversation-pairing">
                  {v2Copy.openPairingSettings}
                </a>
              </div>
            </>
          )}
        </div>
      ) : null}

      {/* Suppress duplicate outer errors/notices while an action Sheet is open */}
      {notice && !anySheetOpen ? (
        <MerchantNotice className={styles.noticeIsolate} tone="info">
          {notice}
        </MerchantNotice>
      ) : null}
      {error && !anySheetOpen ? (
        <MerchantNotice className={styles.noticeIsolate} tone="error">
          {error}
        </MerchantNotice>
      ) : null}

      {conversationSettings}

      {/* M82 — Delivery health & sanitized recovery */}
      <details
        className={`notification-details ${styles.disclosure}`}
        open={showDeliveryDetails || undefined}
        data-merchant-v2="m82-delivery-details"
      >
        <summary className={styles.disclosureSummary}>{copy.detailsTitle}</summary>
        <div className={styles.disclosureBody}>
          <p className={`form-note ${styles.mutedText}`}>{copy.dashboardNote}</p>

          {bot && bot.status !== "revoked" ? (
            <div className={`channel-state ${styles.stateStack}`}>
              <dl className={`detail-list ${styles.detailList}`}>
                <div className={styles.detailItem}>
                  <dt className={styles.detailTerm}>{copy.connectionLabel}</dt>
                  <dd className={styles.detailValue} dir="auto">
                    {copy.connectionStates[readiness.connection.state]}
                  </dd>
                </div>
                <div className={styles.detailItem}>
                  <dt className={styles.detailTerm}>{copy.operationalLabel}</dt>
                  <dd className={styles.detailValue} dir="auto">
                    {copy.operationalStatuses[readiness.operational.status]}
                  </dd>
                </div>
                <div className={styles.detailItem}>
                  <dt className={styles.detailTerm}>{copy.botLabel}</dt>
                  <dd className={styles.detailValue} dir="ltr">
                    {bot.botUsername ? `@${bot.botUsername}` : "—"}
                  </dd>
                </div>
                {bot.linkedTelegramUsername ? (
                  <div className={styles.detailItem}>
                    <dt className={styles.detailTerm}>{copy.sellerLabel}</dt>
                    <dd className={styles.detailValue} dir="ltr">
                      @{bot.linkedTelegramUsername}
                    </dd>
                  </div>
                ) : null}
                <div className={styles.detailItem}>
                  <dt className={styles.detailTerm}>{copy.generation}</dt>
                  <dd className={styles.detailValue} dir="ltr">
                    {bot.generation}
                  </dd>
                </div>
                <div className={styles.detailItem}>
                  <dt className={styles.detailTerm}>{copy.lastTest}</dt>
                  <dd className={styles.detailValue} dir="auto">
                    {lastTest}
                  </dd>
                </div>
                <div className={styles.detailItem}>
                  <dt className={styles.detailTerm}>{copy.testResult}</dt>
                  <dd className={styles.detailValue} dir="auto">
                    {testLabel}
                  </dd>
                </div>
                <div className={styles.detailItem}>
                  <dt className={styles.detailTerm}>{copy.healthLabel}</dt>
                  <dd className={styles.detailValue} dir="auto">
                    {readiness.deliveryHealth.degraded
                      ? copy.healthDegraded
                      : readiness.deliveryHealth.sent === 0
                        ? copy.healthNoEvidence
                        : copy.healthHealthy}
                  </dd>
                </div>
              </dl>
              <p className={`form-note ${styles.mutedText}`}>{copy.testReadinessNote}</p>
            </div>
          ) : (
            <div className={`channel-state ${styles.stateStack}`}>
              <dl className={`detail-list ${styles.detailList}`}>
                <div className={styles.detailItem}>
                  <dt className={styles.detailTerm}>{copy.connectionLabel}</dt>
                  <dd className={styles.detailValue} dir="auto">
                    {copy.connectionStates[readiness.connection.state]}
                  </dd>
                </div>
                <div className={styles.detailItem}>
                  <dt className={styles.detailTerm}>{copy.operationalLabel}</dt>
                  <dd className={styles.detailValue} dir="auto">
                    {copy.operationalStatuses[readiness.operational.status]}
                  </dd>
                </div>
                <div className={styles.detailItem}>
                  <dt className={styles.detailTerm}>{copy.healthLabel}</dt>
                  <dd className={styles.detailValue} dir="auto">
                    {readiness.deliveryHealth.degraded
                      ? copy.healthDegraded
                      : readiness.deliveryHealth.sent === 0
                        ? copy.healthNoEvidence
                        : copy.healthHealthy}
                  </dd>
                </div>
              </dl>
            </div>
          )}

          <div className={`notification-delivery ${styles.stateStack}`}>
            <h3 id="notification-delivery-status" className={`${styles.panelSubTitle} ${styles.anchorTarget}`}>
              {copy.deliveryTitle}
            </h3>
            <p className={`muted ${styles.mutedText}`}>{copy.deliveryDescription}</p>
            <dl className={`notification-counts ${styles.countsGrid}`} aria-label={v2Copy.deliveryCountsLabel}>
              {(["pending", "processing", "sent", "unknown", "failed", "superseded", "abandoned"] as const).map(
                (status) => (
                  <div key={status} className={styles.countCard} data-merchant-v2={`m82-count-${status}`}>
                    <dt className={styles.countLabel}>{copy.counts[status]}</dt>
                    <dd className={styles.countValue} dir="ltr">
                      {eventCounts[status] ?? 0}
                    </dd>
                  </div>
                ),
              )}
              <div className={`${styles.countCard} ${styles.countCardWide}`}>
                <dt className={styles.countLabel}>{copy.counts.intents}</dt>
                <dd className={styles.countValue} dir="ltr">
                  {(["pending", "sent", "unknown", "failed"] as const)
                    .map((status) => `${copy.counts[status]}: ${overview.intentCounts[status] ?? 0}`)
                    .join(" · ")}
                </dd>
              </div>
            </dl>

            <h3 className={styles.panelSubTitle}>{copy.eventsTitle}</h3>
            {overview.events.length === 0 ? (
              <p className={`muted ${styles.mutedText}`}>{copy.noEvents}</p>
            ) : (
              <ul className={`entity-list notification-events ${styles.eventList}`}>
                {overview.events.map((event) => {
                  const eventTitle = copy.eventTypes[event.eventType] ?? event.eventType;
                  const statusEligible = recoverable.has(event.status) && !disabled;
                  // Contract parity: recoverNotificationEvent requires an active merchant target.
                  const canRecover = statusEligible && hasActiveTarget;
                  return (
                    <li
                      key={event.id}
                      className={styles.eventItem}
                      data-merchant-v2={`m82-event-${event.status}`}
                    >
                      <div className={styles.eventMeta}>
                        <span className={`entity-title ${styles.eventTitle}`}>{eventTitle}</span>
                        <span className={styles.mutedText} dir="auto">
                          {copy.orderLabel}:{" "}
                          <span dir="ltr">{event.orderNumber ?? event.aggregateId}</span>
                          {" · "}
                          {copy.attemptsLabel}: <span dir="ltr">{event.attempts}</span>
                          {" · "}
                          {eventStatusLabels[event.status] ?? event.status}
                        </span>
                        {event.nextAttemptAt ? (
                          <span className={styles.mutedText} dir="auto">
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
                          <span className={styles.mutedText} dir="auto">
                            {copy.errorLabel}: <span dir="ltr">{event.lastErrorCode}</span>
                          </span>
                        ) : null}
                      </div>

                      {statusEligible && !hasActiveTarget ? (
                        <p className={styles.mutedText} data-merchant-v2="m82-target-inactive-note">
                          {v2Copy.deliveryTargetInactiveHint}
                        </p>
                      ) : canRecover ? (
                        <div className={styles.stateStack}>
                          {event.status === "unknown" ? (
                            <p className={`form-note ${styles.mutedText}`}>
                              {copy.recoverUnknownWarning}
                            </p>
                          ) : null}
                          <div className={styles.actionRow}>
                            <button
                              className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                              type="button"
                              onClick={() => {
                                if (event.status === "unknown" && overview.target) {
                                  recoverIntentRef.current = {
                                    eventId: event.id,
                                    targetId: overview.target.id,
                                    targetGeneration: overview.target.generation,
                                  };
                                  setUnknownRecoverOutcome(null);
                                  setUnknownRecoverVerifiedRetry(false);
                                  setUnknownRecoverEvent({
                                    id: event.id,
                                    label: `${eventTitle} — ${event.orderNumber ?? event.aggregateId}`,
                                  });
                                } else {
                                  void recover(event.id, false);
                                }
                              }}
                              disabled={!online || pending !== null || actionsBlocked}
                              data-merchant-v2={`m82-recover-${event.status}`}
                            >
                              {pending === `recover:${event.id}` ? copy.recovering : copy.recover}
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </details>

      {/* Disconnect confirmation Bottom Sheet (M80) */}
      <MerchantBottomSheet
        open={disconnectOpen}
        onClose={() => {
          if (pending === "disconnect" || pending === "check_sheet") return;
          setDisconnectOpen(false);
        }}
        title={bot?.status === "linking" ? (locale === "ar" ? "إلغاء محاولة الربط" : "Cancel linking") : v2Copy.disconnectTitleAssistant}
        closeLabel={v2Copy.closeLabel}
        footer={
          <div className={styles.sheetFooterRow}>
            {disconnectOutcome?.kind === "uncertain" ? (
              <MerchantButton
                variant="secondary"
                disabled={!online || pending !== null}
                loading={pending === "check_sheet"}
                onClick={() => void checkDisconnectInSheet()}
                data-merchant-v2="m80-disconnect-check-status"
              >
                {pending === "check_sheet" ? v2Copy.checkingStatusInSheet : v2Copy.checkStatusInSheet}
              </MerchantButton>
            ) : null}
            <MerchantButton
              variant="secondary"
              disabled={pending === "disconnect" || pending === "check_sheet"}
              onClick={() => setDisconnectOpen(false)}
            >
              {disconnectOutcome?.kind === "completed" || disconnectOutcome?.kind === "changed"
                ? v2Copy.closeLabel
                : v2Copy.keepConnected}
            </MerchantButton>
            {disconnectOutcome?.kind !== "completed" && disconnectOutcome?.kind !== "changed" ? (
              <MerchantButton
                variant="destructive"
                loading={pending === "disconnect"}
                disabled={disconnectConfirmDisabled}
                onClick={() => void performDisconnect()}
                data-merchant-v2="m80-disconnect-confirm"
              >
                {bot?.status === "linking" ? (locale === "ar" ? "إلغاء محاولة الربط" : "Cancel linking") : v2Copy.disconnectConfirmAssistant}
              </MerchantButton>
            ) : null}
          </div>
        }
      >
        <div className={styles.sheetStack} data-merchant-v2="m80-disconnect-sheet">
          {!online ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
              {v2Copy.offlineNotice}
            </MerchantNotice>
          ) : null}
          <p className={styles.bodyText}>{v2Copy.disconnectBodyAssistant}</p>
          <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
            {v2Copy.disconnectImpactAssistant}
          </MerchantNotice>
          {disconnectOutcome ? (
            <MerchantNotice
              className={styles.noticeIsolate}
              tone={
                disconnectOutcome.kind === "completed"
                  ? "info"
                  : disconnectOutcome.kind === "changed"
                    ? "warning"
                    : "error"
              }
              icon={
                disconnectOutcome.kind === "completed"
                  ? "checkCircle"
                  : disconnectOutcome.kind === "changed"
                    ? "warning"
                    : "error"
              }
              data-merchant-v2={`m80-disconnect-outcome-${disconnectOutcome.kind}`}
            >
              <p className={styles.bodyText}>{disconnectOutcome.message}</p>
              {disconnectOutcome.kind === "uncertain" && !disconnectVerifiedRetry ? (
                <p className={styles.mutedText}>{v2Copy.uncertainActionHint}</p>
              ) : disconnectOutcome.kind === "definite" ? (
                <p className={styles.mutedText}>{v2Copy.definiteErrorHint}</p>
              ) : null}
            </MerchantNotice>
          ) : null}
        </div>
      </MerchantBottomSheet>

      {/* Legacy rotate token Bottom Sheet (M80 legacy only) */}
      <MerchantBottomSheet
        open={canRotateLegacy && rotateOpen}
        onClose={() => {
          if (pending === "rotate" || pending === "check_sheet") return;
          setRotateOpen(false);
          if (rotateOutcome?.kind !== "uncertain") {
            setToken("");
            setTokenMissing(false);
          }
        }}
        title={copy.rotateTitle}
        closeLabel={v2Copy.closeLabel}
      >
        <form
          className={styles.sheetStack}
          onSubmit={(event) => startSetup(event, true)}
          noValidate
          data-merchant-v2="m80-rotate-sheet"
        >
          {!online ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
              {v2Copy.offlineNotice}
            </MerchantNotice>
          ) : null}
          <p className={styles.mutedText}>{copy.rotateHint}</p>
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="notification-rotate-token">
              {copy.tokenLabel}
            </label>
            <input
              id="notification-rotate-token"
              className={styles.input}
              type="password"
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              required
              disabled={!online || pending === "rotate" || rotateOutcome?.kind === "uncertain"}
              aria-invalid={tokenMissing ? true : undefined}
              value={token}
              onChange={(event) => {
                setToken(event.target.value);
                setTokenMissing(false);
                rotateKeyRef.current = newKey();
              }}
            />
          </div>
          {rotateOutcome ? (
            <MerchantNotice
              className={styles.noticeIsolate}
              tone={
                rotateOutcome.kind === "completed"
                  ? "info"
                  : rotateOutcome.kind === "changed"
                    ? "warning"
                    : "error"
              }
              icon={
                rotateOutcome.kind === "completed"
                  ? "checkCircle"
                  : rotateOutcome.kind === "changed"
                    ? "warning"
                    : "error"
              }
              data-merchant-v2={`m80-rotate-outcome-${rotateOutcome.kind}`}
            >
              <p className={styles.bodyText}>{rotateOutcome.message}</p>
              {rotateOutcome.kind === "uncertain" && !rotateVerifiedRetry ? (
                <p className={styles.mutedText}>{v2Copy.uncertainActionHint}</p>
              ) : rotateOutcome.kind === "definite" ? (
                <p className={styles.mutedText}>{v2Copy.definiteErrorHint}</p>
              ) : null}
            </MerchantNotice>
          ) : null}
          <div className={styles.sheetFooterRow}>
            {rotateOutcome?.kind === "uncertain" ? (
              <MerchantButton
                variant="secondary"
                disabled={!online || pending !== null}
                loading={pending === "check_sheet"}
                onClick={() => void checkRotateInSheet()}
                data-merchant-v2="m80-rotate-check-status"
              >
                {pending === "check_sheet" ? v2Copy.checkingStatusInSheet : v2Copy.checkStatusInSheet}
              </MerchantButton>
            ) : null}
            <MerchantButton
              variant="secondary"
              disabled={pending === "rotate" || pending === "check_sheet"}
              onClick={() => {
                setRotateOpen(false);
                if (rotateOutcome?.kind !== "uncertain") {
                  setToken("");
                  setTokenMissing(false);
                }
              }}
            >
              {v2Copy.rotateCancel}
            </MerchantButton>
            {rotateOutcome?.kind !== "completed" && rotateOutcome?.kind !== "changed" ? (
              <MerchantButton
                type="submit"
                variant="primary"
                loading={pending === "rotate"}
                disabled={rotateConfirmDisabled}
                data-merchant-v2="m80-rotate-confirm"
              >
                {pending === "rotate" ? copy.rotating : copy.rotate}
              </MerchantButton>
            ) : null}
          </div>
        </form>
      </MerchantBottomSheet>

      {/* Explicit confirmation Bottom Sheet for recovering unknown events (M82) */}
      <MerchantBottomSheet
        open={unknownRecoverEvent !== null}
        onClose={() => {
          if (pending?.startsWith("recover:") || pending === "check_sheet") return;
          setUnknownRecoverEvent(null);
        }}
        title={v2Copy.recoverUnknownTitle}
        closeLabel={v2Copy.closeLabel}
        footer={
          <div className={styles.sheetFooterRow}>
            {unknownRecoverOutcome?.kind === "uncertain" ? (
              <MerchantButton
                variant="secondary"
                disabled={!online || pending !== null}
                loading={pending === "check_sheet"}
                onClick={() => void checkRecoverInSheet()}
                data-merchant-v2="m82-recover-check-status"
              >
                {pending === "check_sheet" ? v2Copy.checkingStatusInSheet : v2Copy.checkStatusInSheet}
              </MerchantButton>
            ) : null}
            <MerchantButton
              variant="secondary"
              disabled={pending?.startsWith("recover:") || pending === "check_sheet"}
              onClick={() => setUnknownRecoverEvent(null)}
            >
              {unknownRecoverOutcome?.kind === "completed" || unknownRecoverOutcome?.kind === "changed"
                ? v2Copy.closeLabel
                : v2Copy.recoverCancel}
            </MerchantButton>
            {unknownRecoverOutcome?.kind !== "completed" && unknownRecoverOutcome?.kind !== "changed" ? (
              <MerchantButton
                variant="destructive"
                loading={Boolean(unknownRecoverEvent && pending === `recover:${unknownRecoverEvent.id}`)}
                disabled={unknownConfirmDisabled}
                onClick={() => {
                  if (unknownRecoverEvent) void recover(unknownRecoverEvent.id, true);
                }}
                data-merchant-v2="m82-recover-unknown-confirm"
              >
                {v2Copy.recoverUnknownConfirm}
              </MerchantButton>
            ) : null}
          </div>
        }
      >
        <div className={styles.sheetStack} data-merchant-v2="m82-recover-unknown-sheet">
          {!online ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
              {v2Copy.offlineNotice}
            </MerchantNotice>
          ) : null}
          {unknownRecoverEvent ? (
            <p className={styles.assistantIdentity}>{unknownRecoverEvent.label}</p>
          ) : null}
          <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
            {v2Copy.recoverUnknownBody}
          </MerchantNotice>
          {unknownRecoverOutcome ? (
            <MerchantNotice
              className={styles.noticeIsolate}
              tone={
                unknownRecoverOutcome.kind === "completed"
                  ? "info"
                  : unknownRecoverOutcome.kind === "changed"
                    ? "warning"
                    : "error"
              }
              icon={
                unknownRecoverOutcome.kind === "completed"
                  ? "checkCircle"
                  : unknownRecoverOutcome.kind === "changed"
                    ? "warning"
                    : "error"
              }
              data-merchant-v2={`m82-recover-outcome-${unknownRecoverOutcome.kind}`}
            >
              <p className={styles.bodyText}>{unknownRecoverOutcome.message}</p>
              {unknownRecoverOutcome.kind === "uncertain" && !unknownRecoverVerifiedRetry ? (
                <p className={styles.mutedText}>{v2Copy.uncertainActionHint}</p>
              ) : unknownRecoverOutcome.kind === "definite" ? (
                <p className={styles.mutedText}>{v2Copy.definiteErrorHint}</p>
              ) : null}
            </MerchantNotice>
          ) : null}
        </div>
      </MerchantBottomSheet>
    </section>
  );
}

