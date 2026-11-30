import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { confirmNotificationBotLink } from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/notifications/bot/confirm">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const confirmed = await confirmNotificationBotLink(db, principal, {
      storeId,
      botId: body.botId,
      attemptId: body.attemptId,
      operationKey: body.operationKey,
    });
    return apiJson({ status: confirmed.status, replayed: confirmed.replayed });
  } catch (error) {
    return apiError(error);
  }
}
