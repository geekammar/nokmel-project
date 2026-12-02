import { AppError } from "../identity";
import { assertAppOrigin, assertBotToken, assertWebhookSecretHeader } from "./validation";

export type ManagedBotPurpose = "storefront" | "merchant";

const managers = {
  storefront: { username: "Nokmelxyz_bot", env: "TELEGRAM_STOREFRONT_MANAGER" },
  merchant: { username: "Nokmelnotif_bot", env: "TELEGRAM_MERCHANT_MANAGER" },
} as const;

export function managedBotPurpose(value: unknown): ManagedBotPurpose {
  if (value === "storefront" || value === "merchant") return value;
  throw new AppError("not_found", 404);
}

export function managedBotsEnabled(): boolean {
  return process.env.TELEGRAM_MANAGED_BOTS_ENABLED === "true";
}

/** Public display value only; manager credentials stay inside managedBotConfig. */
export function managedBotUsername(purpose: ManagedBotPurpose): string {
  return managers[purpose].username;
}

export function telegramWebhookOrigin(): string {
  return assertAppOrigin(process.env.TELEGRAM_WEBHOOK_ORIGIN || process.env.APP_ORIGIN);
}

export function managedBotConfig(purpose: ManagedBotPurpose) {
  if (!managedBotsEnabled()) throw new AppError("linking_disabled", 503);
  const { username, env } = managers[purpose];
  try {
    const token = assertBotToken(process.env[`${env}_TOKEN`]);
    const secret = assertWebhookSecretHeader(process.env[`${env}_WEBHOOK_SECRET`]);
    const other = managers[purpose === "storefront" ? "merchant" : "storefront"];
    const botId = token.split(":")[0];
    const origin = assertAppOrigin(process.env.TELEGRAM_WEBHOOK_ORIGIN);
    if (
      secret.length < 32 ||
      secret === process.env[`${other.env}_WEBHOOK_SECRET`] ||
      botId === process.env[`${other.env}_TOKEN`]?.trim().split(":")[0] ||
      !origin.startsWith("https://") ||
      origin === assertAppOrigin(process.env.APP_ORIGIN)
    ) {
      throw new Error("manager configuration");
    }
    return { username, token, botId, secret, origin };
  } catch {
    throw new AppError("channel_provider_config", 503);
  }
}
