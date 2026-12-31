import { AppError } from "@/modules/identity";
import { hasStageManagedPolicy } from "@/shared/staging-managed";
import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { disconnectStorefrontBot, getTelegramChannelStatus, managedBotsEnabled } from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/channel/telegram/disconnect">,
) {
  try {
    if (hasStageManagedPolicy()) throw new AppError("linking_disabled", 503);
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body: Record<string, unknown> = managedBotsEnabled() || request.headers.get("content-type")?.includes("application/json")
      ? await readJsonObject(request) : {};
    const expected = managedBotsEnabled() || body.connectionId !== undefined ? {
      connectionId: body.connectionId, providerBotId: body.providerBotId, status: body.status, attemptId: body.attemptId,
    } : undefined;
    await disconnectStorefrontBot(db, principal, storeId, new Date(), expected);
    return apiJson({ status: await getTelegramChannelStatus(db, principal, storeId) });
  } catch (error) {
    return apiError(error);
  }
}

