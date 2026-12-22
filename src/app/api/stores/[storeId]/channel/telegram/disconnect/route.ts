import { AppError } from "@/modules/identity";
import { hasStageManagedPolicy } from "@/shared/staging-managed";
import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { disconnectStorefrontBot, getTelegramChannelStatus } from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/channel/telegram/disconnect">,
) {
  try {
    if (hasStageManagedPolicy()) throw new AppError("linking_disabled", 503);
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    await disconnectStorefrontBot(db, principal, storeId);
    return apiJson({ status: await getTelegramChannelStatus(db, principal, storeId) });
  } catch (error) {
    return apiError(error);
  }
}
