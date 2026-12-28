"use client";

import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2ConversationsCopy } from "@/i18n/merchant-v2-conversations";
import type { ConversationReadOnlyReason } from "@/shared/conversation-availability";
import { ApiClientError, getJson, postJson } from "@/ui/api";
import { conversationBuyerLabel, formatConversationTime } from "@/ui/conversation-context";
import type {
  ConversationDto,
  ConversationStatus,
  MessageDto,
  RouteReadinessDto,
} from "@/ui/conversation-types";
import { errorMessage } from "@/ui/error-message";
import { useMerchantOnline } from "@/ui/merchant-online";
import { useWorkspaceSlot } from "@/ui/workspace-drafts";
import { MerchantButton, MerchantIcon, MerchantNotice } from "../index";
import { ConversationStateBadgeV2, DeliveryBadgeV2 } from "./conversation-badges-v2";
import styles from "./conversations.module.css";

type HistoryResponse = {
  conversation: ConversationDto;
  messages: MessageDto[];
  nextCursor: string | null;
  readiness: RouteReadinessDto;
  readOnly: boolean;
  readOnlyReason: ConversationReadOnlyReason;
};

type SendResponse = {
  message: MessageDto;
  replayed: boolean;
  conversation: ConversationDto;
};

type StatusResponse = {
  status: ConversationStatus;
  version: number;
  conversation: ConversationDto;
};

type Submission = { text: string; parentId: string; operationKey: string };
type ReplyDraft = { text: string; replyToId: string | null; attempt: Submission | null };

type Action = "send" | "retryDelivery" | "close" | "reopen" | "older" | "refresh";
type HistoryPosition = "latest" | { element: Element; offset: number };

const REPLY_MAX_LENGTH = 1500;

