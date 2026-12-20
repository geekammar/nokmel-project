import { isSyntheticStagingConversation } from "@/shared/staging-conversations";
import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { buyerRelayRoute, createTelegramProvider, deliverTelegramConversationMessage } from "@/modules/channels";
import { conversationsEnabled, getConversationMessage, retryDashboardReply } from "@/modules/conversations";
import { AppError } from "@/modules/identity";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/conversations/[conversationId]/messages/[messageId]/retry">,
) {
  try {
    const { storeId, conversationId, messageId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    if (!conversationsEnabled(storeId)) throw new AppError("not_found", 404);
    if (isSyntheticStagingConversation(storeId)) throw new AppError("linking_disabled", 503);
    const body = await readJsonObject(request, 2_048);
    const actor = { kind: "dashboard" as const, principal };
    const result = await retryDashboardReply(db, {
      storeId, actor, conversationId, messageId,
      operationKey: typeof body.operationKey === "string" ? body.operationKey : "",
      resolveRoute: (tx, buyerId) => buyerRelayRoute(tx, storeId, buyerId),
    });
    if (result.queued) {
      await deliverTelegramConversationMessage(db, createTelegramProvider(), storeId, messageId);
    }
    const message = await getConversationMessage(db, { storeId, actor, conversationId, messageId });
    return apiJson({ ...result, message });
  } catch (error) {
    return apiError(error);
  }
}
