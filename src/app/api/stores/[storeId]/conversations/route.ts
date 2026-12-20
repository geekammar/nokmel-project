import { conversationAvailability } from "@/shared/conversation-availability";
import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { decodeInboxCursor, encodeInboxCursor } from "@/http/conversation-cursor";
import { merchantReadRequest } from "@/http/merchant-request";
import { loadConversationRouteReadiness } from "@/modules/channels";
import { conversationsEnabled, listInbox } from "@/modules/conversations";
import { AppError, isMerchantWriter } from "@/modules/identity";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/conversations">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal, access } = await merchantReadRequest(request, storeId);
    if (!conversationsEnabled(storeId)) throw new AppError("not_found", 404);
    const url = new URL(request.url);
    const cursor = decodeInboxCursor(url.searchParams.get("cursor"));
    const limitValue = url.searchParams.get("limit");
    const limit = limitValue === null ? undefined : Number(limitValue);
    const [inbox, readiness] = await Promise.all([
      listInbox(db, {
        storeId,
        actor: { kind: "dashboard", principal },
        cursor,
        limit,
        waitingOnly: url.searchParams.get("view") === "waiting",
      }),
      loadConversationRouteReadiness(db, storeId),
    ]);
    return apiJson({
      waitingForMerchant: inbox.waitingForMerchant,
      items: inbox.items,
      nextCursor: inbox.nextCursor ? encodeInboxCursor(inbox.nextCursor) : null,
      readiness,
      ...conversationAvailability(access.storeStatus, isMerchantWriter(access.role)),
    });
  } catch (error) {
    return apiError(error);
  }
}
