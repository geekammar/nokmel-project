import { conversationAvailability } from "@/shared/conversation-availability";
import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { decodeHistoryCursor, decodeInboxCursor, encodeHistoryCursor } from "@/http/conversation-cursor";
import { conversationsCopy } from "@/i18n/conversations";
import { isLocale } from "@/i18n/locale";
import { loadConversationRouteReadiness } from "@/modules/channels";
import { getMerchantProduct } from "@/modules/catalog";
import { conversationsEnabled, getConversation, listMessages } from "@/modules/conversations";
import { AppError, isMerchantWriter } from "@/modules/identity";
import { isStoreRouteUnavailable } from "../../../../../_lib/store-route-unavailable";
import { getMerchantOrder } from "@/modules/orders";
import { getStoreSettings } from "@/modules/stores";
import { ConversationBuyerIdentity } from "@/ui/conversation-buyer-identity";
import { conversationContextLabel, conversationInboxHref } from "@/ui/conversation-context";
import { RouteReadinessPanel } from "@/ui/conversation-readiness";
import { ConversationThread } from "@/ui/conversation-thread";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { toConversationDto, toMessageDto } from "../dto";
import "../conversations.css";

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
  const db = database();
  const enabled = conversationsEnabled(storeId);

  let storeName: string;
  let canWrite: boolean;
  let storeStatus: "draft" | "active" | "suspended";
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    storeName = (locale === "ar" ? settings.settings.nameAr : settings.settings.nameEn) ||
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
      <div className="workspace-main">
        <p>
          <Link className="text-link workspace-back" href={backHref}>
            {copy.detail.back}
          </Link>
        </p>
        <section className="panel" aria-labelledby="conversation-disabled-title">
          <h1 id="conversation-disabled-title">{copy.inbox.disabledTitle}</h1>
          <p className="muted">{copy.inbox.disabledDetail}</p>
        </section>
      </div>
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
      contextLink = { href: `/${locale}/app/stores/${storeId}/products/${ref.id}`, label: copy.detail.viewProduct };
    } else if (ref.kind === "order") {
      const order = await getMerchantOrder(db, principal, storeId, ref.id);
      if (order.buyerId === conversation.buyerId) {
        contextLink = { href: `/${locale}/app/stores/${storeId}/orders/${ref.id}`, label: copy.detail.viewOrder };
      }
    }
  } catch (error) {
    if (error instanceof AppError && error.code === "membership_revoked") notFound();
    if (!(error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code))) throw error;
  }

  return (
    <div className="workspace-main conversations-workspace" data-testid="conversation-detail">
      <div className="section-heading store-heading">
        <p>
          <Link className="text-link workspace-back" href={backHref}>
            {copy.detail.back}
          </Link>
        </p>
        <div className="conversation-heading">
          <div>
            <h1><ConversationBuyerIdentity buyer={initialConversation} copy={copy} /></h1>
            <p className="conversation-identity"><bdi>{storeName}</bdi> · {copy.detail.channel}</p>
          </div>
          <div className="conversation-commerce">
            <bdi>{context}</bdi>
            {contextLink ? <Link className="text-link" href={contextLink.href}>{contextLink.label}</Link> : null}
          </div>
        </div>
      </div>

      {readiness.dashboardOnly ? <p className="form-notice" role="status">{copy.stagingDashboardOnly}</p> : null}
      <ConversationThread
        key={conversation.id}
        locale={locale}
        storeId={storeId}
        csrf={csrf}
        copy={copy}
        initialConversation={initialConversation}
        initialMessages={initialMessages}
        initialNextCursor={initialNextCursor}
        initialBuyerRouteReady={readiness.buyerReply.status === "ready"}
        {...availability}
      />

      <details className="conversation-route-details">
        <summary>{copy.readiness.title}</summary>
        <RouteReadinessPanel readiness={readiness} storeId={storeId} locale={locale} copy={copy} showBuyer />
      </details>
    </div>
  );
}
