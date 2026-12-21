import { timingSafeEqual } from "node:crypto";
import { blocksTelegramDuringStagingSimulation, isProtectedRenderStaging } from "./staging-conversations";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const uuid = new RegExp(`^${UUID}$`);
const webhook = new RegExp(`^/api/channels/(notification/)?telegram/${UUID}/webhook$`);
const managedApi = /^\/api\/stores\/[^/]+\/managed-bots(?:\/|$)/;
const manualApi = /^\/api\/stores\/([^/]+)\/(?:channel\/telegram\/(?:link|confirm|disconnect)|notifications\/bot\/(?:setup|confirm|disconnect|test))$/;
const telegramId = /^[1-9][0-9]{0,19}$/;

export type PilotBotRole = "storefront" | "merchant";
export const STAGING_TELEGRAM_EDGE_HEADER = "x-nokmel-staging-telegram-edge";

/** Runtime boundary; an in-memory unit/DB harness may use the Staging label
 * for feature behavior without becoming a hosted deployment. Real Render with
 * an unexpected NODE_ENV still fails closed. */
export function usesHostedStagingTelegramBoundary() {
  return process.env.NOKMEL_DEPLOYMENT_ENV === "staging" && (
    process.env.NODE_ENV === "production" || !!process.env.RENDER_SERVICE_ID || process.env.RENDER === "true"
  );
}

export function stagingTelegramPilot() {
  const { env } = process;
  if (env.NODE_ENV !== "production" || !isProtectedRenderStaging() ||
      env.NOKMEL_STAGING_TELEGRAM_PILOT !== "true" || !env.RENDER_SERVICE_ID ||
      env.RENDER_SERVICE_ID !== env.NOKMEL_STAGING_TELEGRAM_PILOT_SERVICE_ID ||
      blocksTelegramDuringStagingSimulation() ||
      env.TELEGRAM_LINKING_APPROVED !== "true" || env.TELEGRAM_NOTIFICATION_BOT_APPROVED !== "true" ||
      env.TELEGRAM_MANAGED_BOTS_ENABLED !== "false" || env.TELEGRAM_DIRECT_CREATION_ENABLED !== "false" ||
      env.TELEGRAM_RICH_STOREFRONT_ENABLED !== "false" || env.TELEGRAM_QUANTITY_WIDGET_ENABLED !== "false" ||
      env.NOTIFICATION_SCHEDULER_APPROVED !== "false") return null;
  const storeId = env.NOKMEL_STAGING_TELEGRAM_PILOT_STORE_ID;
  const storefrontBotId = env.NOKMEL_STAGING_TELEGRAM_PILOT_STOREFRONT_BOT_ID;
  const merchantBotId = env.NOKMEL_STAGING_TELEGRAM_PILOT_MERCHANT_BOT_ID;
  const buyerId = env.NOKMEL_STAGING_TELEGRAM_PILOT_BUYER_ID;
  const merchantId = env.NOKMEL_STAGING_TELEGRAM_PILOT_MERCHANT_ID;
  const edgeKey = env.NOKMEL_STAGING_TELEGRAM_PILOT_EDGE_KEY;
  const channelKey = env.CHANNEL_SECRET_KEY?.trim();
  const origins = [env.APP_ORIGIN, env.TELEGRAM_WEBHOOK_ORIGIN];
  if (!storeId || !uuid.test(storeId) ||
      !storefrontBotId || !telegramId.test(storefrontBotId) ||
      !merchantBotId || !telegramId.test(merchantBotId) || storefrontBotId === merchantBotId ||
      !buyerId || !telegramId.test(buyerId) || !merchantId || !telegramId.test(merchantId) ||
      new Set([storefrontBotId, merchantBotId, buyerId, merchantId]).size !== 4 ||
      !edgeKey || !/^[A-Za-z0-9_-]{43,86}$/.test(edgeKey) ||
      !channelKey || !/^(?:[A-Za-z0-9_-]{43}|[A-Za-z0-9+/]{43}=)$/.test(channelKey) ||
      Buffer.from(channelKey, "base64url").length !== 32 ||
      Buffer.from(channelKey, "base64url").toString("base64url") === edgeKey ||
      env.CONVERSATIONS_PILOT_STORE_IDS !== storeId ||
      env.CONVERSATIONS_ENABLED !== "true" ||
      env.TELEGRAM_STOREFRONT_MANAGER_TOKEN || env.TELEGRAM_MERCHANT_MANAGER_TOKEN ||
      env.NOKMEL_STAGING_ACCESS_PASSWORD === edgeKey || env.CRON_SECRET === edgeKey) return null;

  const isCanonicalHttps = (value: string | undefined) => {
    try { return !!value && value.startsWith("https://") && new URL(value).origin === value; }
    catch { return false; }
  };
  if (!origins.every(isCanonicalHttps) || origins[0] === origins[1]) return null;

  return {
    storeId, edgeKey, buyerId, merchantId,
    botIds: { storefront: storefrontBotId, merchant: merchantBotId },
  };
}

