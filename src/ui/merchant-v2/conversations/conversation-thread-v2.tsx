"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2ConversationsCopy } from "@/i18n/merchant-v2-conversations";
import type { ConversationReadOnlyReason } from "@/shared/conversation-availability";
import {
  ApiClientError,
  clearUncertainOperation,
  getJson,
  postJson,
  setUncertainOperation,
} from "@/ui/api";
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

type Submission = {
  text: string;
  parentId: string;
  operationKey: string;
  uncertain?: boolean;
  errorCode?: string;
};

type ReplyDraft = {
  text: string;
  replyToId: string | null;
  lockedParentId?: string | null;
  attempt: Submission | null;
};

type Action = "send" | "retryDelivery" | "close" | "reopen" | "older" | "refresh";
type HistoryPosition = "latest" | { element: Element; offset: number };

const REPLY_MAX_LENGTH = 1500;

function isUncertainSaveCode(code: string): boolean {
  return code === "network" || code === "internal";
}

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
 * M40 (Uncertain Save Recovery, Delivery Failure & Unknown Outcome), and M41 (Closed Conversation).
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
  productPrice = null,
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
  productPrice?: string | null;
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
  const [lockedParentId, setLockedParentId] = useState<string | null>(
    retained?.lockedParentId ?? retained?.attempt?.parentId ?? retained?.replyToId ?? null,
  );
  const [uncertainAttempt, setUncertainAttempt] = useState<Submission | null>(
    retained?.attempt?.uncertain ? retained.attempt : null,
  );
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [blockedHint, setBlockedHint] = useState<string | null>(null);
  const [pending, setPending] = useState<Action | null>(null);
  const [error, setError] = useState<{ action: Action; text: string; messageId?: string } | null>(null);
  const [notice, setNotice] = useState<{ tone: "success" | "info" | "warning"; text: string } | null>(null);
  const [historyNotice, setHistoryNotice] = useState("");

  const busy = useRef(false);
  const submission = useRef<Submission | null>(retained?.attempt ?? null);
  const retryRequests = useRef(new Map<string, string>());
  const sendHoldId = `conversation-send:${storeId}:${conversation.id}`;
  const retryHoldId = `conversation-retry:${storeId}:${conversation.id}`;

  useEffect(() => {
    if (uncertainAttempt) {
      setUncertainOperation({ id: sendHoldId, scope: storeId, domain: "conversations" });
    } else {
      clearUncertainOperation(sendHoldId);
    }
    // Intentionally do NOT clear sendHoldId or retryHoldId on unmount:
    // WorkspaceSlot preserves the uncertain attempt across same-store SPA navigation.
  }, [sendHoldId, storeId, uncertainAttempt]);
  const textarea = useRef<HTMLTextAreaElement | null>(null);
  const recoveryRef = useRef<HTMLElement | null>(null);
  const history = useRef<HTMLDivElement | null>(null);
  const position = useRef<HistoryPosition | null>("latest");
  const statusButton = useRef<HTMLButtonElement | null>(null);
  const focusStatus = useRef(false);

  const online = useMerchantOnline();
  const closed = conversation.status === "closed";
  const canWrite = !readOnly && !closed;
  const byId = new Map(messages.map((message) => [message.id, message]));
  const latestMessageId = messages[messages.length - 1]?.id ?? null;
  const replyTarget = replyToId ? byId.get(replyToId) : null;
  const pinnedTarget = !replyToId && lockedParentId ? byId.get(lockedParentId) : null;
  const parentId = uncertainAttempt?.parentId ?? replyToId ?? lockedParentId ?? latestMessageId;
  const uncertainTarget = uncertainAttempt ? byId.get(uncertainAttempt.parentId) : null;
  const showPinnedNotice =
    !uncertainAttempt &&
    !replyToId &&
    Boolean(lockedParentId) &&
    Boolean(latestMessageId) &&
    lockedParentId !== latestMessageId;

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
    return code;
  }

  function begin(action: Action) {
    busy.current = true;
    setPending(action);
    setError(null);
    setNotice(null);
    setBlockedHint(null);
    setHistoryNotice("");
  }

  function finish() {
    busy.current = false;
    setPending(null);
  }

  function resetSubmission() {
    submission.current = null;
    setUncertainAttempt(null);
    setConfirmAbandon(false);
  }

  function retain(text: string, target: string | null, locked: string | null) {
    if (text.length || submission.current?.uncertain) {
      slot.write({ text, replyToId: target, lockedParentId: locked, attempt: submission.current });
    } else {
      slot.clear();
    }
  }

  function changeDraft(value: string) {
    if (busy.current) return;
    if (submission.current?.uncertain) {
      setBlockedHint(v2Copy.uncertainSaveBlockedEditNotice);
      recoveryRef.current?.scrollIntoView({ block: "nearest" });
      return;
    }
    setBlockedHint(null);
    setDraft(value);
    let nextLocked = lockedParentId;
    if (value.trim().length > 0 && !nextLocked) {
      nextLocked = replyToId ?? latestMessageId;
    } else if (value.length === 0 && !replyToId) {
      nextLocked = null;
    }
    setLockedParentId(nextLocked);
    if (submission.current && submission.current.text !== value.trim()) {
      resetSubmission();
    }
    retain(value, replyToId, nextLocked);
    setError(null);
    setNotice(null);
  }

  function insertPrice() {
    const input = textarea.current;
    if (!input || !productPrice || pending || uncertainAttempt || busy.current) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const before = draft.slice(0, start);
    const after = draft.slice(end);
    const insert = (/\S$/.test(before) ? " " : "") + productPrice + (/^\S/.test(after) ? " " : "");
    const value = before + insert + after;
    if (value.length > REPLY_MAX_LENGTH) return;
    changeDraft(value);
    input.focus();
    requestAnimationFrame(() => input.setSelectionRange(start + insert.length, start + insert.length));
  }

  function chooseReply(message: MessageDto) {
    if (busy.current) return;
    if (submission.current?.uncertain) {
      setBlockedHint(v2Copy.uncertainSaveBlockedParentNotice);
      recoveryRef.current?.scrollIntoView({ block: "nearest" });
      return;
    }
    setBlockedHint(null);
    if ((submission.current?.parentId ?? replyToId) !== message.id) resetSubmission();
    setReplyToId(message.id);
    setLockedParentId(message.id);
    retain(draft, message.id, message.id);
    setError(null);
    setNotice(null);
    textarea.current?.focus();
  }

  function cancelReplyTarget() {
    if (busy.current) return;
    if (submission.current?.uncertain) {
      setBlockedHint(v2Copy.uncertainSaveBlockedParentNotice);
      recoveryRef.current?.scrollIntoView({ block: "nearest" });
      return;
    }
    setBlockedHint(null);
    setReplyToId(null);
    setLockedParentId(null);
    resetSubmission();
    retain(draft, null, null);
    textarea.current?.focus();
  }

  function switchToLatestParent() {
    if (busy.current) return;
    if (submission.current?.uncertain) {
      setBlockedHint(v2Copy.uncertainSaveBlockedParentNotice);
      return;
    }
    setBlockedHint(null);
    setReplyToId(null);
    setLockedParentId(latestMessageId);
    resetSubmission();
    retain(draft, null, latestMessageId);
    textarea.current?.focus();
  }

  function abandonUncertainAttempt() {
    if (busy.current) return;
    resetSubmission();
    setBlockedHint(null);
    setError(null);
    setNotice(null);
    retain(draft, replyToId, lockedParentId);
    textarea.current?.focus();
  }

  function dismissUnavailableAttempt() {
    if (busy.current) return;
    resetSubmission();
    setBlockedHint(null);
    setError(null);
    setDraft("");
    setReplyToId(null);
    setLockedParentId(null);
    slot.clear();
  }

  async function executeSend() {
    if (!navigator.onLine || busy.current || !canWrite) return;
    const activeAttempt = submission.current;
    const text = activeAttempt?.uncertain ? activeAttempt.text : draft.trim();
    const targetParent = activeAttempt?.uncertain ? activeAttempt.parentId : parentId;
    if (!text) {
      setError({ action: "send", text: copy.errors.text_required });
      return;
    }
    if (!targetParent) {
      setError({ action: "send", text: copy.errors.internal });
      return;
    }
    begin("send");
    const locked = activeAttempt?.uncertain ? activeAttempt.parentId : targetParent;
    setLockedParentId(locked);
    submission.current = activeAttempt?.uncertain
      ? activeAttempt
      : activeAttempt ?? { text, parentId: targetParent, operationKey: crypto.randomUUID() };
    const payload = {
      text: submission.current.text,
      parentId: submission.current.parentId,
      operationKey: submission.current.operationKey,
    };
    const submittedKey = submission.current.operationKey;
    retain(draft, replyToId, locked);
    try {
      const result = await postJson<SendResponse>(`${baseUrl}/messages`, payload, {
        csrf,
        uncertainHold: { id: sendHoldId, scope: storeId, domain: "conversations" },
      });
      setConversation(result.conversation);
      mergeHistory([result.message], true);
      if (slot.read()?.attempt?.operationKey === submittedKey) slot.clear();
      setDraft("");
      setReplyToId(null);
      setLockedParentId(null);
      resetSubmission();
      setNotice(replyNotice(result.message, copy));
    } catch (caught) {
      const code = fail("send", caught);
      if (isUncertainSaveCode(code) && submission.current) {
        const uncertain: Submission = { ...submission.current, uncertain: true, errorCode: code };
        submission.current = uncertain;
        setUncertainAttempt(uncertain);
        setConfirmAbandon(false);
        retain(draft, replyToId, uncertain.parentId);
      } else if (!submission.current?.uncertain && code !== "offline_before_send") {
        // Confirmed server rejection before save — keep draft editable and clear stale key.
        resetSubmission();
        retain(draft, replyToId, locked);
      }
    } finally {
      finish();
    }
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void executeSend();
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
        {
          csrf,
          timeoutMs: 25_000,
          uncertainHold: { id: retryHoldId, scope: storeId, domain: "conversations" },
        },
      );
      retryRequests.current.delete(message.id);
      if (retryRequests.current.size === 0) clearUncertainOperation(retryHoldId);
      mergeHistory([result.message]);
      setNotice(
        !result.queued && !result.replayed && result.message.delivery.status === "failed"
          ? { tone: "warning", text: copy.delivery.retryUnavailable }
          : replyNotice(result.message, copy),
      );
    } catch (caught) {
      const code = caught instanceof ApiClientError ? caught.code : "internal";
      if (code === "network" || code === "internal" || code === "offline_before_send") {
        setUncertainOperation({ id: retryHoldId, scope: storeId, domain: "conversations" });
        setError({ action: "retryDelivery", text: copy.delivery.retryUnconfirmed, messageId: message.id });
      } else {
        retryRequests.current.delete(message.id);
        if (retryRequests.current.size === 0) clearUncertainOperation(retryHoldId);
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
      // Never infer uncertain reply save success from refreshed message text.
    } catch (caught) {
      fail("refresh", caught);
    } finally {
      finish();
    }
  }

  async function changeStatus(action: "close" | "reopen", fromComposer = false) {
    if (!navigator.onLine || busy.current || readOnly) return;
    begin(action);
    const statusHoldId = `conversation-status:${storeId}:${conversation.id}`;
    try {
      const result = await postJson<StatusResponse>(
        `${baseUrl}/status`,
        { action, expectedVersion: conversation.version },
        {
          csrf,
          uncertainHold: { id: statusHoldId, scope: storeId, domain: "conversations" },
        },
      );
      clearUncertainOperation(statusHoldId);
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

  const uncertainRecoveryBlock =
    uncertainAttempt !== null ? (
      <section
        ref={recoveryRef}
        className={`state-message state-message-error ${styles.recoveryPanel}`}
        role="region"
        aria-label={v2Copy.uncertainSaveTitle}
        aria-live="polite"
        data-merchant-v2="m40-uncertain-save-recovery"
      >
        <div className={styles.recoveryHeader}>
          <MerchantIcon name="warning" size={18} />
          <h3 className={styles.recoveryTitle}>{v2Copy.uncertainSaveTitle}</h3>
        </div>
        <p className={styles.recoveryBody}>
          {canWrite ? v2Copy.uncertainSaveBody : v2Copy.uncertainSaveUnavailableNotice}
        </p>
        <div className={styles.recoveryMeta}>
          <span className={styles.recoveryMetaLabel}>{v2Copy.uncertainSaveOriginalLabel}:</span>{" "}
          <bdi dir="auto">{truncate(uncertainAttempt.text, 120)}</bdi>
          {uncertainTarget ? (
            <>
              {" · "}
              <span className={styles.recoveryMetaLabel}>{copy.composer.replyTo}:</span>{" "}
              <bdi dir="auto">{truncate(uncertainTarget.text, 60)}</bdi>
            </>
          ) : null}
        </div>
        {canWrite ? (
          <>
            <p className={styles.recoveryNote}>{v2Copy.uncertainSaveRetryNote}</p>
            {confirmAbandon ? (
              <div className={styles.abandonConfirm} data-merchant-v2="m40-abandon-confirm-box">
                <p className={styles.recoveryTitle}>{v2Copy.uncertainSaveAbandonConfirmTitle}</p>
                <p className={styles.recoveryBody}>{v2Copy.uncertainSaveAbandonConfirmBody}</p>
                <div className={styles.recoveryActions}>
                  <MerchantButton
                    variant="destructive"
                    compact
                    onClick={abandonUncertainAttempt}
                    data-merchant-v2="m40-uncertain-abandon-confirm"
                  >
                    {v2Copy.uncertainSaveAbandonConfirmAction}
                  </MerchantButton>
                  <MerchantButton
                    variant="secondary"
                    compact
                    onClick={() => setConfirmAbandon(false)}
                    data-merchant-v2="m40-uncertain-abandon-cancel"
                  >
                    {v2Copy.uncertainSaveAbandonCancelAction}
                  </MerchantButton>
                </div>
              </div>
            ) : (
              <div className={styles.recoveryActions}>
                <MerchantButton
                  variant="primary"
                  compact
                  onClick={() => void executeSend()}
                  aria-disabled={!online || pending !== null}
                  aria-busy={pending === "send"}
                  data-merchant-v2="m40-uncertain-retry"
                >
                  {pending === "send" ? copy.composer.sending : v2Copy.uncertainSaveRetryAction}
                </MerchantButton>
                <MerchantButton
                  variant="secondary"
                  compact
                  onClick={() => void refresh()}
                  aria-disabled={pending !== null}
                  aria-busy={pending === "refresh"}
                  data-merchant-v2="m40-uncertain-refresh"
                >
                  {pending === "refresh" ? copy.detail.refreshing : v2Copy.uncertainSaveRefreshAction}
                </MerchantButton>
                <MerchantButton
                  variant="secondary"
                  compact
                  onClick={() => setConfirmAbandon(true)}
                  aria-disabled={pending !== null}
                  data-merchant-v2="m40-uncertain-abandon"
                >
                  {v2Copy.uncertainSaveAbandonAction}
                </MerchantButton>
              </div>
            )}
          </>
        ) : (
          <div className={styles.recoveryActions}>
            <MerchantButton
              variant="secondary"
              compact
              onClick={() => void refresh()}
              aria-disabled={pending !== null}
              aria-busy={pending === "refresh"}
              data-merchant-v2="m40-uncertain-refresh"
            >
              {pending === "refresh" ? copy.detail.refreshing : v2Copy.uncertainSaveRefreshAction}
            </MerchantButton>
            <MerchantButton
              variant="secondary"
              compact
              onClick={dismissUnavailableAttempt}
              aria-disabled={pending !== null}
              data-merchant-v2="m40-uncertain-dismiss"
            >
              {v2Copy.uncertainSaveDismissAction}
            </MerchantButton>
          </div>
        )}
      </section>
    ) : null;

  return (
    <div
      className={`conversation-thread ${styles.threadShell}`}
      data-conversation-id={conversation.id}
      data-merchant-v2="conversation-thread"
    >
      <section className={styles.historyCard} aria-labelledby="thread-history-title">
        <div className={styles.historyToolbar}>
          <div className={styles.toolbarStateGroup}>
            <h2 id="thread-history-title" className={styles.historyHeading}>
              {copy.detail.historyTitle}
            </h2>
            <div className="conversation-toolbar-state">
              <ConversationStateBadgeV2 status={conversation.status} copy={copy} />
            </div>
            <time className={styles.toolbarTime} dateTime={conversation.lastActivityAt}>
              {formatConversationTime(conversation.lastActivityAt, locale)}
            </time>
          </div>
          <div className={styles.toolbarActions}>
            {nextCursor || initialNextCursor ? (
              <MerchantButton
                variant="ghost"
                compact
                onClick={loadOlder}
                aria-disabled={pending !== null || !nextCursor}
                aria-busy={pending === "older"}
                aria-label={copy.detail.loadOlder}
                data-merchant-v2="thread-load-older"
              >
                {pending === "older"
                  ? copy.detail.olderLoading
                  : nextCursor
                    ? copy.detail.loadOlder
                    : copy.detail.noOlder}
              </MerchantButton>
            ) : null}
            <button
              type="button"
              className={styles.toolbarIconBtn}
              onClick={() => {
                if (pending !== null) return;
                void refresh();
              }}
              aria-disabled={pending !== null}
              aria-busy={pending === "refresh"}
              aria-label={copy.detail.refresh}
              title={copy.detail.refresh}
              data-merchant-v2="thread-refresh"
            >
              <MerchantIcon name="refresh" size={18} />
            </button>
            <button
              type="button"
              className={styles.toolbarIconBtn}
              onClick={() => {
                const viewport = history.current;
                if (viewport) {
                  viewport.scrollTop = viewport.scrollHeight;
                  viewport.focus();
                  viewport.scrollIntoView({ block: "nearest" });
                }
              }}
              aria-label={copy.detail.latest}
              title={copy.detail.latest}
              data-merchant-v2="thread-jump-latest"
            >
              <MerchantIcon name="arrowDown" size={16} />
            </button>
            {canWrite ? (
              <button
                type="button"
                className={styles.toolbarIconBtn}
                onClick={() => textarea.current?.focus()}
                data-merchant-v2="thread-jump-reply"
              >
                <MerchantIcon name="conversations" size={18} />
                <span className={styles.srOnly}>{copy.composer.label}</span>
              </button>
            ) : null}
            {!readOnly ? (
              <MerchantButton
                ref={statusButton}
                variant="ghost"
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
        </div>

        {readOnly ? (
          <MerchantNotice
            className={`form-notice ${styles.noticeIsolate}`}
            tone="warning"
            icon="lock"
            data-merchant-v2="thread-readonly-notice"
          >
            {readOnlyReason === "viewer"
              ? copy.viewerReadOnly
              : readOnlyReason === "draft"
                ? copy.draftReadOnly
                : copy.detail.readOnly}
          </MerchantNotice>
        ) : null}

        {historyNotice ? (
          <div role="status" className={styles.historyStatusLine}>
            {historyNotice}
          </div>
        ) : null}
        {historyError ? (
          <MerchantNotice className={styles.noticeIsolate} tone="error" icon="error">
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
                          <MerchantIcon name="back" size={15} />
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
                      <MerchantNotice className={styles.noticeIsolate} tone="error" icon="error">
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
      {error && !historyError && error.action !== "retryDelivery" && !uncertainAttempt ? (
        <MerchantNotice
          className={`state-message state-message-error ${styles.noticeIsolate}`}
          tone="error"
          icon="error"
          data-merchant-v2="thread-error-notice"
        >
          {error.text}
        </MerchantNotice>
      ) : null}
      {blockedHint ? (
        <MerchantNotice
          className={styles.noticeIsolate}
          tone="warning"
          icon="warning"
          data-merchant-v2="m40-blocked-edit-notice"
        >
          {blockedHint}
        </MerchantNotice>
      ) : null}

      {uncertainRecoveryBlock}

      {readOnly ? null : closed ? (
        <section
          className={`composer-closed ${styles.closedCard}`}
          aria-labelledby="composer-closed-title"
          data-merchant-v2="m41-closed-conversation"
        >
          <div className={styles.closedHeaderRow}>
            <h2 id="composer-closed-title" className={styles.sectionTitle}>
              {copy.composer.reopenToReply}
            </h2>
            <MerchantButton
              variant="primary"
              compact
              onClick={() => changeStatus("reopen", true)}
              aria-disabled={!online || pending !== null}
              aria-busy={pending === "reopen"}
              data-merchant-v2="m41-reopen-button"
            >
              {pending === "reopen" ? copy.actions.reopening : copy.actions.reopen}
            </MerchantButton>
          </div>
          <MerchantNotice className={styles.noticeIsolate} tone="info" icon="lock">
            {copy.composer.closedNotice} {v2Copy.closedHistoryNote}
          </MerchantNotice>
        </section>
      ) : (
        <form
          className={`composer ${styles.composerCard}`}
          onSubmit={send}
          data-testid="conversation-composer"
          data-merchant-v2="conversation-composer"
        >
          {!online ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning" data-merchant-v2="composer-offline-notice">
              {v2Copy.offlineComposerHint}
            </MerchantNotice>
          ) : null}

          {replyToId ? (
            <div className={`reply-context ${styles.replyChip}`} data-merchant-v2="composer-reply-context">
              <span className={styles.replyChipText}>
                {copy.composer.replyTo}:{" "}
                <span dir="auto">
                  {replyTarget
                    ? truncate(replyTarget.text, 90)
                    : locale === "ar"
                      ? "رسالة أقدم"
                      : "An earlier message"}
                </span>
              </span>
              <button
                className={styles.bubbleActionBtn}
                type="button"
                aria-disabled={pending !== null || uncertainAttempt !== null}
                onClick={cancelReplyTarget}
                aria-label={copy.composer.cancelReply}
              >
                {copy.composer.cancelReply}
              </button>
            </div>
          ) : showPinnedNotice ? (
            <div className={`reply-context ${styles.replyChip}`} data-merchant-v2="composer-pinned-parent">
              <span className={styles.replyChipText}>
                {v2Copy.pinnedParentHint}
                {pinnedTarget ? (
                  <>
                    {" "}
                    <span dir="auto">({truncate(pinnedTarget.text, 60)})</span>
                  </>
                ) : null}
              </span>
              <button
                className={styles.bubbleActionBtn}
                type="button"
                aria-disabled={pending !== null}
                onClick={switchToLatestParent}
                data-merchant-v2="composer-switch-latest"
              >
                {v2Copy.switchToLatestAction}
              </button>
            </div>
          ) : null}

          {!buyerRouteReady ? (
            <MerchantNotice className={styles.noticeIsolate} tone="warning" icon="warning">
              {copy.readiness.buyerUnavailable}
            </MerchantNotice>
          ) : null}

          <div className={styles.composerRow}>
            <div className={styles.composerInputWrap}>
              <div className={styles.composerMetaRow}>
                <label className={styles.composerLabel} htmlFor="conversation-reply">
                  {copy.composer.label}
                </label>
                <span className={styles.charCount} dir="ltr">
                  {draft.length}/{REPLY_MAX_LENGTH}
                </span>
              </div>
              {productPrice ? (
                <button type="button" className={styles.priceAction}
                  data-merchant-v2="insert-product-price" title={v2Copy.insertPrice} aria-label={v2Copy.insertPrice}
                  disabled={pending !== null || uncertainAttempt !== null || draft.length + productPrice.length + 2 > REPLY_MAX_LENGTH}
                  onClick={insertPrice}>
                  <MerchantIcon name="wallet" size={18} />
                  <span>{v2Copy.insertPrice} <bdi>{productPrice}</bdi></span>
                </button>
              ) : null}
              <textarea
                ref={textarea}
                id="conversation-reply"
                className={styles.composerInput}
                dir="auto"
                value={draft}
                maxLength={REPLY_MAX_LENGTH}
                rows={2}
                placeholder={copy.composer.placeholder}
                onChange={(event) => changeDraft(event.target.value)}
                onKeyDown={onComposerKeyDown}
                readOnly={pending !== null || uncertainAttempt !== null}
                aria-describedby="conversation-reply-hint"
                aria-keyshortcuts="Control+Enter Meta+Enter"
              />
            </div>
            <MerchantButton
              type="submit"
              variant="primary"
              className={styles.composerSendBtn}
              aria-disabled={!online || pending !== null || draft.trim().length === 0}
              aria-busy={pending === "send"}
              data-merchant-v2="composer-send-button"
            >
              <MerchantIcon name="arrowUp" size={18} />
              {pending === "send" ? copy.composer.sending : copy.composer.send}
            </MerchantButton>
          </div>

          <p className={styles.composerHint} id="conversation-reply-hint">
            {uncertainAttempt ? v2Copy.uncertainSaveLockedInputHint : copy.composer.limitHint}
          </p>
        </form>
      )}
    </div>
  );
}
