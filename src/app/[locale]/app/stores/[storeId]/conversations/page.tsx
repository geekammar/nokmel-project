import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { decodeInboxCursor, encodeInboxCursor } from "@/http/conversation-cursor";
import { conversationsCopy } from "@/i18n/conversations";
import { isLocale } from "@/i18n/locale";
import { loadConversationRouteReadiness } from "@/modules/channels";
import { conversationsEnabled, listInbox } from "@/modules/conversations";
import { AppError } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { RouteReadinessPanel } from "@/ui/conversation-readiness";
import { ConversationInbox } from "@/ui/conversation-inbox";
import { conversationInboxHref } from "@/ui/conversation-context";
import { ToneIcon } from "@/ui/order-status";
import { requireUserPage } from "../../../../_lib/page-session";
import { toConversationDto, toMessageDto } from "./dto";
import "./conversations.css";

export const dynamic = "force-dynamic";

export default async function MerchantConversationsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/conversations">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const cursorValue = Array.isArray(query.cursor) ? query.cursor[0] : query.cursor;
  const principal = await requireUserPage(
    locale,
    conversationInboxHref(locale, storeId, cursorValue),
  );
  const copy = conversationsCopy[locale];
  const db = database();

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

  const enabled = conversationsEnabled(storeId);
  if (!enabled) {
    return (
      <div className="workspace-main">
        <div className="section-heading workspace-heading store-heading">
          <h1>{copy.inbox.title}</h1>
          <p className="muted">{storeName}</p>
        </div>
        <section className="panel" aria-labelledby="conversations-disabled-title">
          <h2 id="conversations-disabled-title">{copy.inbox.disabledTitle}</h2>
          <p className="muted">{copy.inbox.disabledDetail}</p>
        </section>
      </div>
    );
  }

  let inbox: Awaited<ReturnType<typeof listInbox>>;
  let readiness: Awaited<ReturnType<typeof loadConversationRouteReadiness>>;
  try {
    const cursor = decodeInboxCursor(cursorValue);
    inbox = await listInbox(db, {
      storeId,
      actor: { kind: "dashboard", principal },
      cursor,
    });
    readiness = await loadConversationRouteReadiness(db, storeId);
  } catch (error) {
    if (cursorValue && error instanceof AppError && error.code === "invalid_input" && error.field === "cursor") {
      redirect(conversationInboxHref(locale, storeId));
    }
    if (error instanceof AppError && ["forbidden", "not_found", "invalid_input"].includes(error.code)) {
      notFound();
    }
    throw error;
  }

  const readOnly = storeStatus === "suspended";
  const items = inbox.items.map(({ latest, ...conversation }) => ({
    conversation: toConversationDto(conversation),
    latest: toMessageDto(latest),
  }));
  const nextCursor = inbox.nextCursor ? encodeInboxCursor(inbox.nextCursor) : null;

  return (
    <div className="workspace-main conversations-workspace">
      <div className="section-heading workspace-heading store-heading conversations-heading">
        <div>
          <h1>{copy.inbox.title}</h1>
          <p className="conversation-identity"><bdi>{storeName}</bdi> · {copy.detail.channel}</p>
          <p className="muted">{copy.inbox.description}</p>
        </div>
        <div className="inbox-waiting" aria-live="polite">
          <span className="inbox-waiting-count" data-testid="waiting-count">
            {inbox.waitingForMerchant}
          </span>
          <span>{copy.inbox.waitingCount}</span>
          <span className="form-note">{copy.inbox.waitingHint}</span>
        </div>
      </div>

      {readOnly ? (
        <p className="form-notice" role="status">
          <ToneIcon tone="warning" />
          {copy.inbox.readOnly}
        </p>
      ) : null}

      {readiness.primary === "dashboard" ? (
        <p className="form-notice" role="status">
          <ToneIcon tone="info" />
          {copy.inbox.noRecipient}
        </p>
      ) : null}

      <ConversationInbox
        locale={locale}
        storeId={storeId}
        items={items}
        nextCursor={nextCursor}
        cursor={cursorValue}
        copy={copy}
      />

      <RouteReadinessPanel
        readiness={readiness}
        storeId={storeId}
        locale={locale}
        copy={copy}
        showBuyer={false}
      />
    </div>
  );
}