/** Only the trusted ingress can vouch for an external request. The Telegram
 * route still needs to verify its own per-bot callback proof and tenant scope. */
export function isStagingTelegramEdgePost(pathname: string, method?: string, edgeProof?: string | null, query?: string) {
  if (method !== "POST" || query || !webhook.test(pathname) || !edgeProof ||
      !/^[A-Za-z0-9_-]{43,86}$/.test(edgeProof)) return false;
  const pilot = stagingTelegramPilot();
  if (!pilot || pilot.edgeKey.length !== edgeProof.length) return false;
  return timingSafeEqual(Buffer.from(pilot.edgeKey), Buffer.from(edgeProof));
}

export function isDeniedStagingTelegramDashboardRoute(pathname: string) {
  if (managedApi.test(pathname)) return true;
  const matched = manualApi.exec(pathname);
  // Post-effect unlink uses a separately reviewed operator recovery, never a
  // normal app-role identity rewrite in the isolated pilot.
  if (matched && pathname.endsWith("/disconnect")) return true;
  if (!matched) return false;
  return stagingTelegramPilot()?.storeId !== matched[1];
}

export function isStagingTelegramWebhookBot(role: PilotBotRole, storeId: string, botId: string | null) {
  const pilot = stagingTelegramPilot();
  return !!pilot && pilot.storeId === storeId && pilot.botIds[role] === botId;
}

export function isStagingTelegramPrivateUser(role: PilotBotRole, linking: boolean, actorId: string) {
  const pilot = stagingTelegramPilot();
  return !!pilot && (
    actorId === pilot.merchantId
    || (role === "storefront" && !linking && actorId === pilot.buyerId)
  );
}

export function stagingTelegramStoreEnabled(storeId: string) {
  return stagingTelegramPilot()?.storeId === storeId;
}

/** Egress backstop: no stale or unrelated database token/chat travels to
 * Telegram from protected Staging, including through a future call site. */
export function isStagingTelegramProviderCall(token: string, method: string, payload: Record<string, unknown>) {
  const pilot = stagingTelegramPilot();
  if (!pilot) return false;
  const id = token.split(":")[0];
  const role = id === pilot.botIds.storefront ? "storefront" : id === pilot.botIds.merchant ? "merchant" : null;
  if (!role) return false;
  if (method === "getMe" || method === "getWebhookInfo" || method === "answerCallbackQuery") return true;
  if (method === "setMyCommands") return role === "storefront";
  if (method === "setWebhook") {
    if (typeof payload.url !== "string") return false;
    try {
      const url = new URL(payload.url);
      const match = webhook.exec(url.pathname);
      return url.origin === process.env.TELEGRAM_WEBHOOK_ORIGIN && url.href === payload.url &&
        !url.username && !url.password && !url.search && !url.hash &&
        !!match && Boolean(match[1]) === (role === "merchant") &&
        Array.isArray(payload.allowed_updates) && payload.allowed_updates.length === 2 &&
        payload.allowed_updates[0] === "message" && payload.allowed_updates[1] === "callback_query" &&
        payload.drop_pending_updates === false;
    } catch {
      return false;
    }
  }
  if (!["sendMessage", "sendPhoto", "editMessageText", "editMessageMedia", "deleteMessage"].includes(method)) return false;
  const chatId = payload.chat_id;
  return typeof chatId === "string" && (
    chatId === pilot.merchantId || (role === "storefront" && chatId === pilot.buyerId)
  );
}
