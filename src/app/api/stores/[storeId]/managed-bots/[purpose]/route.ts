import { allowsStagingManagedOwner, stagingManagedEnrollment } from "@/shared/staging-managed";
import type { NextRequest } from "next/server";
import { apiError, apiJson } from "@/http/api-response";
import { merchantRequest } from "@/http/merchant-request";
import { readJsonObject } from "@/http/request";
import { AppError } from "@/modules/identity";
import {
  createTelegramManagerProvider, createTelegramProvider, managedBotAttempt, ensureDiscoveryManagerWebhook,
  managedBotPurpose, managedBotsEnabled, provisionManagedBot, resumeManagedNotificationLink, prepareManagedMerchantRecovery, recoverKnownManagedBot, cancelManagedBotAttempt,
} from "@/modules/channels";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/stores/[storeId]/managed-bots/[purpose]">,
) {
  try {
    const params = await context.params;
    const purpose = managedBotPurpose(params.purpose);
    const linkApproved = purpose === "storefront"
      ? process.env.TELEGRAM_LINKING_APPROVED === "true"
      : process.env.TELEGRAM_NOTIFICATION_BOT_APPROVED === "true";
    if (!managedBotsEnabled() || !linkApproved) throw new AppError("linking_disabled", 503);
    const { db, principal, access, storeId } = await merchantRequest(request, params.storeId, "write");
    if (access.role !== "owner" || !allowsStagingManagedOwner(storeId, principal.userId)) throw new AppError("forbidden", 403);
    const body = await readJsonObject(request);
    const input = { storeId, owner: principal, purpose };
    if (body.action === "switch-account") {
      if (typeof body.attemptId !== "string" || body.confirm !== true) throw new AppError("invalid_input", 400);
      const attempt = await managedBotAttempt(db, { ...input, start: false, switchAttemptId: body.attemptId });
      return apiJson({ attempt });
    }
    if (body.action === "status" || body.action === "start") {
      const attempt = await managedBotAttempt(db, { ...input, start: body.action === "start" });
      // Only a successful, eligible owner's explicit start may restore a missing
      // Discovery manager webhook. Status polling never contacts Telegram.
      if (body.action === "start" && attempt?.managerLink && stagingManagedEnrollment()?.mode === "discovery") {
        await ensureDiscoveryManagerWebhook(purpose);
      }
      return apiJson({ attempt });
    }
    // The provisioning service owns the environment policy for recovery,
    // including Production Discovery. Keep its status and action gates aligned.
    if (body.action === "cancel") {
      const attempt = await cancelManagedBotAttempt(db, { ...input, attemptId: body.attemptId });
      return apiJson({ attempt });
    }
    if (body.action === "recover-known") {
      const attempt = await recoverKnownManagedBot(db, {
        ...input, attemptId: body.attemptId,
        managerProvider: createTelegramManagerProvider(),
        provider: createTelegramProvider(),
      });
      return apiJson({ attempt });
    }
    if (body.action === "recover-existing") {
      const attempt = await prepareManagedMerchantRecovery(db, { ...input, attemptId: body.attemptId, username: body.username });
      return apiJson({ attempt });
    }
    if (body.action === "resume" && purpose === "merchant") {
      const deepLink = await resumeManagedNotificationLink(db, principal, storeId, body.attemptId);
      return apiJson({ deepLink });
    }
    if (body.action !== "provision") throw new AppError("invalid_input", 400);
    const result = await provisionManagedBot(db, {
      ...input, attemptId: body.attemptId, candidateUsername: body.candidateUsername,
      managerProvider: createTelegramManagerProvider(),
      provider: createTelegramProvider(),
    });
    return apiJson({ ok: true, deepLink: result?.deepLink ?? null });
  } catch (error) {
    return apiError(error);
  }
}


