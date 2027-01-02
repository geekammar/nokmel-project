import { hasStageManagedPolicy, stagingManagedEnrollment, stagingTelegramIngressMode, requestsDirectStagingTelegram } from "@/shared/staging-managed";
import { AppError } from "../identity";
import { managerStage, operatorWindow } from "./stage-manager-policy";
import { isProtectedRenderStaging } from "@/shared/staging-conversations";
import { assertAppOrigin, assertBotToken, assertTelegramUsername, assertWebhookSecretHeader } from "./validation";

import { isStageManager, managerFamilies, managerPrefix, managerPurposes, stageManagers, type ManagedBotPurpose, type ManagerFamily } from "./manager-identities";

export type { ManagedBotPurpose } from "./manager-identities";

const stageService = "srv-dcj6akuc6qcc73af6skg";
const stageOrigin = "https://nokmel-rnd02c-staging.onrender.com";

function invalid(): never { throw new AppError("channel_provider_config", 503); }

// Never source a credential from another environment, including the retired
// TELEGRAM_* family. Presence, not the value of a foreign secret, is enough.
function assertOnlyFamily(selected: ManagerFamily) {
  for (const family of managerFamilies) {
    if (family === selected) continue;
    for (const purpose of managerPurposes) {
      const prefix = managerPrefix(family, purpose);
      for (const field of ["USERNAME", "ID", "TOKEN", "WEBHOOK_SECRET"]) {
        if (process.env[`${prefix}_${field}`] !== undefined) invalid();
      }
    }
  }
}

function readManager(family: ManagerFamily, purpose: ManagedBotPurpose, origin: string, direct: boolean) {
  const env = process.env;
  const prefix = managerPrefix(family, purpose);
  const username = assertTelegramUsername(env[`${prefix}_USERNAME`]);
  const token = assertBotToken(env[`${prefix}_TOKEN`]);
  const secret = assertWebhookSecretHeader(env[`${prefix}_WEBHOOK_SECRET`]);
  const botId = token.split(":")[0];
  const stage = family === "NOKMEL_STAGING";
  const expectedId = stage ? stageManagers[purpose].id : env[`${prefix}_ID`];
  if (!username?.endsWith("bot") || !expectedId || !/^[1-9]\d{4,19}$/.test(expectedId) || botId !== expectedId ||
      (stage ? username !== stageManagers[purpose].username : isStageManager(botId, username)) ||
      (direct ? !/^[A-Za-z0-9_-]{43,86}$/.test(secret) : secret.length < 32) ||
      secret === env.NOKMEL_STAGING_TELEGRAM_EDGE_SECRET) invalid();
  return { username, token, botId, secret, origin };
}

function pair(family: ManagerFamily, origin: string, direct: boolean) {
  try {
    assertOnlyFamily(family);
    const storefront = readManager(family, "storefront", origin, direct);
    const merchant = readManager(family, "merchant", origin, direct);
    if (storefront.botId === merchant.botId || storefront.username === merchant.username || storefront.secret === merchant.secret) invalid();
    return { storefront, merchant };
  } catch { return invalid(); }
}

function independentManagerConfig() {
  const env = process.env;
  // The Stage service may never use a non-Stage namespace, even if a marker
  // was lost. Unknown deployments and old/partial configurations stay closed.
  if (env.RENDER_SERVICE_ID === stageService || env.APP_ORIGIN === stageOrigin || env.APP_ORIGIN === "https://staging.nokmel.tech" || env.NOKMEL_STAGING_ACCESS_ENABLED === "true" ||
      env.NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID || requestsDirectStagingTelegram()) return invalid();
  const family = env.NOKMEL_DEPLOYMENT_ENV === "production" && env.NODE_ENV === "production" ? "NOKMEL_PRODUCTION" :
    env.NOKMEL_DEPLOYMENT_ENV === "test" && env.NODE_ENV !== "production" && !env.RENDER_SERVICE_ID && env.RENDER !== "true" && !env.VERCEL ? "NOKMEL_TEST" : null;
  if (!family) return invalid();
  try {
    const origin = assertAppOrigin(env.TELEGRAM_WEBHOOK_ORIGIN);
    if (!origin.startsWith("https://") || origin === assertAppOrigin(env.APP_ORIGIN)) return invalid();
    return pair(family, origin, false);
  } catch { return invalid(); }
}

export function managedBotPurpose(value: unknown): ManagedBotPurpose {
  if (value === "storefront" || value === "merchant") return value;
  throw new AppError("not_found", 404);
}

export function managedBotsEnabled(): boolean {
  if (process.env.TELEGRAM_MANAGED_BOTS_ENABLED !== "true") return false;
  if (requestsDirectStagingTelegram() && !["direct-test", "discovery"].includes(stagingTelegramIngressMode() ?? "")) return false;
  try {
    if (hasStageManagedPolicy()) {
      if (!stagingManagedEnrollment()) return false;
      stagingManagerDiagnosticsConfig();
    } else independentManagerConfig();
    return true;
  } catch { return false; }
}

/** No branded fallback, even for a display-only link. */
export function managedBotUsername(purpose: ManagedBotPurpose): string {
  try { return managedBotConfig(purpose).username; } catch { return ""; }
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
  return (hasStageManagedPolicy() ? stagingManagerDiagnosticsConfig() : independentManagerConfig())[purpose];
}

/** Shared identity validation for protected Stage diagnostics and runtime. */
export function stagingManagerDiagnosticsConfig() {
  const { env } = process;
  const actualService = env.RENDER_SERVICE_ID;

  if (env.NODE_ENV !== "production" || !isProtectedRenderStaging() ||
      actualService !== stageService ||
      actualService !== env.NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID) return invalid();

  const mode = stagingTelegramIngressMode();
  if (!mode) return invalid();
  const appOrigin = assertAppOrigin(env.APP_ORIGIN);
  const origin = assertAppOrigin(env.NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN);
  if (appOrigin !== env.APP_ORIGIN ||
      (appOrigin !== stageOrigin && (mode !== "discovery" || !stagingManagedEnrollment())) ||
      origin !== env.NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN ||
      !origin.startsWith("https://") || (mode === "relay" ? origin === appOrigin : origin !== appOrigin)) return invalid();

  return pair("NOKMEL_STAGING", origin, mode !== "relay");
}

/** A separate, explicitly approved cleanup window may only read the fixed pair
 * for getMe/getWebhookInfo/deleteWebhook after direct ingress is fully disabled. */
export function founderStageManagerPair(mode:"register"|"cleanup") {
  if (operatorWindow().mode !== mode) return invalid();
  if (mode === "register") return stagingManagerDiagnosticsConfig();
  return pair("NOKMEL_STAGING", managerStage.origin, true);
}
