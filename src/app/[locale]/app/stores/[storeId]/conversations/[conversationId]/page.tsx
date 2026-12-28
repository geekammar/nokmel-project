import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { decodeHistoryCursor, decodeInboxCursor, encodeHistoryCursor } from "@/http/conversation-cursor";
import { conversationsCopy } from "@/i18n/conversations";
import { isLocale } from "@/i18n/locale";
import { merchantV2ConversationsCopy } from "@/i18n/merchant-v2-conversations";
import { getMerchantProduct } from "@/modules/catalog";
import { loadConversationRouteReadiness } from "@/modules/channels";
import { conversationsEnabled, getConversation, listMessages } from "@/modules/conversations";
import { AppError, isMerchantWriter } from "@/modules/identity";
import { getMerchantOrder } from "@/modules/orders";
import { getStoreSettings } from "@/modules/stores";
import { conversationAvailability } from "@/shared/conversation-availability";
import { ConversationBuyerIdentity } from "@/ui/conversation-buyer-identity";
import { conversationContextLabel, conversationInboxHref } from "@/ui/conversation-context";
import { MerchantIcon, MerchantNotice } from "@/ui/merchant-v2";
import {
  ConversationDisabledView,
  ConversationThreadV2,
  RouteReadinessPanelV2,
} from "@/ui/merchant-v2/conversations";
import convStyles from "@/ui/merchant-v2/conversations/conversations.module.css";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { toConversationDto, toMessageDto } from "../dto";

export const dynamic = "force-dynamic";

