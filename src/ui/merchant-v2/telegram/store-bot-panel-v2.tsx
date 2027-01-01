"use client";

import { TelegramLink } from "@/ui/telegram-link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChannelCopy } from "@/i18n/channel";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import { myStoreCopy } from "@/i18n/my-store";
import {
  ApiClientError,
  clearUncertainOperation,
  getJson,
  postJson,
  setUncertainOperation,
} from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { useMerchantOnline } from "@/ui/merchant-online";
import { MerchantBottomSheet, MerchantButton, MerchantIcon, MerchantNotice } from "../index";
import { ManagedBotPanelV2 } from "./managed-bot-panel-v2";
import { classifyTelegramErrorCode, type SheetOutcome } from "./recovery";
import type { ChannelStatusDto, ManagedBotAttemptDto } from "./types";
import styles from "./telegram.module.css";

function newKey(): string {
  return crypto.randomUUID();
}

type DisconnectIntent = {
  connectionId: string | null;
  botUsername: string | null;
  providerBotId: string | null;
  status: string | null;
  attemptId: string | null;
};

/**
 * M74–M78 — Storefront Telegram Bot panel (buyer-facing).
 * - Keeps `#channel-title` followed by sibling `.connection-state[data-state=...]`
 * - Emits live updates to M73 Hub via onStatusChange / onManagedAttemptChange / onStaleChange.
 * - Uses `useMerchantOnline()` to block mutations while offline.
 * - Aligns `canDisconnectOrCancel` and `manualSetupAllowed` strictly with backend route gates.
 * - Provides safe in-sheet recovery for `POST /channel/telegram/disconnect` (which takes NO
 *   operationKey): on uncertain error, disables blind retry until explicit read-only
 *   `GET /channel` runs inside the open Sheet, isolates older polling responses via fenceRef,
 *   and distinguishes completed / changed / same-connection outcomes.
 */
