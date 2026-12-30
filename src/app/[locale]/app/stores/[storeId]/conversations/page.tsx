import { notFound, redirect } from "next/navigation";
import { database } from "@/db/client";
import { decodeInboxCursor, encodeInboxCursor } from "@/http/conversation-cursor";
import { conversationsCopy } from "@/i18n/conversations";
import { isLocale } from "@/i18n/locale";
import { merchantV2ConversationsCopy } from "@/i18n/merchant-v2-conversations";
import { loadConversationRouteReadiness } from "@/modules/channels";
import { conversationsEnabled, listInbox } from "@/modules/conversations";
import { AppError, isMerchantWriter } from "@/modules/identity";
import { getStoreSettings } from "@/modules/stores";
import { conversationAvailability } from "@/shared/conversation-availability";
import { conversationInboxHref } from "@/ui/conversation-context";
import { ConversationDisabledView, ConversationInboxV2 } from "@/ui/merchant-v2/conversations";
import { requireUserPage } from "../../../../_lib/page-session";
import { isStoreRouteUnavailable } from "../../../../_lib/store-route-unavailable";
import { toConversationDto, toMessageDto } from "./dto";

export const dynamic = "force-dynamic";

export default async function MerchantConversationsPage({
  params,
  searchParams,
}: PageProps<"/[locale]/app/stores/[storeId]/conversations">) {
  const { locale, storeId } = await params;
  if (!isLocale(locale)) notFound();
  const query = await searchParams;
  const waitingOnly = query.view === "waiting";
  const cursorValue = Array.isArray(query.cursor) ? query.cursor[0] : query.cursor;
  const principal = await requireUserPage(
    locale,
    conversationInboxHref(locale, storeId, cursorValue, waitingOnly),
  );
  const copy = conversationsCopy[locale];
  const v2Copy = merchantV2ConversationsCopy[locale];
  const db = database();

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

  if (!conversationsEnabled(storeId)) {
    return (
      <ConversationDisabledView
        locale={locale}
        storeName={storeName}
        copy={copy}
        v2Copy={v2Copy}
      />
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
      waitingOnly,
    });
    readiness = await loadConversationRouteReadiness(db, storeId);
  } catch (error) {
    if (cursorValue && error instanceof AppError && error.code === "invalid_input" && error.field === "cursor") {
      redirect(conversationInboxHref(locale, storeId, undefined, waitingOnly));
    }
    if (isStoreRouteUnavailable(error)) {
      notFound();
    }
    throw error;
  }

  return (
    <ConversationInboxV2
      key={`${locale}/${storeId}/${waitingOnly}/${cursorValue ?? ""}`}
      locale={locale}
      storeId={storeId}
      storeName={storeName}
      cursor={cursorValue}
      waitingOnly={waitingOnly}
      initial={{
        items: inbox.items.map(({ latest, ...conversation }) => ({
          ...toConversationDto(conversation),
          latest: toMessageDto(latest),
        })),
        nextCursor: inbox.nextCursor ? encodeInboxCursor(inbox.nextCursor) : null,
        waitingForMerchant: inbox.waitingForMerchant,
        ...conversationAvailability(storeStatus, canWrite),
        readiness,
      }}
      copy={copy}
      v2Copy={v2Copy}
    />
  );
}
