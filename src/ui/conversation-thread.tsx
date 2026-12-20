"use client";

import type { ConversationReadOnlyReason } from "@/shared/conversation-availability";
import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { ConversationsCopy } from "@/i18n/conversations";
import { ApiClientError, getJson, postJson } from "./api";
import { ConversationStateBadge, DeliveryBadge } from "./conversation-badges";
import { conversationBuyerLabel, formatConversationTime } from "./conversation-context";
import type {
  ConversationDto,
  ConversationStatus,
  MessageDto,
  RouteReadinessDto,
} from "./conversation-types";
import { errorMessage } from "./error-message";
import { useMerchantOnline } from "./merchant-online";
import { useWorkspaceSlot } from "./workspace-drafts";
import { StateMessage } from "./state-message";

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

function truncate(value: string, limit: number): string {
  const trimmed = value.replace(/\s+/gu, " ").trim();
  return trimmed.length <= limit ? trimmed : `${trimmed.slice(0, limit - 1)}…`;
}

function replyNotice(
  message: MessageDto,
  copy: ConversationsCopy,
): { kind: "success" | "info" | "warning"; text: string } {
  if (message.delivery.status === "unknown") {
    return { kind: "warning", text: copy.composer.savedUnknown };
  }
  if (message.delivery.status === "failed") {
    return {
      kind: "warning",
      text: message.delivery.failure === "no_route"
        ? copy.composer.savedNoRoute
        : copy.composer.savedFailed,
    };
  }
  if (message.delivery.status === "pending" || message.delivery.status === "claimed") {
    return { kind: "info", text: copy.composer.savedPending };
  }
  return { kind: "success", text: copy.composer.saved };
}

