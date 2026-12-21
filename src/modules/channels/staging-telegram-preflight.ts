import { AppError } from "../identity";
import { isStagingTelegramWebhookBot, type PilotBotRole, usesHostedStagingTelegramBoundary } from "@/shared/staging-telegram";
import type { TelegramProvider } from "./telegram-provider";

/** Prove the dedicated, unclaimed bot before any pilot DB reservation. The
 * normal claim fence still rechecks its webhook immediately before setting it. */
export async function preflightStagingManualTelegramBot(input: {
  role: PilotBotRole;
  storeId: string;
  owner: boolean;
  token: string;
  provider: Pick<TelegramProvider, "getMe" | "getWebhookUrl">;
  existingConfigRecovery: boolean;
}) {
  if (!usesHostedStagingTelegramBoundary()) return false;
  const id = input.token.split(":")[0];
  if (!isStagingTelegramWebhookBot(input.role, input.storeId, id)) throw new AppError("not_found", 404);
  if (!input.owner) throw new AppError("forbidden", 403);
  if (input.existingConfigRecovery) throw new AppError("conflict", 409);
  try {
    const bot = await input.provider.getMe({ token: input.token });
    if (bot.id !== id) throw new AppError("channel_provider_error", 502);
    if (await input.provider.getWebhookUrl({ token: input.token }) !== "") {
      throw new AppError(input.role === "storefront" ? "channel_webhook_conflict" : "notification_webhook_conflict", 409);
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(input.role === "storefront" ? "channel_provider_error" : "notification_provider_error", 502);
  }
  return true;
}
