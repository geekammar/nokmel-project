import { after, type NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { acquireDirectTelegramSlot, readTelegramWebhookBody } from "@/http/staging-telegram-direct";
import {
  handleNotificationBotWebhook,
  WEBHOOK_BODY_MAX_BYTES,
} from "@/modules/channels";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/channels/notification/telegram/[botId]/webhook">,
) {
  let release: (() => void) | undefined;
  try {
    release = acquireDirectTelegramSlot(request);
    const { botId } = await context.params;
    const outcome = await handleNotificationBotWebhook(database(), {
      botId,
      scheduleConversationDelivery: after,
      secretHeader: request.headers.get("x-telegram-bot-api-secret-token") ?? undefined,
      rawBody: await readTelegramWebhookBody(request, WEBHOOK_BODY_MAX_BYTES),
    });
    return apiJson({ ok: true, outcome });
  } catch (error) {
    return apiError(error);
  } finally {
    release?.();
  }
}
