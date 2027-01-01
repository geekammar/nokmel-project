"use client";

import Link, { useLinkStatus } from "next/link";
import { useRef, useState } from "react";
import type { ConversationsCopy } from "@/i18n/conversations";
import type { Locale } from "@/i18n/locale";
import type { MerchantV2ConversationsCopy } from "@/i18n/merchant-v2-conversations";
import type { ConversationReadOnlyReason } from "@/shared/conversation-availability";
import { getJson } from "@/ui/api";
import {
  conversationBuyerLabel,
  conversationContextLabel,
  conversationInboxHref,
  conversationInboxQuery,
  formatConversationTime,
} from "@/ui/conversation-context";
import type { ConversationDto, MessageDto, RouteReadinessDto } from "@/ui/conversation-types";
import {
  MerchantButton,
  MerchantEmptyState,
  MerchantIcon,
  MerchantLinkButton,
  MerchantNotice,
  MerchantPageHeading,
} from "../index";
import { ConversationStateBadgeV2, DeliveryBadgeV2 } from "./conversation-badges-v2";
import { RouteReadinessPanelV2 } from "./conversation-readiness-v2";
import styles from "./conversations.module.css";

function LinkProgress({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return <span role="status" className={styles.noteText}>{pending ? label : null}</span>;
}

type InboxSnapshot = {
  items: (ConversationDto & { latest: MessageDto })[];
  nextCursor: string | null;
  waitingForMerchant: number;
  readOnly: boolean;
  readOnlyReason: ConversationReadOnlyReason;
  readiness: RouteReadinessDto;
};

/**
 * M37 (Conversations Inbox) + M42 (Distinct Empty States).
 * Compact rows keep multiple conversations visible on mobile (390×844) without
 * leaking phone numbers, addresses, or payment data into the list.
 */
export function ConversationInboxV2({
  locale,
  storeId,
  storeName,
  initial,
  cursor,
  waitingOnly,
  copy,
  v2Copy,
}: {
  locale: Locale;
  storeId: string;
  storeName: string;
  initial: InboxSnapshot;
  cursor?: string;
  waitingOnly: boolean;
  copy: ConversationsCopy;
  v2Copy: MerchantV2ConversationsCopy;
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
    <div
      className={`workspace-main conversations-workspace ${styles.workspace}`}
      data-merchant-v2="m37-conversations-inbox"
    >
      <div className={styles.headerBlock}>
        <div className={styles.headerTopRow}>
          <MerchantPageHeading title={copy.inbox.title} description={`${storeName} · ${copy.detail.channel}`} />
          {readiness.primary === "dashboard" ? (
            <a className={styles.inlineLink} href="#conversation-notifications" data-merchant-v2="m37-readiness-jump">
              <MerchantIcon name="warning" size={16} />
              <span>{copy.inbox.dashboardNotices}</span>
            </a>
          ) : null}
        </div>
      </div>

      {readiness.dashboardOnly ? (
        <MerchantNotice tone="info" icon="info" role="status" data-merchant-v2="m37-dashboard-only">
          {copy.stagingDashboardOnly}
        </MerchantNotice>
      ) : null}

      {readOnly ? (
        <MerchantNotice className={`form-notice ${styles.noticeIsolate}`} tone="warning" icon="lock" role="status" data-merchant-v2="m37-readonly-notice">
          {snapshot.readOnlyReason === "viewer"
            ? copy.viewerReadOnly
            : snapshot.readOnlyReason === "draft"
              ? copy.draftReadOnly
              : copy.inbox.readOnly}
        </MerchantNotice>
      ) : null}

      <nav className={styles.filterBar} aria-label={copy.inbox.filters} data-merchant-v2="m37-filter-bar">
        <Link
          className={`${styles.filterTab}${waitingOnly ? "" : ` ${styles.filterTabActive}`}`}
          href={base}
          aria-current={waitingOnly ? undefined : "page"}
          prefetch={false}
          data-merchant-v2="m37-filter-all"
        >
          {copy.inbox.allThreads}
        </Link>
        <Link
          className={`${styles.filterTab}${waitingOnly ? ` ${styles.filterTabActive}` : ""}`}
          href={conversationInboxHref(locale, storeId, undefined, true)}
          aria-current={waitingOnly ? "page" : undefined}
          aria-describedby="inbox-waiting-total"
          prefetch={false}
          data-merchant-v2="m37-filter-waiting"
        >
          <span>{copy.inbox.waitingThreads}</span>
          <span className={styles.filterCount} data-testid="waiting-count" aria-hidden="true">
            {waitingForMerchant}
          </span>
        </Link>
      </nav>
      <span id="inbox-waiting-total" className={styles.srOnly} role="status">
        {waitingForMerchant} {copy.inbox.waitingCount}
      </span>

      <section className={`inbox-panel ${styles.inboxSection}`} aria-labelledby="inbox-list-title">
        <div className={styles.sectionHeader}>
          <h2 id="inbox-list-title" className={styles.sectionTitle}>
            {copy.inbox.listLabel}
          </h2>
          <MerchantButton
            variant="secondary"
            compact
            aria-disabled={refreshState === "loading"}
            aria-busy={refreshState === "loading"}
            onClick={refresh}
            data-merchant-v2="m37-refresh-inbox"
          >
            <MerchantIcon name="refresh" size={16} />
            <span>{copy.inbox.refresh}</span>
          </MerchantButton>
        </div>

        <div className={styles.noteText} role="status">
          {refreshState === "loading" ? copy.inbox.loading : null}
        </div>
        {refreshState === "failed" ? (
          <MerchantNotice tone="error" icon="error">
            {copy.inbox.loadError}
          </MerchantNotice>
        ) : null}

        {items.length === 0 ? (
          <div data-merchant-v2={cursor ? "m42-empty-page" : waitingOnly ? "m42-empty-waiting" : "m42-empty-all"}>
            <MerchantEmptyState
              icon="conversations"
              title={cursor ? copy.inbox.emptyPage : waitingOnly ? copy.inbox.noWaiting : copy.inbox.emptyTitle}
              description={cursor ? undefined : waitingOnly ? v2Copy.noNewChatHint : copy.inbox.emptyDetail}
              actions={
                cursor || waitingOnly ? (
                  <MerchantLinkButton
                    href={conversationInboxHref(locale, storeId, undefined, cursor ? waitingOnly : false)}
                    variant="secondary"
                  >
                    {cursor ? copy.inbox.firstPage : copy.inbox.allThreads}
                  </MerchantLinkButton>
                ) : undefined
              }
            />
          </div>
        ) : (
          <ul className={styles.inboxList} aria-label={copy.inbox.listLabel}>
            {items.map(({ latest, ...conversation }) => {
              const buyer = conversationBuyerLabel(conversation, copy);
              const returnParams = new URLSearchParams();
              if (cursor) returnParams.set("inboxCursor", cursor);
              if (waitingOnly) returnParams.set("inboxView", "waiting");
              const returnQuery = returnParams.size ? `?${returnParams}` : "";
              const isWaiting = conversation.status === "waiting_for_merchant";

              return (
                <li key={conversation.id}>
                  <Link
                    className={`conversation-row ${styles.inboxRow}${isWaiting ? ` ${styles.inboxRowWaiting}` : ""}`}
                    data-status={conversation.status}
                    data-merchant-v2="m37-inbox-row"
                    href={`${base}/${conversation.id}${returnQuery}`}
                    prefetch={false}
                  >
                    <span className={styles.inboxRowTop}>
                      <span aria-hidden="true" className={styles.buyerAvatar}>
                        {Array.from(buyer.trim())[0]?.toUpperCase() || <MerchantIcon name="user" size={18} />}
                      </span>
                      <span className={styles.buyerName}>
                        <bdi>{buyer}</bdi>{" "}
                        <bdi dir="ltr" className={`conversation-buyer-ref ${styles.buyerRef}`}>
                          #{conversation.buyerId.slice(0, 8)}
                        </bdi>
                      </span>
                      <time className={styles.rowTime} dateTime={conversation.lastActivityAt}>
                        {formatConversationTime(conversation.lastActivityAt, locale)}
                      </time>
                    </span>

                    <p className={styles.rowContext}>
                      {conversation.context.kind === "order" ? (
                        <bdi>
                          {copy.context.order}{" "}
                          <bdi dir="ltr">#{conversation.context.number}</bdi>
                        </bdi>
                      ) : (
                        <bdi>{conversationContextLabel(conversation.context, copy, locale)}</bdi>
                      )}
                    </p>

                    <p className={styles.rowSnippet}>
                      <span className={styles.rowSenderPrefix}>
                        <bdi>{latest.senderRole === "merchant" ? copy.inbox.you : buyer}</bdi>
                        {locale === "ar" ? "\u200F:\u00A0" : "\u200E:\u00A0"}
                      </span>
                      <bdi dir="auto">{latest.text}</bdi>
                    </p>

                    <span className={styles.rowBadges}>
                      <ConversationStateBadgeV2 status={conversation.status} copy={copy} />
                      <DeliveryBadgeV2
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

        <p className={styles.noteText}>
          {waitingOnly ? copy.inbox.recentNote : copy.inbox.sortNote}
        </p>

        {nextCursor || cursor ? (
          <nav className={styles.pagination} aria-label={copy.inbox.listLabel} data-merchant-v2="m37-pagination">
            {cursor ? (
              <MerchantLinkButton
                href={conversationInboxHref(locale, storeId, undefined, waitingOnly)}
                variant="secondary"
                compact
                prefetch={false}
              >
                {copy.inbox.firstPage} <LinkProgress label={copy.inbox.loading} />
              </MerchantLinkButton>
            ) : <span />}
            {nextCursor ? (
              <MerchantLinkButton
                href={conversationInboxHref(locale, storeId, nextCursor, waitingOnly)}
                variant="secondary"
                compact
                prefetch={false}
              >
                {copy.inbox.loadMore} <LinkProgress label={copy.inbox.loading} />
              </MerchantLinkButton>
            ) : null}
          </nav>
        ) : null}
      </section>

      {readiness.primary === "dashboard" ? (
        <MerchantNotice className={`form-notice ${styles.noticeIsolate}`} tone="info" icon="info" role="status">
          {copy.inbox.noRecipient}
        </MerchantNotice>
      ) : null}

      <div id="conversation-notifications" tabIndex={-1}>
        <RouteReadinessPanelV2
          readiness={readiness}
          storeId={storeId}
          locale={locale}
          copy={copy}
          v2Copy={v2Copy}
          showBuyer={false}
        />
      </div>
    </div>
  );
}
