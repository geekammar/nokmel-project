import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { disconnectNotificationBot } from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/notifications/bot/disconnect">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const result = await disconnectNotificationBot(db, principal, {
      storeId,
      operationKey: body.operationKey,
    });
    return apiJson({ result });
  } catch (error) {
    return apiError(error);
  }
}
