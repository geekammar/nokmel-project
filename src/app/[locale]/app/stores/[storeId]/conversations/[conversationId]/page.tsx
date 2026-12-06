import Link from "next/link";
import { notFound } from "next/navigation";
import { database } from "@/db/client";
import { decodeHistoryCursor, encodeHistoryCursor } from "@/http/conversation-cursor";
import { conversationsCopy } from "@/i18n/conversations";
import { isLocale } from "@/i18n/locale";
import { loadConversationRouteReadiness } from "@/modules/channels";
import { conversationsEnabled, getConversation, listMessages } from "@/modules/conversations";
import { AppError } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { conversationContextLabel } from "@/ui/conversation-context";
import { RouteReadinessPanel } from "@/ui/conversation-readiness";
import { ConversationThread } from "@/ui/conversation-thread";
import { pageCsrfToken, requireUserPage } from "../../../../../_lib/page-session";
import { toConversationDto, toMessageDto } from "../dto";

export const dynamic = "force-dynamic";

function formatWhen(value: Date, locale: "ar" | "en"): string {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(value);
}

export default async function MerchantConversationPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/conversations/[conversationId]">) {
  const { locale, storeId, conversationId } = await params;
  if (!isLocale(locale)) notFound();
  const principal = await requireUserPage(
    locale,
    `/${locale}/app/stores/${storeId}/conversations/${conversationId}`,
  );
  const query = await searchParams;
  const cursorValue = Array.isArray(query.cursor) ? query.cursor[0] : query.cursor;
  const copy = conversationsCopy[locale];
  const db = database();
  const enabled = conversationsEnabled(storeId);

  let storeName: string;
  let storeStatus: "draft" | "active" | "suspended";
  try {
    const settings = await getStoreSettings(db, principal, storeId);
    storeName = (locale === "ar" ? settings.settings.nameAr : settings.settings.nameEn) ||
      settings.settings.name;
    storeStatus = settings.access.storeStatus;
  } catch (error) {
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  if (!enabled) {
    return (
      <div className="workspace-main">
        <p>
          <Link className="text-link workspace-back" href={`/${locale}/app/stores/${storeId}/conversations`}>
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
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const csrf = await pageCsrfToken(locale);
  const buyerName = conversation.buyerDisplayName?.trim() || copy.detail.buyer;
  const context = conversationContextLabel(conversation.context, copy, locale);
  const readOnly = storeStatus === "suspended";
  const initialConversation = toConversationDto(conversation);
  const initialMessages = history.messages.map(toMessageDto);
  const initialNextCursor = history.nextCursor ? encodeHistoryCursor(history.nextCursor) : null;

  return (
    <div className="workspace-main conversations-workspace" data-testid="conversation-detail">
      <div className="section-heading store-heading">
        <p>
          <Link className="text-link workspace-back" href={`/${locale}/app/stores/${storeId}/conversations`}>
            {copy.detail.back}
          </Link>
        </p>
        <div className="conversation-heading">
          <div>
            <h1>{buyerName}</h1>
            <p className="muted">{storeName} · {context}</p>
          </div>
          <p className="muted">
            {copy.detail.lastActivity}:{" "}
            <time dateTime={conversation.lastActivityAt.toISOString()}>
              {formatWhen(conversation.lastActivityAt, locale)}
            </time>
          </p>
        </div>
      </div>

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
        readOnly={readOnly}
      />

      <RouteReadinessPanel
        readiness={readiness}
        storeId={storeId}
        locale={locale}
        copy={copy}
        showBuyer
      />
    </div>
  );
}
