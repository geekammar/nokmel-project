import { hasStageManagedPolicy, stagingManagedEnrollment, stagingTelegramIngressMode, requestsDirectStagingTelegram } from "@/shared/staging-managed";
import { AppError } from "../identity";
import { isProtectedRenderStaging } from "@/shared/staging-conversations";
import { assertAppOrigin, assertBotToken, assertTelegramUsername, assertWebhookSecretHeader } from "./validation";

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
  if (requestsDirectStagingTelegram() && stagingTelegramIngressMode() !== "direct-test") return false;
  if (hasStageManagedPolicy()) {
    if (!stagingManagedEnrollment()) return false;
    try { stagingManagerDiagnosticsConfig(); } catch { return false; }
  }
  return process.env.TELEGRAM_MANAGED_BOTS_ENABLED === "true";
}

/** Public display value only; manager credentials stay inside managedBotConfig. */
export function managedBotUsername(purpose: ManagedBotPurpose): string {
  if (hasStageManagedPolicy()) {
    try { return stagingManagerDiagnosticsConfig()[purpose].username; } catch { return ""; }
  }
  return managers[purpose].username;
}

export function telegramWebhookOrigin(): string {
  if (hasStageManagedPolicy()) {
    const scope = stagingManagedEnrollment();
    if (!scope || !managedBotsEnabled()) throw new AppError("linking_disabled", 503);
    return scope.origin;
  }
  return assertAppOrigin(process.env.TELEGRAM_WEBHOOK_ORIGIN || process.env.APP_ORIGIN);
}

export function managedBotConfig(purpose: ManagedBotPurpose) {
  if (!managedBotsEnabled()) throw new AppError("linking_disabled", 503);
  if (hasStageManagedPolicy()) return stagingManagerDiagnosticsConfig()[purpose];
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

/** Only the read-only operator preflight uses these identities until the
 * managed Staging ingress and storage boundaries are reviewed and released. */
export function stagingManagerDiagnosticsConfig() {
  const { env } = process;
  const actualService = env.RENDER_SERVICE_ID;
  const invalid = () => new AppError("channel_provider_config", 503);

  if (env.NODE_ENV !== "production" || !isProtectedRenderStaging() ||
      !actualService || !/^srv-[a-z0-9]+$/.test(actualService) ||
      actualService !== env.NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID) throw invalid();

  const mode = stagingTelegramIngressMode();
  if (!mode) throw invalid();
  const appOrigin = assertAppOrigin(env.APP_ORIGIN);
  const origin = assertAppOrigin(env.NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN);
  if (appOrigin !== env.APP_ORIGIN || !/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(appOrigin) ||
      origin !== env.NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN ||
      !origin.startsWith("https://") || (mode === "relay" ? origin === appOrigin : origin !== appOrigin)) throw invalid();

  const readManager = (purpose: ManagedBotPurpose) => {
    const prefix = `NOKMEL_STAGING_${purpose.toUpperCase()}_MANAGER`;
    const username = assertTelegramUsername(env[`${prefix}_USERNAME`]);
    const token = assertBotToken(env[`${prefix}_TOKEN`]);
    const secret = assertWebhookSecretHeader(env[`${prefix}_WEBHOOK_SECRET`]);
    const botId = token.split(":")[0];
    if (!username?.endsWith("bot") || (mode === "direct-test" ? !/^[A-Za-z0-9_-]{43,86}$/.test(secret) : secret.length < 32) || secret === env.NOKMEL_STAGING_TELEGRAM_EDGE_SECRET ||
        Object.values(managers).some((known) => username === known.username.toLowerCase() ||
          botId === env[`${known.env}_TOKEN`]?.trim().split(":")[0] ||
          secret === env[`${known.env}_WEBHOOK_SECRET`])) throw invalid();
    return { username, token, secret, botId, origin };
  };

  try {
    const storefront = readManager("storefront");
    const merchant = readManager("merchant");
    if (storefront.username === merchant.username || storefront.botId === merchant.botId ||
        storefront.secret === merchant.secret) throw invalid();
    return { storefront, merchant };
  } catch {
    throw invalid();
  }
}
