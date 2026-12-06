"use client";

import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { ConversationsCopy } from "@/i18n/conversations";
import { ApiClientError, getJson, postJson } from "./api";
import { ConversationStateBadge, DeliveryBadge } from "./conversation-badges";
import type {
  ConversationDto,
  ConversationStatus,
  MessageDto,
  RouteReadinessDto,
} from "./conversation-types";
import { errorMessage } from "./error-message";
import { StateMessage } from "./state-message";

type HistoryResponse = {
  conversation: ConversationDto;
  messages: MessageDto[];
  nextCursor: string | null;
  readiness: RouteReadinessDto;
  readOnly: boolean;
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

function formatWhen(value: string, locale: "ar" | "en"): string {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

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
  readOnly,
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
}) {
  const [conversation, setConversation] = useState(initialConversation);
  const [messages, setMessages] = useState(initialMessages);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [buyerRouteReady, setBuyerRouteReady] = useState(initialBuyerRouteReady);
  const [draft, setDraft] = useState("");
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [pending, setPending] = useState<"send" | "close" | "reopen" | "older" | "refresh" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "info" | "warning"; text: string } | null>(null);
  const submission = useRef<{ text: string; parentId: string; operationKey: string } | null>(null);
  const textarea = useRef<HTMLTextAreaElement | null>(null);

  const closed = conversation.status === "closed";
  const canWrite = !readOnly && !closed;
  const replyTarget = replyToId ? messages.find((message) => message.id === replyToId) ?? null : null;
  const parentId = replyToId ?? messages[messages.length - 1]?.id ?? null;
  const baseUrl = `/api/stores/${storeId}/conversations/${conversation.id}`;

  function fail(caught: unknown) {
    setError(errorMessage(copy.errors, caught instanceof ApiClientError ? caught.code : "internal"));
  }

  function resetSubmission() {
    submission.current = null;
  }

  function changeDraft(value: string) {
    setDraft(value);
    if (!pending) resetSubmission();
    setError(null);
    setNotice(null);
  }

  function chooseReply(message: MessageDto) {
    setReplyToId(message.id);
    resetSubmission();
    setError(null);
    setNotice(null);
    textarea.current?.focus();
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !canWrite) return;
    const text = draft.trim();
    if (!text) {
      setError(copy.errors.text_required);
      return;
    }
    if (!parentId) {
      setError(copy.errors.internal);
      return;
    }
    setPending("send");
    setError(null);
    setNotice(null);
    submission.current ??= { text, parentId, operationKey: crypto.randomUUID() };
    try {
      const result = await postJson<SendResponse>(`${baseUrl}/messages`, submission.current, { csrf });
      setConversation(result.conversation);
      setMessages((current) => [...current.filter((message) => message.id !== result.message.id), result.message]
        .sort((left, right) => left.seq - right.seq));
      setDraft("");
      setReplyToId(null);
      resetSubmission();
      setNotice(replyNotice(result.message, copy));
    } catch (caught) {
      // Keep the draft and the operation key so a retry of the same request
      // returns the original message instead of creating a duplicate.
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  async function loadOlder() {
    if (!nextCursor || pending) return;
    setPending("older");
    setError(null);
    setNotice(null);
    try {
      const page = await getJson<HistoryResponse>(`${baseUrl}?cursor=${encodeURIComponent(nextCursor)}`);
      const merged = new Map(messages.map((message) => [message.id, message]));
      for (const message of page.messages) merged.set(message.id, message);
      setMessages([...merged.values()].sort((left, right) => left.seq - right.seq));
      setConversation(page.conversation);
      setNextCursor(page.nextCursor);
      setBuyerRouteReady(page.readiness.buyerReply.status === "ready");
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  async function refresh() {
    if (pending) return;
    setPending("refresh");
    setError(null);
    setNotice(null);
    try {
      const page = await getJson<HistoryResponse>(baseUrl);
      setConversation(page.conversation);
      setMessages(page.messages);
      setReplyToId((id) => page.messages.some((message) => message.id === id) ? id : null);
      setNextCursor(page.nextCursor);
      setBuyerRouteReady(page.readiness.buyerReply.status === "ready");
      if (page.conversation.status === "closed") setReplyToId(null);
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  async function changeStatus(action: "close" | "reopen") {
    if (pending || readOnly) return;
    setPending(action === "close" ? "close" : "reopen");
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<StatusResponse>(`${baseUrl}/status`, {
        action,
        expectedVersion: conversation.version,
      }, { csrf });
      setConversation(result.conversation);
      if (action === "close") {
        setReplyToId(null);
        resetSubmission();
        setNotice({ kind: "success", text: copy.actions.closedNotice });
      } else {
        setNotice({ kind: "success", text: copy.actions.reopenedNotice });
      }
    } catch (caught) {
      fail(caught);
    } finally {
      setPending(null);
    }
  }

  function onComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  return (
    <div className="conversation-thread" data-conversation-id={conversation.id}>
      <section className="panel thread-panel" aria-labelledby="thread-history-title">
        <div className="conversation-toolbar">
          <div className="conversation-toolbar-state">
            <ConversationStateBadge status={conversation.status} copy={copy} />
            <span className="muted">
              {copy.detail.version}: <bdi dir="ltr">{conversation.version}</bdi>
            </span>
          </div>
          <div className="conversation-actions">
            <button
              className="button button-small button-secondary"
              type="button"
              onClick={refresh}
              disabled={pending !== null}
              aria-busy={pending === "refresh"}
            >
              {pending === "refresh" ? copy.detail.refreshing : copy.detail.refresh}
            </button>
            {!readOnly && !closed ? (
              <button
                className="button button-small button-secondary"
                type="button"
                onClick={() => changeStatus("close")}
                disabled={pending !== null}
                aria-busy={pending === "close"}
              >
                {pending === "close" ? copy.actions.closing : copy.actions.close}
              </button>
            ) : null}
            {!readOnly && closed ? (
              <button
                className="button button-small"
                type="button"
                onClick={() => changeStatus("reopen")}
                disabled={pending !== null}
                aria-busy={pending === "reopen"}
              >
                {pending === "reopen" ? copy.actions.reopening : copy.actions.reopen}
              </button>
            ) : null}
          </div>
        </div>

        {readOnly ? <p className="form-notice">{copy.detail.readOnly}</p> : null}

        <div className="section-heading-inline thread-heading">
          <div>
            <h2 id="thread-history-title">{copy.detail.historyTitle}</h2>
            <p className="muted">{copy.detail.historyHint}</p>
          </div>
          {nextCursor ? (
            <button
              className="button button-small button-secondary"
              type="button"
              onClick={loadOlder}
              disabled={pending !== null}
              aria-busy={pending === "older"}
            >
              {pending === "older" ? copy.detail.olderLoading : copy.detail.loadOlder}
            </button>
          ) : null}
        </div>

        {messages.length === 0 ? (
          <p className="muted">{copy.detail.noMessages}</p>
        ) : (
          <ol className="message-list" aria-label={copy.detail.historyTitle} data-testid="conversation-messages">
            {messages.map((message) => (
              <li
                key={message.id}
                className={`message message-${message.senderRole}`}
                data-message-id={message.id}
                data-delivery-status={message.delivery.status}
              >
                <div className="message-meta">
                  <span className="message-sender">
                    {message.senderRole === "merchant" ? copy.inbox.you : copy.detail.buyer}
                  </span>
                  <time dateTime={message.createdAt}>{formatWhen(message.createdAt, locale)}</time>
                </div>
                <p className="message-text" dir="auto">{message.text}</p>
                <div className="message-footer">
                  <DeliveryBadge
                    status={message.delivery.status}
                    failure={message.delivery.failure}
                    recipientRole={message.senderRole === "buyer" ? "merchant" : "buyer"}
                    copy={copy}
                  />
                  {canWrite ? (
                    <button
                      className="text-link message-reply"
                      type="button"
                      onClick={() => chooseReply(message)}
                      disabled={pending !== null}
                    >
                      {copy.composer.reply}
                    </button>
                  ) : null}
                </div>
                {message.delivery.status === "unknown" ? (
                  <p className="message-delivery-hint">{copy.delivery.unknownHint}</p>
                ) : null}
              </li>
            ))}
          </ol>
        )}

        <div aria-live="polite" className="thread-messages">
          {notice ? <StateMessage kind={notice.kind}>{notice.text}</StateMessage> : null}
          {error ? <StateMessage kind="error">{error}</StateMessage> : null}
        </div>
      </section>

      {readOnly ? null : closed ? (
        <section className="panel composer-closed" aria-labelledby="composer-closed-title">
          <h2 id="composer-closed-title">{copy.composer.reopenToReply}</h2>
          <p className="form-notice">{copy.composer.closedNotice}</p>
          <button
            className="button"
            type="button"
            onClick={() => changeStatus("reopen")}
            disabled={pending !== null}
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
          {replyTarget ? (
            <div className="reply-context">
              <span>
                {copy.composer.replyTo}: <span dir="auto">{truncate(replyTarget.text, 120)}</span>
              </span>
              <button
                className="text-link"
                type="button"
                disabled={pending !== null}
                onClick={() => {
                  setReplyToId(null);
                  resetSubmission();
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
            disabled={pending !== null}
          />
          <div className="composer-footer">
            <p className="form-note" id="conversation-reply-hint">{copy.composer.limitHint}</p>
            <button
              className="button"
              type="submit"
              disabled={pending !== null || draft.trim().length === 0}
              aria-busy={pending === "send"}
            >
              {pending === "send" ? copy.composer.sending : copy.composer.send}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
