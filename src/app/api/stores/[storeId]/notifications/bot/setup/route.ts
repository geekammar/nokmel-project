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
  getNotificationBotStatus,
  rotateNotificationBot,
  startNotificationBotLink,
} from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/notifications/bot/setup">,
) {
  try {
    if (hasStageManagedPolicy()) throw new AppError("linking_disabled", 503);
    if (managedBotsEnabled()) throw new AppError("linking_disabled", 503);
    if (process.env.TELEGRAM_NOTIFICATION_BOT_APPROVED !== "true") {
      throw new AppError("notification_bot_disabled", 503);
    }
    const { storeId } = await context.params;
    const { db, principal } = await merchantRequest(request, storeId, "write");
    const body = await readJsonObject(request);
    const provider = createTelegramProvider();
    const input = {
      storeId,
      botToken: body.botToken,
      operationKey: body.operationKey,
      appOrigin: telegramWebhookOrigin(),
      provider,
      recoverExactConfig: body.recoverExactConfig === true,
    };
    const started =
      body.rotate === true
        ? await rotateNotificationBot(db, principal, input)
        : await startNotificationBotLink(db, principal, input);
    const status = await getNotificationBotStatus(db, principal, storeId);
    return apiJson({ started, status });
  } catch (error) {
    return apiError(error);
  }
}
