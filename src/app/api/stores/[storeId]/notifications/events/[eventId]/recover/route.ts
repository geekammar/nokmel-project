import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { recoverNotificationEvent } from "@/modules/notifications";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/notifications/events/[eventId]/recover">,
) {
  try {
    const { storeId, eventId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const recovered = await recoverNotificationEvent(db, principal, {
      storeId,
      eventId,
      operationKey: body.operationKey,
    });
    return apiJson({ recovered });
  } catch (error) {
    return apiError(error);
  }
}
