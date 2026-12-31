import { hasStageManagedPolicy } from "@/shared/staging-managed";
import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { AppError } from "@/modules/identity";
import { disconnectNotificationBot, managedBotsEnabled } from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/notifications/bot/disconnect">,
) {
  try {
    if (hasStageManagedPolicy()) throw new AppError("linking_disabled", 503);
    const { storeId } = await context.params;
    const { db, principal, access } = await merchantRequest(request, storeId, "write");
    if (managedBotsEnabled() && access.role !== "owner") throw new AppError("forbidden", 403);
    const body = await readJsonObject(request);
    const result = await disconnectNotificationBot(db, principal, {
      storeId,
      operationKey: body.operationKey,
      expected: managedBotsEnabled() || body.botId !== undefined
        ? { botId: body.botId, generation: body.generation, status: body.status } : undefined,
    });
    return apiJson({ result });
  } catch (error) {
    return apiError(error);
  }
}

