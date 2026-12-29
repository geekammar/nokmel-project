"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ChannelCopy } from "@/i18n/channel";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2TelegramCopy } from "@/i18n/merchant-v2-telegram";
import { myStoreCopy } from "@/i18n/my-store";
import { postJson } from "@/ui/api";
import { errorMessage } from "@/ui/error-message";
import { MerchantBottomSheet, MerchantButton, MerchantIcon, MerchantNotice } from "../index";
import { ManagedBotPanelV2 } from "./managed-bot-panel-v2";
import type { ChannelStatusDto } from "./types";
import styles from "./telegram.module.css";

function newKey(): string {
  return crypto.randomUUID();
}

/**
 * M74–M78 — Storefront Telegram Bot panel (buyer-facing).
 * Keeps legacy DOM contracts expected by existing browser regressions:
 * - `#channel-title` followed by sibling `.connection-state[data-state=...]`
 * - `.channel-panel`, `.channel-state`, `.store-link-panel`, `#storefront-buyer-link`
 * Rebuilds the entire UI with Deep Sapphire v2.1 + Calm Dark v2.2 tokens and adds
 * a Bottom Sheet confirmation for Disconnect (never native confirm dialog).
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
  owner,
  canShareStore,
  disconnectAllowed,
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
  owner: boolean;
  canShareStore: boolean;
  disconnectAllowed: boolean;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [botToken, setBotToken] = useState("");
  const [linkKey, setLinkKey] = useState(() => newKey());
  const [pending, setPending] = useState<"link" | "confirm" | "disconnect" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<string | null>(null);
  const [tokenMissing, setTokenMissing] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [disconnectError, setDisconnectError] = useState<string | null>(null);
  const [disconnectNotice, setDisconnectNotice] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<"idle" | "copied" | "failed">("idle");
  const refreshRef = useRef<(manual?: boolean) => void>(() => {});
  const tokenInput = useRef<HTMLInputElement>(null);
  const buyerLinkInput = useRef<HTMLInputElement>(null);
  const confirmKeyRef = useRef<{ attemptId: string; key: string }>({
    attemptId: initialStatus.attempt?.id ?? "",
    key: newKey(),
  });
  const settingsCopy = myStoreCopy[locale];

  const attempt = status.attempt;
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
        const payload = (await response.json()) as { status: ChannelStatusDto };
        if (cancelled || controller.signal.aborted) return;
        setStatus(payload.status);
        if (manual && payload.status.attempt?.state === "awaiting_telegram") {
          setCheckFeedback(v2Copy.startNotReceivedHint);
        }
      } catch {
        if (manual && !cancelled) {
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
  }, [active, approved, awaitingTelegram, disabled, pending, storeId, v2Copy.checkFailedRetry, v2Copy.startNotReceivedHint]);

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
    setDisconnectNotice(null);
    try {
      const result = await postJson<{ status: ChannelStatusDto }>(
        `/api/stores/${storeId}/channel/telegram/link`,
        { botToken, operationKey: linkKey },
        { csrf },
      );
      setStatus(result.status);
      setBotToken("");
      setLinkKey(newKey());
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
        { csrf },
      );
      setStatus(result.status);
      confirmKeyRef.current = { attemptId: "", key: newKey() };
    } catch (caught) {
      setError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
      setPending(null);
    }
  }

  async function performDisconnect() {
    if (!owner || disabled || pending || (active && !disconnectAllowed)) return;
    setPending("disconnect");
    setDisconnectError(null);
    setError(null);
    try {
      const result = await postJson<{ status: ChannelStatusDto }>(
        `/api/stores/${storeId}/channel/telegram/disconnect`,
        {},
        { csrf },
      );
      setStatus(result.status);
      setChecking(false);
      setCheckFeedback(null);
      setBotToken("");
      setLinkKey(newKey());
      setCopyFeedback("idle");
      setDisconnectOpen(false);
      setDisconnectNotice(v2Copy.storeBotDisconnectedNote);
    } catch (caught) {
      setDisconnectError(errorMessage(errors, caught instanceof Error ? caught.message : "internal"));
    } finally {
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

  const canDisconnectOrCancel = owner && !disabled && (active ? disconnectAllowed : polling);
  const showDisconnectBlockedNote = owner && !disabled && active && !disconnectAllowed;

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
          <MerchantNotice className={styles.noticeIsolate} tone={status.connection?.buyerLink ? "success" : "warning"}>
            {status.connection?.buyerLink ? copy.connectionActive : v2Copy.activeWithoutLinkNotice}
          </MerchantNotice>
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
                <a
                  className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                  href={status.connection.buyerLink}
                  target="_blank"
                  rel="noreferrer"
                >
                  <MerchantIcon name="externalLink" size={16} />
                  <span>{v2Copy.openStoreBotLink}</span>
                </a>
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
                      disabled={pending !== null}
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
                      <a
                        className={`button ${styles.actionBtn} ${styles.actionPrimary}`}
                        href={attempt.deepLink}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <MerchantIcon name="externalLink" size={16} />
                        <span>{copy.openTelegram}</span>
                      </a>
                    ) : null}
                    <button
                      type="button"
                      className={`button button-secondary ${styles.actionBtn} ${styles.actionSecondary}`}
                      disabled={checking}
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

              {!managed && ["expired", "ambiguous", "superseded"].includes(attempt.state) ? (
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

          {!managed && (!attempt || ["expired", "ambiguous", "superseded"].includes(attempt.state)) ? (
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
                  disabled={pending !== null}
                  aria-busy={pending === "link" ? true : undefined}
                >
                  {pending === "link" ? copy.creating : copy.create}
                </button>
              </div>
            </form>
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
            onClick={() => {
              setDisconnectError(null);
              setDisconnectOpen(true);
            }}
            disabled={pending !== null}
            data-merchant-v2="m77-disconnect-trigger"
          >
            <MerchantIcon name="unlink" size={16} />
            <span>{active ? v2Copy.disconnectOpenStorefront : v2Copy.cancelAttemptStorefront}</span>
          </button>
        </div>
      ) : null}

      {error ? (
        <p className={`form-error ${styles.legacyNoticeOverride}`} data-tone="error" role="alert">
          {error}
        </p>
      ) : null}

      {!active && approved && !managed ? (
        <p className={`form-note ${styles.mutedText}`}>{copy.approvalNote}</p>
      ) : null}

      <MerchantBottomSheet
        open={disconnectOpen}
        onClose={() => {
          if (pending === "disconnect") return;
          setDisconnectOpen(false);
        }}
        title={active ? v2Copy.disconnectTitleStorefront : v2Copy.cancelAttemptStorefront}
        closeLabel={v2Copy.closeLabel}
        footer={
          <div className={styles.sheetFooterRow}>
            <MerchantButton
              variant="secondary"
              disabled={pending === "disconnect"}
              onClick={() => setDisconnectOpen(false)}
            >
              {v2Copy.keepConnected}
            </MerchantButton>
            <MerchantButton
              variant="destructive"
              loading={pending === "disconnect"}
              onClick={() => void performDisconnect()}
              data-merchant-v2="m77-disconnect-confirm"
            >
              {active ? v2Copy.disconnectConfirmStorefront : v2Copy.cancelAttemptStorefront}
            </MerchantButton>
          </div>
        }
      >
        <div className={styles.sheetStack} data-merchant-v2="m77-disconnect-sheet">
          <p className={styles.bodyText}>{v2Copy.disconnectBodyStorefront}</p>
          <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
            {v2Copy.disconnectImpactStorefront}
          </MerchantNotice>
          {disconnectError ? (
            <MerchantNotice className={styles.noticeIsolate} tone="error" icon="error">
              <p className={styles.bodyText}>{disconnectError}</p>
              <p className={styles.mutedText}>{v2Copy.uncertainActionHint}</p>
            </MerchantNotice>
          ) : null}
        </div>
      </MerchantBottomSheet>
    </section>
  );
}
