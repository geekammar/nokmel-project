import Link from "next/link";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { ConversationDto, MessageDto } from "./conversation-types";
import { ConversationStateBadge, DeliveryBadge } from "./conversation-badges";
import { conversationContextLabel } from "./conversation-context";

function buyerLabel(conversation: ConversationDto, copy: ConversationsCopy): string {
  return conversation.buyerDisplayName?.trim() || copy.detail.buyer;
}

function formatWhen(value: string | Date, locale: "ar" | "en"): string {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function ConversationInbox({
  locale,
  storeId,
  items,
  nextCursor,
  hasCursor,
  copy,
  readOnly,
}: {
  locale: "ar" | "en";
  storeId: string;
  items: { conversation: ConversationDto; latest: MessageDto }[];
  nextCursor: string | null;
  hasCursor: boolean;
  copy: ConversationsCopy;
  readOnly: boolean;
}) {
  const base = `/${locale}/app/stores/${storeId}/conversations`;
  return (
    <section className="panel inbox-panel" aria-labelledby="inbox-list-title">
      <div className="section-heading-inline">
        <div>
          <h2 id="inbox-list-title">{copy.inbox.listLabel}</h2>
          <p className="muted">{copy.inbox.sortNote}</p>
        </div>
        <Link className="text-link" href={base}>
          {copy.inbox.refresh}
        </Link>
      </div>
      {readOnly ? <p className="form-notice">{copy.inbox.readOnly}</p> : null}

      {items.length === 0 ? (
        <div className="conversation-empty">
          <h3>{copy.inbox.emptyTitle}</h3>
          <p className="muted">{copy.inbox.emptyDetail}</p>
        </div>
      ) : (
        <ul className="conversation-list" aria-label={copy.inbox.listLabel}>
          {items.map(({ conversation, latest }) => {
            const buyer = buyerLabel(conversation, copy);
            return (
              <li key={conversation.id}>
                <Link
                  className="conversation-row"
                  href={`${base}/${conversation.id}`}
                  aria-label={`${copy.inbox.open}: ${buyer}`}
                >
                  <span className="conversation-row-main">
                    <span className="conversation-row-heading">
                      <span className="conversation-buyer">{buyer}</span>
                      <ConversationStateBadge status={conversation.status} copy={copy} />
                    </span>
                    <span className="conversation-context">
                      {conversationContextLabel(conversation.context, copy, locale)}
                    </span>
                    <span className="conversation-latest" dir="auto">
                      <span className="conversation-latest-label">
                        {latest.senderRole === "merchant" ? copy.inbox.you : buyer}
                        {": "}
                      </span>
                      {latest.text}
                    </span>
                  </span>
                  <span className="conversation-row-side">
                    <time dateTime={conversation.lastActivityAt}>
                      {formatWhen(conversation.lastActivityAt, locale)}
                    </time>
                    <DeliveryBadge
                      status={latest.delivery.status}
                      failure={latest.delivery.failure}
                      recipientRole={latest.senderRole === "buyer" ? "merchant" : "buyer"}
                      copy={copy}
                    />
                    <span className="text-link">{copy.inbox.open}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {nextCursor || hasCursor ? (
        <nav className="pagination-row" aria-label={copy.inbox.listLabel}>
          {hasCursor ? (
            <Link className="button button-small button-secondary" href={base}>
              {copy.inbox.firstPage}
            </Link>
          ) : null}
          {nextCursor ? (
            <Link
              className="button button-small button-secondary"
              href={`${base}?cursor=${encodeURIComponent(nextCursor)}`}
            >
              {copy.inbox.loadMore}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </section>
  );
}