function truncate(value: string, limit: number): string {
  const trimmed = value.replace(/\s+/gu, " ").trim();
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit - 1)}…`;
}

function replyNotice(
  message: MessageDto,
  copy: ConversationsCopy,
): { tone: "success" | "info" | "warning"; text: string } {
  if (message.delivery.status === "unknown") {
    return { tone: "warning", text: copy.composer.savedUnknown };
  }
  if (message.delivery.status === "failed") {
    return {
      tone: "warning",
      text:
        message.delivery.failure === "no_route"
          ? copy.composer.savedNoRoute
          : copy.composer.savedFailed,
    };
  }
  if (message.delivery.status === "pending" || message.delivery.status === "claimed") {
    return { tone: "info", text: copy.composer.savedPending };
  }
  return { tone: "success", text: copy.composer.saved };
}

/**
 * Unified Merchant V2 conversation thread covering M38 (Product), M39 (Order/Cart/Store),
 * M40 (Delivery Failure & Unknown Outcome), and M41 (Closed Conversation).
 */
export function ConversationThreadV2({
  locale,
  storeId,
  csrf,
  copy,
  v2Copy,
  initialConversation,
  initialMessages,
  initialNextCursor,
  initialBuyerRouteReady,
  readOnly: initialReadOnly,
  readOnlyReason: initialReadOnlyReason,
}: {
  locale: Locale;
  storeId: string;
  csrf: string;
  copy: ConversationsCopy;
  v2Copy: MerchantV2ConversationsCopy;
  initialConversation: ConversationDto;
  initialMessages: MessageDto[];
  initialNextCursor: string | null;
  initialBuyerRouteReady: boolean;
  readOnly: boolean;
  readOnlyReason: ConversationReadOnlyReason;
}) {
  const [conversation, setConversation] = useState(initialConversation);
  const [messages, setMessages] = useState(initialMessages);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [buyerRouteReady, setBuyerRouteReady] = useState(initialBuyerRouteReady);
  const [availability, setAvailability] = useState({
    readOnly: initialReadOnly,
    readOnlyReason: initialReadOnlyReason,
  });
  const { readOnly, readOnlyReason } = availability;

  const slot = useWorkspaceSlot<ReplyDraft>(`reply:${initialConversation.id}`);
  const [retained] = useState(() => (initialReadOnly ? undefined : slot.read()));
  const [draft, setDraft] = useState(retained?.text ?? "");
  const [replyToId, setReplyToId] = useState<string | null>(retained?.replyToId ?? null);
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<{ action: Action; text: string; messageId?: string } | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "info" | "warning"; text: string } | null>(null);
  const [historyNotice, setHistoryNotice] = useState("");

  const busy = useRef(false);
  const submission = useRef<Submission | null>(retained?.attempt ?? null);
  const retryRequests = useRef(new Map<string, string>());
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const history = useRef<HTMLDivElement | null>(null);
  const position = useRef<HistoryPosition | null>("latest");
  const statusButton = useRef<HTMLButtonElement | null>(null);
  const focusStatus = useRef(false);

  const online = useMerchantOnline();
  const closed = conversation.status === "closed";
  const canWrite = !readOnly && !closed;
  const byId = new Map(messages.map((message) => [message.id, message]));
  const replyTarget = replyToId ? byId.get(replyToId) : null;
  const parentId = replyToId ?? messages[messages.length - 1]?.id ?? null;
  const baseUrl = `/api/stores/${storeId}/conversations/${conversation.id}`;
  const buyer = conversationBuyerLabel(conversation, copy);
  const historyError = error?.action === "older" || error?.action === "refresh";

  useLayoutEffect(() => {
    const viewport = history.current;
    const saved = position.current;
    position.current = null;
    if (!viewport || !saved) return;
    if (saved === "latest") viewport.scrollTop = viewport.scrollHeight;
    else if (saved.element.isConnected) {
      viewport.scrollTop +=
        saved.element.getBoundingClientRect().top -
        viewport.getBoundingClientRect().top -
        saved.offset;
    }
  }, [messages]);

  useLayoutEffect(() => {
    if (focusStatus.current) {
      focusStatus.current = false;
      statusButton.current?.focus();
    }
  }, [closed]);

  function mergeHistory(incoming: MessageDto[], followLatest = false) {
    const viewport = history.current;
    if (viewport) {
      const atEnd = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 12;
      if (followLatest && atEnd) position.current = "latest";
      else {
        const top = viewport.getBoundingClientRect().top;
        const element = Array.from(viewport.querySelectorAll("[data-message-id]")).find(
          (item) => item.getBoundingClientRect().bottom > top,
        );
        if (element) position.current = { element, offset: element.getBoundingClientRect().top - top };
      }
    }
    const merged = new Map(byId);
    for (const message of incoming) merged.set(message.id, message);
    setMessages([...merged.values()].sort((left, right) => left.seq - right.seq));
  }

  function fail(action: Action, caught: unknown, messageId?: string) {
    const code = caught instanceof ApiClientError ? caught.code : "internal";
    const text =
      (code === "network" || code === "internal") && action === "refresh"
        ? copy.detail.refreshError
        : (code === "network" || code === "internal") && action === "older"
          ? copy.detail.olderError
          : errorMessage(copy.errors, code);
    setError({ action, text, messageId });
  }

  function begin(action: Action) {
    busy.current = true;
    setPending(action);
    setError(null);
    setNotice(null);
    setHistoryNotice("");
  }

  function finish() {
    busy.current = false;
    setPending(null);
  }

  function resetSubmission() {
    submission.current = null;
  }

  function retain(text: string, target: string | null) {
    if (text.length) slot.write({ text, replyToId: target, attempt: submission.current });
    else slot.clear();
  }

  function changeDraft(value: string) {
    if (busy.current) return;
    setDraft(value);
    if (submission.current?.text !== value.trim()) resetSubmission();
    retain(value, replyToId);
    setError(null);
    setNotice(null);
  }

  function chooseReply(message: MessageDto) {
    if (busy.current) return;
    if ((submission.current?.parentId ?? replyToId) !== message.id) resetSubmission();
    setReplyToId(message.id);
    retain(draft, message.id);
    setError(null);
    setNotice(null);
    textarea.current?.focus();
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!navigator.onLine || busy.current || !canWrite) return;
    const text = draft.trim();
    if (!text) {
      setError({ action: "send", text: copy.errors.text_required });
      return;
    }
    if (!parentId) {
      setError({ action: "send", text: copy.errors.internal });
      return;
    }
    begin("send");
    submission.current ??= { text, parentId, operationKey: crypto.randomUUID() };
    retain(draft, replyToId);
    const submittedKey = submission.current.operationKey;
    try {
      const result = await postJson<SendResponse>(`${baseUrl}/messages`, submission.current, { csrf });
      setConversation(result.conversation);
      mergeHistory([result.message], true);
      if (slot.read()?.attempt?.operationKey === submittedKey) slot.clear();
      setDraft("");
      setReplyToId(null);
      resetSubmission();
      setNotice(replyNotice(result.message, copy));
    } catch (caught) {
      // Preserve draft + operationKey + parentId for safe idempotent retry.
      fail("send", caught);
    } finally {
      finish();
    }
  }

  async function retryDelivery(message: MessageDto) {
    if (
      !navigator.onLine ||
      busy.current ||
      !canWrite ||
      !buyerRouteReady ||
      !message.canRetryDelivery ||
      message.senderRole !== "merchant" ||
      message.delivery.status !== "failed"
    ) {
      return;
    }
    const operationKey = retryRequests.current.get(message.id) ?? crypto.randomUUID();
    retryRequests.current.set(message.id, operationKey);
    begin("retryDelivery");
    try {
      const result = await postJson<{ message: MessageDto; queued: boolean; replayed: boolean }>(
        `${baseUrl}/messages/${message.id}/retry`,
        { operationKey },
        { csrf, timeoutMs: 25_000 },
      );
      retryRequests.current.delete(message.id);
      mergeHistory([result.message]);
      setNotice(
        !result.queued && !result.replayed && result.message.delivery.status === "failed"
          ? { tone: "warning", text: copy.delivery.retryUnavailable }
          : replyNotice(result.message, copy),
      );
    } catch (caught) {
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      if (code === "network" || code === "internal" || code === "offline_before_send") {
        setError({ action: "retryDelivery", text: copy.delivery.retryUnconfirmed, messageId: message.id });
      } else {
        retryRequests.current.delete(message.id);
        fail("retryDelivery", caught, message.id);
      }
    } finally {
      finish();
    }
  }

  async function loadOlder() {
    if (!nextCursor || busy.current) return;
    begin("older");
    try {
      const page = await getJson<HistoryResponse>(`${baseUrl}?cursor=${encodeURIComponent(nextCursor)}`);
      mergeHistory(page.messages);
      setConversation(page.conversation);
      setNextCursor(page.nextCursor);
      setBuyerRouteReady(page.readiness.buyerReply.status === "ready");
      setAvailability({ readOnly: page.readOnly, readOnlyReason: page.readOnlyReason });
      setHistoryNotice(copy.detail.olderLoaded);
    } catch (caught) {
      fail("older", caught);
    } finally {
      finish();
    }
  }

  async function refresh() {
    if (busy.current) return;
    begin("refresh");
    try {
      const page = await getJson<HistoryResponse>(baseUrl);
      const refreshed = [...page.messages];
      const oldestLoaded = messages[0]?.seq;
      let older = page;
      while (
        oldestLoaded !== undefined &&
        older.nextCursor &&
        (older.messages[0]?.seq ?? Infinity) > oldestLoaded
      ) {
        older = await getJson<HistoryResponse>(`${baseUrl}?cursor=${encodeURIComponent(older.nextCursor)}`);
        refreshed.push(...older.messages);
      }
      setConversation(page.conversation);
      mergeHistory(refreshed, true);
      setNextCursor(older.nextCursor);
      setBuyerRouteReady(page.readiness.buyerReply.status === "ready");
      setAvailability({ readOnly: page.readOnly, readOnlyReason: page.readOnlyReason });
      setHistoryNotice(copy.detail.historyUpdated);
    } catch (caught) {
      fail("refresh", caught);
    } finally {
      finish();
    }
  }

  async function changeStatus(action: "close" | "reopen", fromComposer = false) {
    if (!navigator.onLine || busy.current || readOnly) return;
    begin(action);
    try {
      const result = await postJson<StatusResponse>(
        `${baseUrl}/status`,
        { action, expectedVersion: conversation.version },
        { csrf },
      );
      focusStatus.current = fromComposer;
      setConversation(result.conversation);
      setNotice({
        tone: "success",
        text: action === "close" ? copy.actions.closedNotice : copy.actions.reopenedNotice,
      });
    } catch (caught) {
      fail(action, caught);
    } finally {
      finish();
    }
  }

  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!event.nativeEvent.isComposing && (event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <div
      className={`conversation-thread ${styles.threadShell}`}
      data-conversation-id={conversation.id}
      data-merchant-v2="conversation-thread"
    >
      <section className={styles.historyCard} aria-labelledby="thread-history-title">
        <div className={styles.historyToolbar}>
          <h2 id="thread-history-title" className={styles.sectionTitle}>
            {copy.detail.historyTitle}
          </h2>
          <div className="conversation-toolbar-state">
            <ConversationStateBadgeV2 status={conversation.status} copy={copy} />
          </div>
          {canWrite ? (
            <MerchantButton
              variant="secondary"
              compact
              onClick={() => textarea.current?.focus()}
              data-merchant-v2="thread-jump-reply"
            >
              {copy.composer.label}
            </MerchantButton>
          ) : null}
        </div>

        {readOnly ? (
          <MerchantNotice className={`form-notice ${styles.noticeIsolate}`} tone="warning" icon="lock" data-merchant-v2="thread-readonly-notice">
            {readOnlyReason === "viewer"
              ? copy.viewerReadOnly
              : readOnlyReason === "draft"
                ? copy.draftReadOnly
                : copy.detail.readOnly}
          </MerchantNotice>
        ) : null}

        <div role="status" className={styles.noteText}>
          {historyNotice}
        </div>
        {historyError ? (
          <MerchantNotice tone="error" icon="error">
            {error.text}
          </MerchantNotice>
        ) : null}

        <div
          ref={history}
          className={`conversation-history ${styles.historyViewport}`}
          role="region"
          aria-labelledby="thread-history-title"
          aria-busy={pending === "older" || pending === "refresh"}
          tabIndex={0}
        >
          {messages.length === 0 ? (
            <p className={styles.noteText}>{copy.detail.noMessages}</p>
          ) : (
            <ol
              className={`message-list ${styles.messageList}`}
              aria-label={copy.detail.historyTitle}
              data-testid="conversation-messages"
            >
              {messages.map((message) => {
                const parent = message.parentId ? byId.get(message.parentId) : null;
                const isMerchant = message.senderRole === "merchant";
                const showRetry =
                  canWrite &&
                  buyerRouteReady &&
                  isMerchant &&
                  message.delivery.status === "failed" &&
                  Boolean(message.canRetryDelivery);

                return (
                  <li
                    key={message.id}
                    className={`message message-${message.senderRole} ${styles.bubble} ${isMerchant ? styles.bubbleMerchant : styles.bubbleBuyer}`}
                    data-message-id={message.id}
                    data-delivery-status={message.delivery.status}
                  >
                    <div className={styles.bubbleMeta}>
                      <bdi className={styles.bubbleSender}>
                        {isMerchant ? copy.inbox.you : buyer}
                      </bdi>
                      <time dateTime={message.createdAt}>
                        {formatConversationTime(message.createdAt, locale)}
                      </time>
                    </div>

                    {message.parentId ? (
                      parent ? (
                        <blockquote className={styles.bubbleQuote} dir="auto">
                          {truncate(parent.text, 120)}
                        </blockquote>
                      ) : (
                        <p className={styles.bubbleQuote}>{copy.detail.earlierReply}</p>
                      )
                    ) : null}

                    <p className={`message-text ${styles.bubbleText}`} dir="auto">
                      {message.text}
                    </p>

                    <div className={styles.bubbleFooter}>
                      <DeliveryBadgeV2
                        status={message.delivery.status}
                        failure={message.delivery.failure}
                        recipientRole={isMerchant ? "buyer" : "merchant"}
                        copy={copy}
                      />
                      {showRetry ? (
                        <button
                          className={styles.bubbleActionBtn}
                          type="button"
                          disabled={!online || pending !== null}
                          onClick={() => void retryDelivery(message)}
                          data-merchant-v2="message-retry-delivery"
                        >
                          <MerchantIcon name="refresh" size={14} />
                          <span>{copy.delivery.retryAction}</span>
                        </button>
                      ) : null}
                      {canWrite ? (
                        <button
                          className={styles.bubbleActionBtn}
                          type="button"
                          onClick={() => chooseReply(message)}
                          aria-disabled={pending !== null}
                          data-merchant-v2="message-reply-action"
                        >
                          {copy.composer.reply}
                        </button>
                      ) : null}
                    </div>

                    {message.delivery.status === "unknown" ? (
                      <p className={styles.noteText} data-merchant-v2="message-unknown-hint">
                        {copy.delivery.unknownHint}
                      </p>
                    ) : null}

                    {error?.action === "retryDelivery" && error.messageId === message.id ? (
                      <MerchantNotice tone="error" icon="error">
                        {error.text}
                      </MerchantNotice>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </section>

      {notice ? (
        <MerchantNotice
          className={`state-message state-message-${notice.tone} ${styles.noticeIsolate}`}
          tone={notice.tone}
          data-merchant-v2="thread-status-notice"
        >
          {notice.text}
        </MerchantNotice>
      ) : null}
      {error && !historyError && error.action !== "retryDelivery" ? (
        <MerchantNotice
          className={`state-message state-message-error ${styles.noticeIsolate}`}
          tone="error"
          icon="error"
          data-merchant-v2="thread-error-notice"
        >
          {error.text}
        </MerchantNotice>
      ) : null}

      {readOnly ? null : closed ? (
        <section
          className={`composer-closed ${styles.closedCard}`}
          aria-labelledby="composer-closed-title"
          data-merchant-v2="m41-closed-conversation"
        >
          <h2 id="composer-closed-title" className={styles.sectionTitle}>
            {copy.composer.reopenToReply}
          </h2>
          <MerchantNotice tone="info" icon="lock">
            {copy.composer.closedNotice} {v2Copy.closedHistoryNote}
          </MerchantNotice>
          <MerchantButton
            variant="primary"
            onClick={() => changeStatus("reopen", true)}
            aria-disabled={!online || pending !== null}
            aria-busy={pending === "reopen"}
            data-merchant-v2="m41-reopen-button"
          >
            {pending === "reopen" ? copy.actions.reopening : copy.actions.reopen}
          </MerchantButton>
        </section>
      ) : (
        <form
          className={`composer ${styles.composerCard}`}
          onSubmit={send}
          data-testid="conversation-composer"
          data-merchant-v2="conversation-composer"
        >
          <div className={styles.composerHeader}>
            <label className={styles.composerLabel} htmlFor="conversation-reply">
              {copy.composer.label}
            </label>
            <span className={styles.charCount} dir="ltr">
              {draft.length} / {REPLY_MAX_LENGTH}
            </span>
          </div>

          {!online ? (
            <MerchantNotice tone="warning" icon="warning" data-merchant-v2="composer-offline-notice">
              {v2Copy.offlineComposerHint}
            </MerchantNotice>
          ) : null}

          {replyToId ? (
            <div className={`reply-context ${styles.replyChip}`} data-merchant-v2="composer-reply-context">
              <span>
                {copy.composer.replyTo}:{" "}
                <span dir="auto">
                  {replyTarget
                    ? truncate(replyTarget.text, 120)
                    : locale === "ar"
                      ? "رسالة أقدم"
                      : "An earlier message"}
                </span>
              </span>
              <button
                className={styles.bubbleActionBtn}
                type="button"
                aria-disabled={pending !== null}
                onClick={() => {
                  if (busy.current) return;
                  setReplyToId(null);
                  resetSubmission();
                  retain(draft, null);
                  textarea.current?.focus();
                }}
                aria-label={copy.composer.cancelReply}
              >
                {copy.composer.cancelReply}
              </button>
            </div>
          ) : null}

          {!buyerRouteReady ? (
            <MerchantNotice tone="warning" icon="warning">
              {copy.readiness.buyerUnavailable} {v2Copy.replySavedNotDelivered}
            </MerchantNotice>
          ) : null}

          <textarea
            ref={textarea}
            id="conversation-reply"
            className={styles.composerInput}
            dir="auto"
            value={draft}
            maxLength={REPLY_MAX_LENGTH}
            rows={3}
            placeholder={copy.composer.placeholder}
            onChange={(event) => changeDraft(event.target.value)}
            onKeyDown={onComposerKeyDown}
            readOnly={pending !== null}
            aria-describedby="conversation-reply-hint"
            aria-keyshortcuts="Control+Enter Meta+Enter"
          />

          <div className={styles.composerFooter}>
            <p className={styles.noteText} id="conversation-reply-hint">
              {copy.composer.limitHint}
            </p>
            <MerchantButton
              type="submit"
              variant="primary"
              aria-disabled={!online || pending !== null || draft.trim().length === 0}
              aria-busy={pending === "send"}
              data-merchant-v2="composer-send-button"
            >
              {pending === "send" ? copy.composer.sending : copy.composer.send}
            </MerchantButton>
          </div>
        </form>
      )}

      <section aria-label={copy.detail.options} style={{ display: "grid", gap: "var(--mv2-space-xs)" }}>
        <div className={styles.toolsBar}>
          {nextCursor || initialNextCursor ? (
            <MerchantButton
              variant="secondary"
              compact
              onClick={loadOlder}
              aria-disabled={pending !== null || !nextCursor}
              aria-busy={pending === "older"}
              data-merchant-v2="thread-load-older"
            >
              {pending === "older"
                ? copy.detail.olderLoading
                : nextCursor
                  ? copy.detail.loadOlder
                  : copy.detail.noOlder}
            </MerchantButton>
          ) : null}
          <MerchantButton
            variant="secondary"
            compact
            onClick={() => {
              const viewport = history.current;
              if (viewport) {
                viewport.scrollTop = viewport.scrollHeight;
                viewport.focus();
                viewport.scrollIntoView({ block: "nearest" });
              }
            }}
            data-merchant-v2="thread-jump-latest"
          >
            {copy.detail.latest}
          </MerchantButton>
          <MerchantButton
            variant="secondary"
            compact
            onClick={refresh}
            aria-disabled={pending !== null}
            aria-busy={pending === "refresh"}
            data-merchant-v2="thread-refresh"
          >
            <MerchantIcon name="refresh" size={16} />
            <span>{pending === "refresh" ? copy.detail.refreshing : copy.detail.refresh}</span>
          </MerchantButton>
          {!readOnly ? (
            <MerchantButton
              ref={statusButton}
              variant="secondary"
              compact
              onClick={() => changeStatus(closed ? "reopen" : "close")}
              aria-disabled={!online || pending !== null}
              aria-busy={pending === "close" || pending === "reopen"}
              data-merchant-v2="thread-toggle-status"
            >
              {closed
                ? pending === "reopen"
                  ? copy.actions.reopening
                  : copy.actions.reopen
                : pending === "close"
                  ? copy.actions.closing
                  : copy.actions.close}
            </MerchantButton>
          ) : null}
        </div>
        <p className={styles.noteText}>
          {copy.detail.lastActivity}:{" "}
          <time dateTime={conversation.lastActivityAt}>
            {formatConversationTime(conversation.lastActivityAt, locale)}
          </time>
        </p>
        <p className={styles.noteText}>{copy.detail.historyHint}</p>
      </section>
    </div>
  );
}
