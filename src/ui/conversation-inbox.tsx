"use client";

import type { ConversationReadOnlyReason } from "@/shared/conversation-availability";
import Link, { useLinkStatus } from "next/link";
import { useRef, useState } from "react";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { ConversationDto, MessageDto, RouteReadinessDto } from "./conversation-types";
import { ConversationBuyerIdentity } from "./conversation-buyer-identity";
import { getJson } from "./api";
import { RouteReadinessPanel } from "./conversation-readiness";
import { StateMessage } from "./state-message";
import { ToneIcon } from "./order-status";
import { ConversationStateBadge, DeliveryBadge } from "./conversation-badges";
import { conversationBuyerLabel, conversationContextLabel, conversationInboxHref, conversationInboxQuery, formatConversationTime } from "./conversation-context";

function LinkProgress({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return <span role="status">{pending ? label : null}</span>;
}

type InboxSnapshot = {
  items: (ConversationDto & { latest: MessageDto })[];
  nextCursor: string | null;
  waitingForMerchant: number;
  readOnly: boolean;
  readOnlyReason: ConversationReadOnlyReason;
  readiness: RouteReadinessDto;
};

export function ConversationInbox({
  locale,
  storeId,
  storeName,
  initial,
  cursor,
  waitingOnly,
  copy,
}: {
  locale: "ar" | "en";
  storeId: string;
  storeName: string;
  initial: InboxSnapshot;
  cursor?: string;
  waitingOnly: boolean;
  copy: ConversationsCopy;
}) {
  const base = conversationInboxHref(locale, storeId);
  const [snapshot, setSnapshot] = useState(initial);
  const [refreshState, setRefreshState] = useState<"idle" | "loading" | "failed">("idle");
  const refreshing = useRef(false);
  const { items, nextCursor, waitingForMerchant, readOnly, readiness } = snapshot;

  async function refresh() {
    if (refreshing.current) return;
    refreshing.current = true;
    setRefreshState("loading");
    const params = conversationInboxQuery(cursor, waitingOnly);
    const query = params.size ? `?${params}` : "";
    try {
      const updated = await getJson<InboxSnapshot>(`/api/stores/${storeId}/conversations${query}`, {
        timeoutMs: 15_000,
      });
      setSnapshot(updated);
      setRefreshState("idle");
    } catch {
      setRefreshState("failed");
    } finally {
      refreshing.current = false;
    }
  }
  return (
    <div className="workspace-main conversations-workspace">
      <div className="section-heading workspace-heading store-heading conversations-heading">
        <div>
          <h1>{copy.inbox.title}</h1>
          <p className="conversation-identity"><bdi>{storeName}</bdi> · {copy.detail.channel}</p>
        </div>
        {readiness.primary === "dashboard" ? (
          <a className="text-link inbox-notification-link" href="#conversation-notifications">{copy.inbox.dashboardNotices}</a>
        ) : null}
      </div>

      {readiness.dashboardOnly ? <p className="form-notice" role="status">{copy.stagingDashboardOnly}</p> : null}
      {readOnly ? (
        <p className="form-notice" role="status">
          <ToneIcon tone="warning" />
          {snapshot.readOnlyReason === "viewer" ? copy.viewerReadOnly : snapshot.readOnlyReason === "draft" ? copy.draftReadOnly : copy.inbox.readOnly}
        </p>
      ) : null}

      <nav className="top-actions" aria-label={copy.inbox.filters}>
        <Link className={`button${waitingOnly ? " button-secondary" : ""}`} href={base}
          aria-current={waitingOnly ? undefined : "page"} prefetch={false}>
          {copy.inbox.allThreads}
        </Link>
        <Link className={`button${waitingOnly ? "" : " button-secondary"}`}
          href={conversationInboxHref(locale, storeId, undefined, true)}
          aria-current={waitingOnly ? "page" : undefined} aria-describedby="inbox-waiting-total" prefetch={false}>
          {copy.inbox.waitingThreads}
          <span className="conversation-filter-count" data-testid="waiting-count" aria-hidden="true">{waitingForMerchant}</span>
        </Link>
      </nav>
      <span id="inbox-waiting-total" className="visually-hidden" role="status">{waitingForMerchant} {copy.inbox.waitingCount}</span>

      <section className="panel inbox-panel" aria-labelledby="inbox-list-title">
        <div className="section-heading-inline">
          <div>
            <h2 id="inbox-list-title">{copy.inbox.listLabel}</h2>
          </div>
          <button className="button button-small button-secondary" type="button"
            aria-disabled={refreshState === "loading"}
            aria-busy={refreshState === "loading"}
            onClick={refresh}>
            {copy.inbox.refresh}
          </button>
        </div>
        <div className="inbox-refresh-status" role="status">{refreshState === "loading" ? copy.inbox.loading : null}</div>
        {refreshState === "failed" ? <StateMessage kind="error">{copy.inbox.loadError}</StateMessage> : null}

        {items.length === 0 ? (
          <div className="conversation-empty">
            {cursor ? <p>{copy.inbox.emptyPage}</p> : waitingOnly ? <p>{copy.inbox.noWaiting}</p> : (
              <>
                <h3>{copy.inbox.emptyTitle}</h3>
                <p className="muted">{copy.inbox.emptyDetail}</p>
              </>
            )}
          </div>
        ) : (
          <ul className="conversation-list" aria-label={copy.inbox.listLabel}>
            {items.map(({ latest, ...conversation }) => {
              const buyer = conversationBuyerLabel(conversation, copy);
              const returnParams = new URLSearchParams();
              if (cursor) returnParams.set("inboxCursor", cursor);
              if (waitingOnly) returnParams.set("inboxView", "waiting");
              const returnQuery = returnParams.size ? `?${returnParams}` : "";
              return (
                <li key={conversation.id}>
                  <Link
                    className="conversation-row"
                    data-status={conversation.status}
                    href={`${base}/${conversation.id}${returnQuery}`}
                    prefetch={false}
                  >
                    <span className="conversation-row-main">
                      <span className="conversation-row-heading">
                        <span className="conversation-buyer"><ConversationBuyerIdentity buyer={conversation} copy={copy} /></span>
                        <ConversationStateBadge status={conversation.status} copy={copy} />
                      </span>
                      <bdi className="conversation-context">
                        {conversationContextLabel(conversation.context, copy, locale)}
                      </bdi>
                      <span className="conversation-latest">
                        <span className="conversation-latest-label">
                          <bdi>{latest.senderRole === "merchant" ? copy.inbox.you : buyer}</bdi>
                          {": "}
                        </span>
                        <bdi>{latest.text}</bdi>
                      </span>
                    </span>
                    <span className="conversation-row-side">
                      <time dateTime={conversation.lastActivityAt}>
                        {formatConversationTime(conversation.lastActivityAt, locale)}
                      </time>
                      <DeliveryBadge
                        status={latest.delivery.status}
                        failure={latest.delivery.failure}
                        recipientRole={latest.senderRole === "buyer" ? "merchant" : "buyer"}
                        copy={copy}
                      />
                      <LinkProgress label={copy.inbox.loading} />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}

        <p className="form-note">{waitingOnly ? copy.inbox.recentNote : copy.inbox.sortNote}</p>
        {nextCursor || cursor ? (
          <nav className="pagination-row" aria-label={copy.inbox.listLabel}>
            {cursor ? (
              <Link className="button button-small button-secondary" href={conversationInboxHref(locale, storeId, undefined, waitingOnly)} prefetch={false}>
                {copy.inbox.firstPage} <LinkProgress label={copy.inbox.loading} />
              </Link>
            ) : null}
            {nextCursor ? (
              <Link
                className="button button-small button-secondary"
                href={conversationInboxHref(locale, storeId, nextCursor, waitingOnly)}
                prefetch={false}
              >
                {copy.inbox.loadMore} <LinkProgress label={copy.inbox.loading} />
              </Link>
            ) : null}
          </nav>
        ) : null}
      </section>

      {readiness.primary === "dashboard" ? (
        <p className="form-notice" role="status">
          <ToneIcon tone="info" />
          {copy.inbox.noRecipient}
        </p>
      ) : null}

      <div id="conversation-notifications" tabIndex={-1}>
        <RouteReadinessPanel readiness={readiness} storeId={storeId} locale={locale} copy={copy} showBuyer={false} />
      </div>
    </div>
  );
}
