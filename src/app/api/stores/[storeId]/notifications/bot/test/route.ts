import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { createTelegramProvider, testNotificationBot } from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/notifications/bot/test">,
) {
  try {
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const result = await testNotificationBot(db, principal, {
      storeId,
      operationKey: body.operationKey,
      provider: createTelegramProvider(),
    });
    return apiJson({ result });
  } catch (error) {
    return apiError(error);
  }
}
