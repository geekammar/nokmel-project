"use client";

import Link, { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { ConversationDto, MessageDto } from "./conversation-types";
import { ConversationStateBadge, DeliveryBadge } from "./conversation-badges";
import { conversationBuyerLabel, conversationContextLabel, conversationInboxHref, formatConversationTime } from "./conversation-context";

function LinkProgress({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return <span role="status">{pending ? label : null}</span>;
}

export function ConversationInbox({
  locale,
  storeId,
  items,
  nextCursor,
  cursor,
  copy,
}: {
  locale: "ar" | "en";
  storeId: string;
  items: { conversation: ConversationDto; latest: MessageDto }[];
  nextCursor: string | null;
  cursor?: string;
  copy: ConversationsCopy;
}) {
  const base = conversationInboxHref(locale, storeId);
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  return (
    <section className="panel inbox-panel" aria-labelledby="inbox-list-title">
      <div className="section-heading-inline">
        <div>
          <h2 id="inbox-list-title">{copy.inbox.listLabel}</h2>
          <p className="muted">{copy.inbox.sortNote}</p>
        </div>
        <button className="button button-small button-secondary" type="button"
          disabled={refreshing}
          onClick={() => startRefresh(() => router.refresh())}>
          {copy.inbox.refresh}
        </button>
      </div>
      <div className="inbox-refresh-status" role="status">{refreshing ? copy.inbox.loading : null}</div>

      {items.length === 0 ? (
        <div className="conversation-empty">
          {cursor ? <p>{copy.inbox.emptyPage}</p> : (
            <>
              <h3>{copy.inbox.emptyTitle}</h3>
              <p className="muted">{copy.inbox.emptyDetail}</p>
            </>
          )}
        </div>
      ) : (
        <ul className="conversation-list" aria-label={copy.inbox.listLabel}>
          {items.map(({ conversation, latest }) => {
            const buyer = conversationBuyerLabel(conversation, copy);
            const returnQuery = cursor ? `?${new URLSearchParams({ inboxCursor: cursor })}` : "";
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
                      <bdi className="conversation-buyer">{buyer}</bdi>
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

      {nextCursor || cursor ? (
        <nav className="pagination-row" aria-label={copy.inbox.listLabel}>
          {cursor ? (
            <Link className="button button-small button-secondary" href={base} prefetch={false}>
              {copy.inbox.firstPage} <LinkProgress label={copy.inbox.loading} />
            </Link>
          ) : null}
          {nextCursor ? (
            <Link
              className="button button-small button-secondary"
              href={conversationInboxHref(locale, storeId, nextCursor)}
              prefetch={false}
            >
              {copy.inbox.loadMore} <LinkProgress label={copy.inbox.loading} />
            </Link>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}