export function StoreBotPanelV2({
  storeId,
  storeName,
  locale,
  status: initialStatus,
  csrf,
  copy,
  v2Copy,
  errors,
  approved,
  disabled,
  managed,
  manualSetupAllowed,
  owner,
  canShareStore,
  disconnectAllowed,
  onStatusChange,
  onManagedAttemptChange,
  onStaleChange,
}: {
  storeId: string;
  storeName: string;
  locale: Locale;
  status: ChannelStatusDto;
  csrf: string;
  copy: ChannelCopy;
  v2Copy: MerchantV2TelegramCopy;
  errors: Record<string, string>;
  approved: boolean;
  disabled: boolean;
  managed: boolean;
  manualSetupAllowed: boolean;
  owner: boolean;
  canShareStore: boolean;
  disconnectAllowed: boolean;
  onStatusChange?: (status: ChannelStatusDto) => void;
  onManagedAttemptChange?: (attempt: ManagedBotAttemptDto | null) => void;
  onStaleChange?: (stale: boolean) => void;
}) {
  const online = useMerchantOnline();
  const [status, setStatus] = useState(initialStatus);
  const [botToken, setBotToken] = useState("");
  const [linkKey, setLinkKey] = useState(() => newKey());
  const [linkUncertain, setLinkUncertain] = useState(false);
  const [pending, setPending] = useState<"link" | "confirm" | "disconnect" | "check_sheet" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<string | null>(null);
  const [tokenMissing, setTokenMissing] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnectOutcome, setDisconnectOutcome] = useState<SheetOutcome | null>(null);
  const [disconnectVerifiedRetry, setDisconnectVerifiedRetry] = useState(false);
  const [disconnectNotice, setDisconnectNotice] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    const holdId = `telegram-store-bot:${storeId}`;
    if (linkUncertain || disconnectOutcome?.kind === "uncertain") {
      setUncertainOperation({ id: holdId, scope: storeId, domain: "telegram" });
    }
    // Intentionally do NOT clear on unmount; clear on confirmed resolution or verified status check.
  }, [disconnectOutcome?.kind, linkUncertain, storeId]);

  const busyRef = useRef(false);
  const fenceRef = useRef(0);
  const disconnectIntentRef = useRef<DisconnectIntent | null>(null);
  const refreshRef = useRef<(manual?: boolean) => void>(() => {});
  const tokenInput = useRef<HTMLInputElement>(null);
  const buyerLinkInput = useRef<HTMLInputElement>(null);
  const prevOnlineRef = useRef(online);
  const confirmKeyRef = useRef<{ attemptId: string; key: string }>({
    attemptId: initialStatus.attempt?.id ?? "",
    key: newKey(),
  });
  const settingsCopy = myStoreCopy[locale];

  const applyStatus = (next: ChannelStatusDto) => {
    setStatus(next);
    onStatusChange?.(next);
    onStaleChange?.(false);
  };

  const attempt = status.attempt;
  const active = status.connection?.status === "active";
  const awaitingTelegram = attempt?.state === "awaiting_telegram";
  const polling = awaitingTelegram || attempt?.state === "candidate_recorded";

  useEffect(() => {
    if (!awaitingTelegram || active || disabled || !approved || pending === "disconnect" || disconnectOpen) return;
    let cancelled = false;
    let request: AbortController | null = null;

    async function refresh(manual = false) {
      if (cancelled || !navigator.onLine) return;
      if (request) {
        if (!manual) return;
        request.abort();
      }
      const fence = fenceRef.current;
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
        const payload = (await response.json()) as { status: ChannelStatusDto };
        if (cancelled || controller.signal.aborted || fence !== fenceRef.current) return;
        applyStatus(payload.status);
        if (manual && payload.status.attempt?.state === "awaiting_telegram") {
          setCheckFeedback(v2Copy.startNotReceivedHint);
        }
      } catch {
        if (manual && !cancelled && fence === fenceRef.current) {
          onStaleChange?.(true);
          setCheckFeedback(v2Copy.checkFailedRetry);
        }
      } finally {
        window.clearTimeout(timeout);
        if (request === controller) request = null;
        if (manual && !cancelled) setChecking(false);
      }
    }

    refreshRef.current = (manual) => {
      void refresh(manual);
    };
    const resume = () => {
      if (document.visibilityState === "visible" && navigator.onLine) void refresh();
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, approved, awaitingTelegram, disabled, disconnectOpen, pending, storeId, v2Copy.checkFailedRetry, v2Copy.startNotReceivedHint]);

  // On reconnect: trigger read-only status refresh if awaiting Telegram; never auto-mutate.
  useEffect(() => {
    if (!prevOnlineRef.current && online && awaitingTelegram && !active && !disabled && approved) {
      refreshRef.current(false);
    }
    prevOnlineRef.current = online;
  }, [online, awaitingTelegram, active, disabled, approved]);

  async function startLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!online || disabled || pending || busyRef.current || !manualSetupAllowed) return;
    if (!botToken.trim()) {
      setTokenMissing(true);
      tokenInput.current?.focus();
      return;
    }
    busyRef.current = true;
    fenceRef.current += 1;
    setPending("link");
    setError(null);
    setDisconnectNotice(null);
    try {
      const result = await postJson<{ status: ChannelStatusDto }>(
        `/api/stores/${storeId}/channel/telegram/link`,
        { botToken, operationKey: linkKey },
        {
          csrf,
          uncertainHold: { id: `telegram-store-bot:${storeId}`, scope: storeId, domain: "telegram" },
        },
      );
      applyStatus(result.status);
      clearUncertainOperation(`telegram-store-bot:${storeId}`);
      setBotToken("");
      setLinkUncertain(false);
      setLinkKey(newKey());
    } catch (caught) {
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      setLinkUncertain(classifyTelegramErrorCode(code) === "uncertain");
      setError(errorMessage(errors, code));
    } finally {
      busyRef.current = false;
      setPending(null);
    }
  }

  async function confirmLink() {
    if (!online || !attempt || !status.connection || pending || busyRef.current) return;
    busyRef.current = true;
    fenceRef.current += 1;
    setPending("confirm");
    setError(null);
    setDisconnectNotice(null);
    if (confirmKeyRef.current.attemptId !== attempt.id) {
      confirmKeyRef.current = { attemptId: attempt.id, key: newKey() };
    }
    const operationKey = confirmKeyRef.current.key;
    try {
      const result = await postJson<{ status: ChannelStatusDto }>(
        `/api/stores/${storeId}/channel/telegram/confirm`,
        {
          connectionId: status.connection.id,
          attemptId: attempt.id,
          operationKey,
        },
        {
          csrf,
          uncertainHold: { id: `telegram-store-bot:${storeId}:confirm`, scope: storeId, domain: "telegram" },
        },
      );
      applyStatus(result.status);
      clearUncertainOperation(`telegram-store-bot:${storeId}:confirm`);
      confirmKeyRef.current = { attemptId: "", key: newKey() };
    } catch (caught) {
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      if (classifyTelegramErrorCode(code) === "uncertain") onStaleChange?.(true);
      setError(errorMessage(errors, code));
    } finally {
      busyRef.current = false;
      setPending(null);
    }
  }

  function openDisconnectSheet() {
    if (!owner || disabled || !disconnectAllowed || !(active || (status.connection?.status === "linking" && (polling || !!status.connection.providerBotId)))) return;
    // Capture the exact connection/attempt identity so concurrent changes are caught.
    disconnectIntentRef.current = {
      connectionId: status.connection?.id ?? null,
      botUsername: status.connection?.botUsername ?? null,
      providerBotId: status.connection?.providerBotId ?? null,
      status: status.connection?.status ?? null,
      attemptId: status.attempt?.id ?? null,
    };
    setDisconnectOutcome(null);
    setDisconnectVerifiedRetry(false);
    setDisconnectOpen(true);
  }

  async function checkDisconnectStatusInSheet() {
    if (!online || busyRef.current) return;
    busyRef.current = true;
    const fence = ++fenceRef.current;
    setPending("check_sheet");
    try {
      const payload = await getJson<{ status: ChannelStatusDto }>(
        `/api/stores/${storeId}/channel`,
        { timeoutMs: 12_000 },
      );
      if (fence !== fenceRef.current) return;
      applyStatus(payload.status);
      const intent = disconnectIntentRef.current;
      const nextConn = payload.status.connection;
      if (!nextConn || nextConn.status === "suspended") {
        setDisconnectVerifiedRetry(false);
        setDisconnectOutcome({
          kind: "completed",
          message: v2Copy.completedStorefrontDisconnected,
        });
        setDisconnectNotice(v2Copy.storeBotDisconnectedNote);
        return;
      }
      const sameIdentity =
        intent !== null &&
        nextConn.id === intent.connectionId &&
        nextConn.botUsername === intent.botUsername &&
        nextConn.providerBotId === intent.providerBotId &&
        (payload.status.attempt?.id ?? null) === intent.attemptId &&
        nextConn.status === intent.status;
      if (!sameIdentity) {
        setDisconnectVerifiedRetry(false);
        setDisconnectOutcome({
          kind: "changed",
          message: v2Copy.changedInSheetWarning,
        });
        return;
      }
      setDisconnectVerifiedRetry(true);
      setDisconnectOutcome({
        kind: "uncertain",
        message: v2Copy.retryFreshDisconnectNote,
      });
    } catch (caught) {
      if (fence !== fenceRef.current) return;
      onStaleChange?.(true);
      const code = caught instanceof ApiClientError ? caught.code : "network";
      setDisconnectVerifiedRetry(false);
      setDisconnectOutcome({
        kind: "uncertain",
        message: errorMessage(errors, code),
      });
    } finally {
      busyRef.current = false;
      setPending(null);
    }
  }

  async function performDisconnect() {
    if (!online || !owner || disabled || pending || busyRef.current || !disconnectAllowed) return;
    if (disconnectOutcome && !disconnectVerifiedRetry) return;
    if (!disconnectIntentRef.current) return;
    busyRef.current = true;
    const fence = ++fenceRef.current;
    setPending("disconnect");
    setDisconnectOutcome(null);
    setDisconnectVerifiedRetry(false);
    setError(null);
    try {
      const result = await postJson<{ status: ChannelStatusDto }>(
        `/api/stores/${storeId}/channel/telegram/disconnect`,
        disconnectIntentRef.current,
        {
          csrf,
          uncertainHold: { id: `telegram-store-bot:${storeId}`, scope: storeId, domain: "telegram" },
        },
      );
      if (fence !== fenceRef.current) return;
      applyStatus(result.status);
      onManagedAttemptChange?.(null);
      setChecking(false);
      setCheckFeedback(null);
      setBotToken("");
      setLinkKey(newKey());
      setCopyFeedback("idle");
      disconnectIntentRef.current = null;
      setDisconnectOpen(false);
      setDisconnectNotice(v2Copy.storeBotDisconnectedNote);
      clearUncertainOperation(`telegram-store-bot:${storeId}`);
    } catch (caught) {
      if (fence !== fenceRef.current) return;
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      const kind = classifyTelegramErrorCode(code);
      if (kind === "uncertain") {
        onStaleChange?.(true);
        setUncertainOperation({
          id: `telegram-store-bot:${storeId}`,
          scope: storeId,
          domain: "telegram",
        });
      }
      setDisconnectOutcome({
        kind,
        message: errorMessage(errors, code),
      });
    } finally {
      busyRef.current = false;
      setPending(null);
    }
  }

  async function copyBuyerLink(link: string) {
    setCopyFeedback("idle");
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard_unavailable");
      await navigator.clipboard.writeText(link);
      setCopyFeedback("copied");
    } catch {
      setCopyFeedback("failed");
      buyerLinkInput.current?.focus();
      buyerLinkInput.current?.select();
    }
  }

  async function shareBuyerLink(link: string) {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title: storeName, url: link });
        return;
      } catch (caught) {
        if (caught instanceof DOMException && caught.name === "AbortError") return;
      }
    }
    await copyBuyerLink(link);
  }

  function resetAttempt() {
    setLinkKey(newKey());
    setBotToken("");
    setLinkUncertain(false);
    setError(null);
  }

  const expires =
    attempt && attempt.expiresAt
      ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short" }).format(
          new Date(attempt.expiresAt),
        )
      : null;

  const dataState = status.connection?.buyerLink
    ? "connected"
    : status.connection?.status === "linking" || polling
      ? "linking"
      : status.connection?.status === "suspended"
        ? "suspended"
        : "unlinked";

  const stateText = active
    ? status.connection?.buyerLink
      ? copy.state.connected
      : settingsCopy.connectionNeedsAttention
    : attempt?.state === "awaiting_telegram"
      ? locale === "ar"
        ? "بانتظار بدء المحادثة في تيليجرام"
        : "Waiting for Start in Telegram"
      : attempt?.state === "candidate_recorded"
        ? copy.state.linking
        : status.connection?.status === "suspended"
          ? settingsCopy.connectionSuspended
          : copy.state.unlinked;

  // Strict route parity: disconnect route blocks BOTH disconnect and cancel under Stage Managed Policy.
  const canDisconnectOrCancel = owner && !disabled && disconnectAllowed && (active || (status.connection?.status === "linking" && (polling || !!status.connection.providerBotId)));
  const showDisconnectBlockedNote = owner && !disabled && !disconnectAllowed && (active || (status.connection?.status === "linking" && (polling || !!status.connection.providerBotId)));

  const confirmDisabled =
    !online ||
    pending !== null ||
    disconnectOutcome?.kind === "completed" ||
    disconnectOutcome?.kind === "changed" ||
    disconnectOutcome?.kind === "definite" ||
    (disconnectOutcome?.kind === "uncertain" && !disconnectVerifiedRetry);

  return (
    <section
      className={`panel channel-panel ${styles.panel}`}
      aria-labelledby="channel-title"
      data-merchant-v2="m74-store-bot-panel"
    >
      {/* Keep #channel-title as a direct sibling before .connection-state for regression parity */}
      <h2 id="channel-title" className={`${styles.panelTitle} ${styles.anchorTarget}`}>
        {copy.title}
      </h2>

      {!managed ? <p className={`muted ${styles.mutedText}`}>{copy.description}</p> : null}

      <div
        className={`connection-state ${styles.connectionRow}`}
        data-state={dataState}
        role="status"
      >
        <MerchantIcon
          name={
            dataState === "connected"
              ? "checkCircle"
              : dataState === "linking"
                ? "clock"
                : dataState === "suspended"
                  ? "warning"
                  : "circle"
          }
          size={18}
        />
        <span className={styles.connectionLabel}>{copy.state.label}:</span>
        <span className={styles.connectionValue}>{stateText}</span>
      </div>

      {disconnectNotice ? (
        <MerchantNotice className={styles.noticeIsolate} tone="info" icon="info">
          {disconnectNotice}
        </MerchantNotice>
      ) : null}

      {active ? (
        <div className={`channel-state ${styles.stateStack}`} data-merchant-v2="m77-store-bot-connected">
          {/* F-010: Avoid duplicating the green connected banner right beneath .connection-state;
              keep the warning notice whenever the bot is active without a verified buyer link. */}
          {!status.connection?.buyerLink ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning">
              {v2Copy.activeWithoutLinkNotice}
            </MerchantNotice>
          ) : null}
          <dl className={`detail-list ${styles.detailList}`}>
            <div className={styles.detailItem}>
              <dt className={styles.detailTerm}>{copy.botLabel}</dt>
              <dd className={styles.detailValue} dir="ltr">
                {status.connection?.botUsername ? `@${status.connection.botUsername}` : "—"}
              </dd>
            </div>
            <div className={styles.detailItem}>
              <dt className={styles.detailTerm}>{copy.sellerLabel}</dt>
              <dd className={styles.detailValue} dir="ltr">
                {status.connection?.linkedTelegramUsername
                  ? `@${status.connection.linkedTelegramUsername}`
                  : copy.sellerWithoutUsername}
              </dd>
            </div>
          </dl>

          {canShareStore && status.connection?.buyerLink ? (
            <div className={`link-panel store-link-panel ${styles.shareBox}`} data-merchant-v2="m77-verified-buyer-link">
              <h3 className={styles.panelSubTitle}>{copy.storeLinkTitle}</h3>
              <p className={`form-note ${styles.mutedText}`}>{copy.storeLinkHint}</p>
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor="storefront-buyer-link">
                  {copy.storeLinkLabel}
                </label>
                <input
                  id="storefront-buyer-link"
                  ref={buyerLinkInput}
                  className={styles.input}
                  type="url"
                  dir="ltr"
                  readOnly
                  spellCheck={false}
                  value={status.connection.buyerLink}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </div>
              <div className={styles.actionRow}>
                <TelegramLink
                  className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                  href={status.connection.buyerLink}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MerchantIcon name="externalLink" size={16} />
                  <span>{v2Copy.openStoreBotLink}</span>
                </TelegramLink>
                <button
                  className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                  type="button"
                  onClick={() => void copyBuyerLink(status.connection!.buyerLink!)}
                >
                  <MerchantIcon name="copy" size={16} />
                  <span>{copy.copyStoreLink}</span>
                </button>
                <button
                  className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                  type="button"
                  onClick={() => void shareBuyerLink(status.connection!.buyerLink!)}
                >
                  <MerchantIcon name="share" size={16} />
                  <span>{v2Copy.shareStoreLink}</span>
                </button>
              </div>
              {copyFeedback !== "idle" ? (
                <p
                  className={`${copyFeedback === "copied" ? "form-success" : "form-error"} ${styles.legacyNoticeOverride}`}
                  data-tone={copyFeedback === "copied" ? "success" : "error"}
                  role="status"
                  aria-live="polite"
                >
                  {copyFeedback === "copied" ? copy.linkCopied : copy.linkCopyFailed}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : disabled ? (
        <MerchantNotice className={`form-notice ${styles.noticeIsolate}`} tone="warning" icon="lock">
          {copy.readOnly}
        </MerchantNotice>
      ) : !approved ? (
        <MerchantNotice className={`form-notice ${styles.noticeIsolate}`} tone="info" icon="lock">
          {settingsCopy.linkingUnavailable}
        </MerchantNotice>
      ) : (
        <>
          {managed && !owner && !polling ? (
            <MerchantNotice className={styles.noticeIsolate} tone="info" icon="lock">
              {settingsCopy.linkingOwner}
            </MerchantNotice>
          ) : null}

          {managed && approved && owner && !polling ? (
            <ManagedBotPanelV2
              storeId={storeId}
              purpose="storefront"
              csrf={csrf}
              locale={locale}
              errors={errors}
              v2Copy={v2Copy}
              onAttemptChange={onManagedAttemptChange}
            />
          ) : null}

          {attempt && (!managed || polling) ? (
            <div className={`channel-state ${styles.stateStack}`} data-merchant-v2="m75-store-bot-attempt">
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
                      onClick={confirmLink}
                      disabled={!online || pending !== null}
                    >
                      {pending === "confirm" ? copy.confirming : copy.confirm}
                    </button>
                  </div>
                </>
              ) : attempt.state === "awaiting_telegram" ? (
                <>
                  <MerchantNotice className={`form-notice ${styles.noticeIsolate}`} tone="info" icon="clock">
                    {locale === "ar"
                      ? "افتح البوت من الرابط أدناه واضغط «بدء» داخل تيليجرام. ارجع هنا لتأكيد الحساب بعد ظهوره."
                      : "Open the bot using the link below and tap Start in Telegram. Return here to confirm the account once it appears."}
                  </MerchantNotice>
                  <div className={styles.actionRow}>
                    {attempt.deepLink ? (
                      <TelegramLink
                        className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                        href={attempt.deepLink}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <MerchantIcon name="externalLink" size={16} />
                        <span>{copy.openTelegram}</span>
                      </TelegramLink>
                    ) : null}
                    <button
                      type="button"
                      className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                      disabled={!online || checking}
                      onClick={() => refreshRef.current(true)}
                    >
                      <MerchantIcon name="refresh" size={16} />
                      <span>{checking ? v2Copy.checkingStatus : v2Copy.checkStatusNow}</span>
                    </button>
                  </div>
                  {checkFeedback ? (
                    <p className={`form-note ${styles.mutedText}`} role="status">
                      {checkFeedback}
                    </p>
                  ) : null}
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

              {!managed && manualSetupAllowed && ["expired", "ambiguous", "superseded"].includes(attempt.state) ? (
                <div className={styles.actionRow}>
                  <button
                    className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                    type="button"
                    onClick={resetAttempt}
                  >
                    {copy.newAttempt}
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}

          {!managed && manualSetupAllowed && (!attempt || ["expired", "ambiguous", "superseded"].includes(attempt.state)) ? (
            <form
              className={`form-card form-card-flat ${styles.formBlock}`}
              onSubmit={startLink}
              noValidate
              data-merchant-v2="m78-manual-storefront-form"
            >
              <h3 className={styles.panelSubTitle}>{copy.setupTitle}</h3>
              <div className={`field ${styles.field}`}>
                <label className={styles.fieldLabel} htmlFor="telegram-bot-token">
                  {copy.tokenLabel}
                </label>
                <input
                  id="telegram-bot-token"
                  className={styles.input}
                  type="password"
                  dir="ltr"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={200}
                  required
                  ref={tokenInput}
                  disabled={!online || pending === "link" || linkUncertain}
                  aria-invalid={tokenMissing ? true : undefined}
                  aria-describedby={
                    tokenMissing
                      ? "telegram-bot-token-hint telegram-bot-token-error"
                      : "telegram-bot-token-hint"
                  }
                  value={botToken}
                  onChange={(event) => {
                    setBotToken(event.target.value);
                    setTokenMissing(false);
                    setLinkKey(newKey());
                  }}
                />
                <p className={`form-note ${styles.fieldHint}`} id="telegram-bot-token-hint">
                  {copy.tokenHint}
                </p>
                {tokenMissing ? (
                  <p className={`field-error ${styles.fieldError}`} id="telegram-bot-token-error">
                    {copy.tokenRequired}
                  </p>
                ) : null}
              </div>
              <div className={styles.actionRow}>
                <button
                  className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                  type="submit"
                  disabled={!online || pending !== null}
                  aria-busy={pending === "link" ? true : undefined}
                >
                  {pending === "link" ? copy.creating : copy.create}
                </button>
                {linkUncertain ? (
                  <button
                    className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                    type="button"
                    disabled={pending !== null}
                    onClick={resetAttempt}
                  >
                    {v2Copy.resetTokenDraft}
                  </button>
                ) : null}
              </div>
            </form>
          ) : !managed && !manualSetupAllowed ? (
            <MerchantNotice className={styles.noticeIsolate} tone="info" icon="lock">
              {v2Copy.legacySetupUnavailableNote}
            </MerchantNotice>
          ) : null}
        </>
      )}

      {showDisconnectBlockedNote ? (
        <p className={styles.mutedText} data-merchant-v2="m77-disconnect-blocked-stage">
          {v2Copy.disconnectBlockedStage}
        </p>
      ) : null}

      {canDisconnectOrCancel ? (
        <div className={styles.actionRow}>
          <button
            type="button"
            className={`button button-secondary ${styles.actionBtn} ${active ? styles.actionDestructive : styles.actionSecondary}`}
            onClick={openDisconnectSheet}
            disabled={!online || pending !== null}
            data-merchant-v2="m77-disconnect-trigger"
          >
            <MerchantIcon name="unlink" size={16} />
            <span>{active ? v2Copy.disconnectOpenStorefront : v2Copy.cancelAttemptStorefront}</span>
          </button>
        </div>
      ) : null}

      {error && !disconnectOpen ? (
        <p className={`form-error ${styles.legacyNoticeOverride}`} data-tone="error" role="alert">
          {error}
        </p>
      ) : null}

      {!active && approved && !managed && manualSetupAllowed ? (
        <p className={`form-note ${styles.mutedText}`}>{copy.approvalNote}</p>
      ) : null}

      <MerchantBottomSheet
        open={disconnectOpen}
        onClose={() => {
          if (pending === "disconnect" || pending === "check_sheet") return;
          setDisconnectOpen(false);
        }}
        title={active ? v2Copy.disconnectTitleStorefront : v2Copy.cancelAttemptStorefront}
        closeLabel={v2Copy.closeLabel}
        footer={
          <div className={styles.sheetFooterRow}>
            {disconnectOutcome?.kind === "uncertain" ? (
              <MerchantButton
                variant="secondary"
                disabled={!online || pending !== null}
                loading={pending === "check_sheet"}
                onClick={() => void checkDisconnectStatusInSheet()}
                data-merchant-v2="m77-disconnect-check-status"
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
                disabled={confirmDisabled}
                onClick={() => void performDisconnect()}
                data-merchant-v2="m77-disconnect-confirm"
              >
                {active ? v2Copy.disconnectConfirmStorefront : v2Copy.cancelAttemptStorefront}
              </MerchantButton>
            ) : null}
          </div>
        }
      >
        <div className={styles.sheetStack} data-merchant-v2="m77-disconnect-sheet">
          {!online ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
              {v2Copy.offlineNotice}
            </MerchantNotice>
          ) : null}
          <p className={styles.bodyText}>{v2Copy.disconnectBodyStorefront}</p>
          <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
            {v2Copy.disconnectImpactStorefront}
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
              data-merchant-v2={`m77-disconnect-outcome-${disconnectOutcome.kind}`}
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
    </section>
  );
}

