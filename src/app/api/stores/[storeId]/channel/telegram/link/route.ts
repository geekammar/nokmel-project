import { hasStageManagedPolicy } from "@/shared/staging-managed";
import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { AppError } from "@/modules/identity";
import {
  createTelegramProvider,
  managedBotsEnabled,
  telegramWebhookOrigin,
  getTelegramChannelStatus,
  startTelegramBotLink,
} from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/channel/telegram/link">,
) {
  try {
    if (hasStageManagedPolicy()) throw new AppError("linking_disabled", 503);
    if (managedBotsEnabled()) throw new AppError("linking_disabled", 503);
    if (process.env.TELEGRAM_LINKING_APPROVED !== "true") {
      throw new AppError("linking_disabled", 503);
    }
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const started = await startTelegramBotLink(db, principal, {
      storeId,
      botToken: body.botToken,
      operationKey: body.operationKey,
      appOrigin: telegramWebhookOrigin(),
      provider: createTelegramProvider(),
      recoverExactConfig: body.recoverExactConfig === true,
    });
    const status = await getTelegramChannelStatus(db, principal, storeId);
    return apiJson({ started, status });
  } catch (error) {
    return apiError(error);
  }
}