export default async function MerchantConversationPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/conversations/[conversationId]">) {
  const { locale, storeId, conversationId } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const cursorValue = Array.isArray(query.cursor) ? query.cursor[0] : query.cursor;
  const inboxCursor = typeof query.inboxCursor === "string" ? query.inboxCursor : undefined;
  const waitingOnly = query.inboxView === "waiting";
  let validInboxCursor: string | undefined;
  try {
    const decoded = decodeInboxCursor(inboxCursor);
    if (decoded && (!waitingOnly || decoded.priority === 0)) validInboxCursor = inboxCursor;
  } catch (error) {
    if (!(error instanceof AppError && error.code === "invalid_input")) throw error;
  }
  const backHref = conversationInboxHref(locale, storeId, validInboxCursor, waitingOnly);
  const threadQuery = new URLSearchParams();
  if (cursorValue) threadQuery.set("cursor", cursorValue);
  if (validInboxCursor) threadQuery.set("inboxCursor", validInboxCursor);
  if (waitingOnly) threadQuery.set("inboxView", "waiting");
  const principal = await requireUserPage(
    locale,
    `${conversationInboxHref(locale, storeId)}/${conversationId}${threadQuery.size ? `?${threadQuery}` : ""}`,
  );
  const copy = conversationsCopy[locale];
  const v2Copy = merchantV2ConversationsCopy[locale];
  const db = database();
  const enabled = conversationsEnabled(storeId);

  let storeName: string;
  let canWrite: boolean;
  let storeStatus: "draft" | "active" | "suspended";
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    storeName =
      (locale === "ar" ? settings.settings.nameAr : settings.settings.nameEn) ||
      settings.settings.name;
    storeStatus = settings.access.storeStatus;
    canWrite = isMerchantWriter(settings.access.role);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  if (!enabled) {
    return (
      <ConversationDisabledView
        locale={locale}
        storeName={storeName}
        backHref={backHref}
        copy={copy}
        v2Copy={v2Copy}
      />
    );
  }

  const actor = { kind: "dashboard" as const, principal };
  let conversation;
  let history;
  let readiness;
  try {
    conversation = await getConversation(db, { storeId, actor, conversationId });
    const cursor = decodeHistoryCursor(cursorValue, conversationId);
    [history, readiness] = await Promise.all([
      listMessages(db, { storeId, actor, conversationId, cursor }),
      loadConversationRouteReadiness(db, storeId, conversation.buyerId),
    ]);
  } catch (error) {
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  const csrf = await pageCsrfToken(locale);
  const context = conversationContextLabel(conversation.context, copy, locale);
  const availability = conversationAvailability(storeStatus, canWrite);
  const initialConversation = toConversationDto(conversation);
  const initialMessages = history.messages.map(toMessageDto);
  const initialNextCursor = history.nextCursor ? encodeHistoryCursor(history.nextCursor) : null;
  const ref = conversation.contextRef;
  let contextLink: { href: string; label: string } | undefined;
  try {
    if (ref.kind === "product") {
      await getMerchantProduct(db, principal, storeId, ref.id);
      contextLink = {
        href: `/${locale}/app/stores/${storeId}/products/${ref.id}`,
        label: copy.detail.viewProduct,
      };
    } else if (ref.kind === "order") {
      const order = await getMerchantOrder(db, principal, storeId, ref.id);
      if (order.buyerId === conversation.buyerId) {
        contextLink = {
          href: `/${locale}/app/stores/${storeId}/orders/${ref.id}`,
          label: copy.detail.viewOrder,
        };
      }
    }
  } catch (error) {
    if (error instanceof AppError && error.code === "membership_revoked") notFound();
    if (!(error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code))) {
      throw error;
    }
  }

  const contextMarker =
    ref.kind === "product" ? "m38" : ref.kind === "order" ? "m39" : "m38-general";

  return (
    <div
      className={`workspace-main conversations-workspace ${convStyles.workspace}`}
      data-testid="conversation-detail"
      data-merchant-v2={`conversation-detail-${contextMarker}`}
    >
      <header className={convStyles.threadHeader}>
        <Link className={`text-link workspace-back ${convStyles.inlineLink}`} href={backHref}>
          <MerchantIcon name={locale === "ar" ? "chevronEnd" : "chevronStart"} size={18} />
          <span>{copy.detail.back}</span>
        </Link>
        <div className={convStyles.threadHeadingMain}>
          <h1 className={convStyles.threadTitle}>
            <ConversationBuyerIdentity buyer={initialConversation} copy={copy} />
          </h1>
          <p className={convStyles.subtitle}>
            <bdi>{storeName}</bdi> · {copy.detail.channel}
          </p>
        </div>
        <div className={convStyles.contextBar} data-merchant-v2="conversation-context-bar">
          <span>
            <bdi>{context}</bdi>
          </span>
          {contextLink ? (
            <Link className={convStyles.inlineLink} href={contextLink.href} data-merchant-v2="conversation-context-link">
              <span>{contextLink.label}</span>
              <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={16} />
            </Link>
          ) : null}
        </div>
        {ref.kind === "order" ? (
          <p className={convStyles.noteText}>{v2Copy.orderConversationBoundary}</p>
        ) : ref.kind === "product" ? (
          <p className={convStyles.noteText}>{v2Copy.snapshotPriceNote}</p>
        ) : null}
      </header>

      {readiness.dashboardOnly ? (
        <MerchantNotice tone="info" icon="info" role="status" data-merchant-v2="thread-dashboard-only">
          {copy.stagingDashboardOnly}
        </MerchantNotice>
      ) : null}

      <ConversationThreadV2
        key={conversation.id}
        locale={locale}
        storeId={storeId}
        csrf={csrf}
        copy={copy}
        v2Copy={v2Copy}
        initialConversation={initialConversation}
        initialMessages={initialMessages}
        initialNextCursor={initialNextCursor}
        initialBuyerRouteReady={readiness.buyerReply.status === "ready"}
        {...availability}
      />

      <details className={convStyles.disclosure} data-merchant-v2="thread-readiness-disclosure">
        <summary className={convStyles.disclosureSummary}>
          <span>{copy.readiness.title}</span>
          <MerchantIcon name={locale === "ar" ? "chevronStart" : "chevronEnd"} size={16} />
        </summary>
        <div className={convStyles.disclosureBody}>
          <RouteReadinessPanelV2
            readiness={readiness}
            storeId={storeId}
            locale={locale}
            copy={copy}
            v2Copy={v2Copy}
            showBuyer
          />
        </div>
      </details>
    </div>
  );
}