export function ConversationThread({
  locale,
  storeId,
  csrf,
  copy,
  initialConversation,
  initialMessages,
  initialNextCursor,
  initialBuyerRouteReady,
  readOnly: initialReadOnly,
  readOnlyReason: initialReadOnlyReason,
}: {
  locale: "ar" | "en";
  storeId: string;
  csrf: string;
  copy: ConversationsCopy;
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
  const [availability, setAvailability] = useState({ readOnly: initialReadOnly, readOnlyReason: initialReadOnlyReason });
  const { readOnly, readOnlyReason } = availability;
  const slot = useWorkspaceSlot<ReplyDraft>(`reply:${initialConversation.id}`);
  const [retained] = useState(() => initialReadOnly ? undefined : slot.read());
  const [draft, setDraft] = useState(retained?.text ?? "");
  const [replyToId, setReplyToId] = useState<string | null>(retained?.replyToId ?? null);
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<{ action: Action; text: string } | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "info" | "warning"; text: string } | null>(null);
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
      viewport.scrollTop += saved.element.getBoundingClientRect().top -
        viewport.getBoundingClientRect().top - saved.offset;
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
        const element = Array.from(viewport.querySelectorAll("[data-message-id]"))
          .find((item) => item.getBoundingClientRect().bottom > top);
        if (element) position.current = { element, offset: element.getBoundingClientRect().top - top };
      }
    }
    const merged = new Map(byId);
    for (const message of incoming) merged.set(message.id, message);
    setMessages([...merged.values()].sort((left, right) => left.seq - right.seq));
  }

  function fail(action: Action, caught: unknown) {
    const code = caught instanceof ApiClientError ? caught.code : "internal";
    const text = (code === "network" || code === "internal") && action === "refresh"
      ? copy.detail.refreshError
      : (code === "network" || code === "internal") && action === "older"
        ? copy.detail.olderError
        : errorMessage(copy.errors, code);
    setError({ action, text });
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
      // Keep the draft and the operation key so a retry of the same request
      // returns the original message instead of creating a duplicate.
      fail("send", caught);
    } finally {
      finish();
    }
  }

  async function retryDelivery(message: MessageDto) {
    if (!navigator.onLine || busy.current || !canWrite || !buyerRouteReady ||
        !message.canRetryDelivery || message.senderRole !== "merchant" || message.delivery.status !== "failed") return;
    const operationKey = retryRequests.current.get(message.id) ?? crypto.randomUUID();
    retryRequests.current.set(message.id, operationKey);
    begin("retryDelivery");
    try {
      const result = await postJson<{ message: MessageDto; queued: boolean; replayed: boolean }>(
        `${baseUrl}/messages/${message.id}/retry`, { operationKey }, { csrf, timeoutMs: 25_000 },
      );
      retryRequests.current.delete(message.id);
      mergeHistory([result.message]);
      setNotice(!result.queued && !result.replayed && result.message.delivery.status === "failed"
        ? { kind: "warning", text: copy.delivery.retryUnavailable }
        : replyNotice(result.message, copy));
    } catch (caught) {
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      if (code === "network" || code === "internal" || code === "offline_before_send") {
        setError({ action: "retryDelivery", text: copy.delivery.retryUnconfirmed });
      } else {
        retryRequests.current.delete(message.id);
        fail("retryDelivery", caught);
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
      // Walk back to the loaded boundary so live arrivals cannot leave a gap
      // or discard a selected reply target. Refresh delivery on those pages too.
      while (oldestLoaded !== undefined && older.nextCursor &&
        (older.messages[0]?.seq ?? Infinity) > oldestLoaded) {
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
      const result = await postJson<StatusResponse>(`${baseUrl}/status`, {
        action,
        expectedVersion: conversation.version,
      }, { csrf });
      focusStatus.current = fromComposer;
      setConversation(result.conversation);
      setNotice({ kind: "success", text: action === "close" ? copy.actions.closedNotice : copy.actions.reopenedNotice });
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
    <div className="conversation-thread" data-conversation-id={conversation.id}>
      <section className="panel thread-panel" aria-labelledby="thread-history-title">
        <div className="conversation-toolbar">
          <h2 id="thread-history-title">{copy.detail.historyTitle}</h2>
          <div className="conversation-toolbar-state"><ConversationStateBadge status={conversation.status} copy={copy} /></div>
          {canWrite ? (
            <button className="button button-small button-secondary thread-jump-reply" type="button"
              onClick={() => textarea.current?.focus()}>
              {copy.composer.label}
            </button>
          ) : null}
        </div>
        {readOnly ? <p className="form-notice">{readOnlyReason === "viewer" ? copy.viewerReadOnly : readOnlyReason === "draft" ? copy.draftReadOnly : copy.detail.readOnly}</p> : null}
        <div role="status" className="conversation-history-notice">{historyNotice}</div>
        {historyError ? <StateMessage kind="error">{error.text}</StateMessage> : null}
        <div ref={history} className="conversation-history" role="region"
          aria-labelledby="thread-history-title" aria-busy={pending === "older" || pending === "refresh"} tabIndex={0}>
          {messages.length === 0 ? (
            <p className="muted">{copy.detail.noMessages}</p>
          ) : (
            <ol className="message-list" aria-label={copy.detail.historyTitle} data-testid="conversation-messages">
              {messages.map((message) => {
                const parent = message.parentId ? byId.get(message.parentId) : null;
                return (
                  <li
                    key={message.id}
                    className={`message message-${message.senderRole}`}
                    data-message-id={message.id}
                    data-delivery-status={message.delivery.status}
                  >
                    <div className="message-meta">
                      <bdi className="message-sender">
                        {message.senderRole === "merchant" ? copy.inbox.you : buyer}
                      </bdi>
                      <time dateTime={message.createdAt}>{formatConversationTime(message.createdAt, locale)}</time>
                    </div>
                    {message.parentId ? (
                      parent ? <blockquote className="message-quote" dir="auto">{truncate(parent.text, 120)}</blockquote>
                        : <p className="message-quote">{copy.detail.earlierReply}</p>
                    ) : null}
                    <p className="message-text" dir="auto">{message.text}</p>
                    <div className="message-footer">
                      <DeliveryBadge
                        status={message.delivery.status}
                        failure={message.delivery.failure}
                        recipientRole={message.senderRole === "buyer" ? "merchant" : "buyer"}
                        copy={copy}
                      />
                      {canWrite && buyerRouteReady && message.senderRole === "merchant" &&
                        message.delivery.status === "failed" && message.canRetryDelivery ? (
                        <button className="text-link message-reply" type="button" disabled={!online || pending !== null}
                          onClick={() => void retryDelivery(message)}>
                          {copy.delivery.retryAction}
                        </button>
                      ) : null}
                      {canWrite ? (
                        <button
                          className="text-link message-reply"
                          type="button"
                          onClick={() => chooseReply(message)}
                          aria-disabled={pending !== null}
                        >
                          {copy.composer.reply}
                        </button>
                      ) : null}
                    </div>
                    {message.delivery.status === "unknown" ? (
                      <p className="message-delivery-hint">{copy.delivery.unknownHint}</p>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </section>

      <div className="thread-messages">
        {notice ? <StateMessage kind={notice.kind}>{notice.text}</StateMessage> : null}
        {error && !historyError ? <StateMessage kind="error">{error.text}</StateMessage> : null}
      </div>
      {readOnly ? null : closed ? (
        <section className="panel composer-closed" aria-labelledby="composer-closed-title">
          <h2 id="composer-closed-title">{copy.composer.reopenToReply}</h2>
          <p className="form-notice">{copy.composer.closedNotice}</p>
          <button
            className="button"
            type="button"
            onClick={() => changeStatus("reopen", true)}
            aria-disabled={!online || pending !== null}
            aria-busy={pending === "reopen"}
          >
            {pending === "reopen" ? copy.actions.reopening : copy.actions.reopen}
          </button>
        </section>
      ) : (
        <form className="panel composer" onSubmit={send} data-testid="conversation-composer">
          <div className="composer-heading">
            <label className="composer-label" htmlFor="conversation-reply">{copy.composer.label}</label>
            <span className="form-note" dir="ltr">{draft.length} / 1500</span>
          </div>
          {replyToId ? (
            <div className="reply-context">
              <span>
                {copy.composer.replyTo}: <span dir="auto">{replyTarget ? truncate(replyTarget.text, 120) : locale === "ar" ? "رسالة أقدم" : "An earlier message"}</span>
              </span>
              <button
                className="text-link"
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
          {!buyerRouteReady ? <p className="form-note">{copy.readiness.buyerUnavailable}</p> : null}
          <textarea
            ref={textarea}
            id="conversation-reply"
            dir="auto"
            value={draft}
            maxLength={1500}
            rows={3}
            placeholder={copy.composer.placeholder}
            onChange={(event) => changeDraft(event.target.value)}
            onKeyDown={onComposerKeyDown}
            readOnly={pending !== null}
            aria-describedby="conversation-reply-hint"
            aria-keyshortcuts="Control+Enter Meta+Enter"
          />
          <div className="composer-footer">
            <p className="form-note" id="conversation-reply-hint">{copy.composer.limitHint}</p>
            <button
              className="button"
              type="submit"
              aria-disabled={!online || pending !== null || draft.trim().length === 0}
              aria-busy={pending === "send"}
            >
              {pending === "send" ? copy.composer.sending : copy.composer.send}
            </button>
          </div>
        </form>
      )}
      <section className="thread-tools" aria-label={copy.detail.options}>
        <div className="conversation-actions">
          {nextCursor || initialNextCursor ? (
            <button
              className="button button-small button-secondary"
              type="button"
              onClick={loadOlder}
              aria-disabled={pending !== null || !nextCursor}
              aria-busy={pending === "older"}
            >
              {pending === "older" ? copy.detail.olderLoading : nextCursor ? copy.detail.loadOlder : copy.detail.noOlder}
            </button>
          ) : null}
          <button className="button button-small button-secondary" type="button"
            onClick={() => {
              const viewport = history.current;
              if (viewport) {
                viewport.scrollTop = viewport.scrollHeight;
                viewport.focus();
                viewport.scrollIntoView({ block: "nearest" });
              }
            }}>
            {copy.detail.latest}
          </button>
          <button
            className="button button-small button-secondary"
            type="button"
            onClick={refresh}
            aria-disabled={pending !== null}
            aria-busy={pending === "refresh"}
          >
            {pending === "refresh" ? copy.detail.refreshing : copy.detail.refresh}
          </button>
          {!readOnly ? (
            <button
              ref={statusButton}
              className="button button-small button-secondary"
              type="button"
              onClick={() => changeStatus(closed ? "reopen" : "close")}
              aria-disabled={!online || pending !== null}
              aria-busy={pending === "close" || pending === "reopen"}
            >
              {closed
                ? pending === "reopen" ? copy.actions.reopening : copy.actions.reopen
                : pending === "close" ? copy.actions.closing : copy.actions.close}
            </button>
          ) : null}
        </div>
        <p className="form-note">{copy.detail.lastActivity}: <time dateTime={conversation.lastActivityAt}>{formatConversationTime(conversation.lastActivityAt, locale)}</time></p>
        <p className="form-note">{copy.detail.historyHint}</p>
      </section>
    </div>
  );
}
