import { conversationAvailability } from "@/shared/conversation-availability";
import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { decodeHistoryCursor, encodeHistoryCursor } from "@/http/conversation-cursor";
import { merchantReadRequest } from "@/http/merchant-request";
import { loadConversationRouteReadiness } from "@/modules/channels";
import { conversationsEnabled, getConversation, listMessages } from "@/modules/conversations";
import { AppError, isMerchantWriter } from "@/modules/identity";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/conversations/[conversationId]">,
) {
  try {
    const { storeId, conversationId } = await context.params;
    const { db, principal, access } = await merchantReadRequest(request, storeId);
    if (!conversationsEnabled(storeId)) throw new AppError("not_found", 404);
    const url = new URL(request.url);
    const cursor = decodeHistoryCursor(url.searchParams.get("cursor"), conversationId);
    const limitValue = url.searchParams.get("limit");
    const limit = limitValue === null ? undefined : Number(limitValue);
    const actor = { kind: "dashboard" as const, principal };
    const conversation = await getConversation(db, { storeId, actor, conversationId });
    const [history, readiness] = await Promise.all([
      listMessages(db, { storeId, actor, conversationId, cursor, limit }),
      loadConversationRouteReadiness(db, storeId, conversation.buyerId),
    ]);
    return apiJson({
      conversation,
      messages: history.messages,
      nextCursor: history.nextCursor ? encodeHistoryCursor(history.nextCursor) : null,
      readiness,
      ...conversationAvailability(access.storeStatus, isMerchantWriter(access.role)),
    });
  } catch (error) {
    return apiError(error);
  }
}
