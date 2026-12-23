import { after, type NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { acquireDirectTelegramSlot, readTelegramWebhookBody } from "@/http/staging-telegram-direct";
import {
  createTelegramProvider,
  handleTelegramWebhook,
  WEBHOOK_BODY_MAX_BYTES,
} from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/channels/telegram/[connectionId]/webhook">,
) {
  let release: (() => void) | undefined;
  try {
    release = acquireDirectTelegramSlot(request);
    const { connectionId } = await context.params;
    const rawBody = await readTelegramWebhookBody(request, WEBHOOK_BODY_MAX_BYTES);
    const appOrigin = process.env.APP_ORIGIN;
    if (!appOrigin) return apiJson({ error: { code: "channel_provider_config" } }, 503);
    const outcome = await handleTelegramWebhook(database(), {
      connectionId,
      scheduleConversationDelivery: after,
      secretHeader: request.headers.get("x-telegram-bot-api-secret-token") ?? undefined,
      rawBody,
      provider: createTelegramProvider(),
      appOrigin,
    });
    if (outcome === "retry") return apiJson({ error: { code: "internal" } }, 500);
    if (outcome === "busy") return apiJson({ error: { code: "conflict" } }, 503);
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  } finally {
    release?.();
  }
}
