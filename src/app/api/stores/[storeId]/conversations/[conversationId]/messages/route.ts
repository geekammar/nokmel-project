import { isSyntheticStagingConversation } from "@/shared/staging-conversations";
import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { buyerRelayRoute, createTelegramProvider, deliverTelegramConversationMessage } from "@/modules/channels";
import { appendReply, conversationsEnabled, getConversation, getConversationMessage } from "@/modules/conversations";
import { AppError } from "@/modules/identity";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/conversations/[conversationId]/messages">,
) {
  try {
    const { storeId, conversationId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    if (!conversationsEnabled(storeId)) throw new AppError("not_found", 404);
    const body = await readJsonObject(request, 8_192);
    const actor = { kind: "dashboard" as const, principal };
    const conversation = await getConversation(db, { storeId, actor, conversationId });
    const dashboardOnly = isSyntheticStagingConversation(storeId);
    const route = dashboardOnly ? { kind: "unavailable" as const }
      : await db.transaction((tx) => buyerRelayRoute(tx, storeId, conversation.buyerId));
    const result = await appendReply(db, {
      storeId,
      actor,
      conversationId,
      parentId: typeof body.parentId === "string" ? body.parentId : "",
      text: typeof body.text === "string" ? body.text : "",
      source: {
        kind: "dashboard",
        operationKey: typeof body.operationKey === "string" ? body.operationKey : "",
      },
      route,
    });
    let message = result.message;
    if (!dashboardOnly && message.delivery.status === "pending") {
      await deliverTelegramConversationMessage(db, createTelegramProvider(), storeId, message.id);
      message = await getConversationMessage(db, { storeId, actor, conversationId, messageId: message.id });
    }
    const current = await getConversation(db, { storeId, actor, conversationId });
    return apiJson({ message, replayed: result.replayed, conversation: current });
  } catch (error) {
    return apiError(error);
  }
}
