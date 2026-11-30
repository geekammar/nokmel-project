import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { readBoundedBody } from "@/http/request";
import {
  createTelegramManagerProvider, createTelegramProvider, handleManagedBotWebhook,
  managedBotPurpose, WEBHOOK_BODY_MAX_BYTES,
} from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/channels/managed/telegram/[purpose]/webhook">,
) {
  try {
    const { purpose } = await context.params;
    await handleManagedBotWebhook(database(), {
      purpose: managedBotPurpose(purpose),
      secretHeader: request.headers.get("x-telegram-bot-api-secret-token") ?? undefined,
      rawBody: await readBoundedBody(request, WEBHOOK_BODY_MAX_BYTES),
      managerProvider: createTelegramManagerProvider(),
      provider: createTelegramProvider(),
    });
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
