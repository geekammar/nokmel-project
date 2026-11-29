import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { confirmTelegramBotLink } from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/channel/telegram/confirm">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const confirmed = await confirmTelegramBotLink(db, principal, {
      storeId,
      connectionId: body.connectionId,
      attemptId: body.attemptId,
      operationKey: body.operationKey,
    });
    return apiJson({ status: confirmed.status, replayed: confirmed.replayed });
  } catch (error) {
    return apiError(error);
  }
}
