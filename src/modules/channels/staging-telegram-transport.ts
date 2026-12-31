import { allowChildCleanupCall,type ChildTarget } from "./stage-child-cleanup";
import { isManagerIdentity, isStageManager } from "./manager-identities";
import { and, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { channelBuyers, channelConnections, channelUpdates, managedBotAttempts, notificationBots, orders } from "@/db/schema";
import type { Executor } from "@/db/types";
import { hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { founderStageManagerPair, managedBotsEnabled, stagingManagerDiagnosticsConfig, type ManagedBotPurpose } from "./managed-bot-config";
import { activeEnrolledManagedOwner, managedTelegramIdentityMatches } from "./managed-bot-binding";
import { TelegramProviderError } from "./telegram-provider";
import { stagingChildBinding, stagingChildProof } from "./staging-managed-proof";
import { historicalRecoveryTransportProof } from "./historical-managed-recovery";

const childChatMethods = new Set(["sendMessage", "editMessageText", "sendRichMessage", "sendPhoto", "sendDocument", "editMessageMedia", "deleteMessage"]);
const readMethods = new Set(["getMe", "getWebhookInfo"]);

/** Only an authenticated, currently leased wallet-proof update may authorize
 * downloading its exact Telegram file from its active storefront bot. The
 * normal payment service still validates and deduplicates the evidence. */
export async function canDownloadDiscoveryPaymentProof(
  db: Executor, storeId: string, botId: string, fileId: unknown,
): Promise<boolean> {
  if (typeof fileId !== "string" || !fileId || fileId.length > 512) return false;
  const [proof] = await db.select({ updateId: channelUpdates.updateId }).from(channelUpdates)
    .innerJoin(channelConnections, and(
      eq(channelConnections.id, channelUpdates.connectionId),
      eq(channelConnections.storeId, channelUpdates.storeId),
      eq(channelConnections.providerBotId, channelUpdates.providerBotId),
      eq(channelConnections.status, "active"),
    ))
    .innerJoin(channelBuyers, and(
      eq(channelBuyers.id, channelUpdates.buyerId),
      eq(channelBuyers.storeId, channelUpdates.storeId),
      eq(channelBuyers.connectionId, channelUpdates.connectionId),
      eq(channelBuyers.providerBotId, channelUpdates.providerBotId),
      eq(channelBuyers.providerUserId, channelUpdates.telegramChatId),
    ))
    .innerJoin(orders, and(
      eq(orders.id, channelUpdates.paymentOrderId),
      eq(orders.storeId, channelUpdates.storeId),
      eq(orders.buyerId, channelBuyers.id),
      eq(orders.paymentMethod, "manual_wallet"),
    ))
    .where(and(
      eq(channelUpdates.storeId, storeId),
      eq(channelUpdates.providerBotId, botId),
      eq(channelUpdates.kind, "browse"),
      eq(channelUpdates.status, "delivering"),
      eq(channelUpdates.notice, "payment_proof_media"),
      eq(channelUpdates.paymentProofFileId, fileId),
      gt(channelUpdates.leaseUntil, new Date()),
    )).limit(1);
  return Boolean(proof);
}

/** Last-mile enforcement: even mistaken callers cannot send old or out-of-scope
 * Stage credentials to Telegram, including through a background job. */
export async function assertStagingTelegramTransport(
  token: string, method: string, payload: Record<string, unknown>, lane: "child" | "manager" | "operator-cleanup" | ChildTarget = "child",
) {
  const deny = () => { throw new TelegramProviderError("provider_unavailable"); };
  if(typeof lane==="object") {
    try { if(allowChildCleanupCall(lane,token,method,payload)) return; } catch { /* denied below */ }
    return deny();
  }
  // Cleanup is not an authorization for ordinary transport, child credentials,
  // alternate targets, or provider-supplied commands. Its mode is mutually
  // exclusive with the registrar and both live ingress flags.
  if (lane === "operator-cleanup") {
    let pair;
    try { pair = founderStageManagerPair("cleanup"); } catch { return deny(); }
    if (!Object.values(pair).some(manager => manager.token === token)) return deny();
    if (readMethods.has(method) && !Object.keys(payload).length) return;
    if (method === "deleteWebhook" && Object.keys(payload).length === 1 && payload.drop_pending_updates === false) return;
    return deny();
  }
  const botId = token.split(":")[0]?.trim();
  // Credentials loaded from a historical child row are never manager authority.
  // A manager's numeric provider ID survives token rotation and absent flags.
  if (lane === "child" && isManagerIdentity(botId)) return deny();
  if (!hasStageManagedPolicy() && process.env.NOKMEL_DEPLOYMENT_ENV !== "staging") {
    if (isStageManager(botId)) return deny();
    return;
  }
  let managers;
  try { managers = stagingManagerDiagnosticsConfig(); } catch { return deny(); }
  const managerPurpose = (["storefront", "merchant"] as const).find(purpose => managers[purpose].token === token);
  if (lane === "manager" && !managerPurpose) return deny();
  if (lane === "child" && managerPurpose) return deny();
  if (managerPurpose && readMethods.has(method)) return;
  const scope = stagingManagedEnrollment();
  if (!scope || !managedBotsEnabled()) return deny();
  if (managerPurpose) {
    const manager = managers[managerPurpose];
    if (method === "setWebhook" && payload.url === scope.origin + "/api/channels/managed/telegram/" + managerPurpose + "/webhook" &&
        payload.secret_token === manager.secret && payload.drop_pending_updates === false) return;
    if (scope.mode !== "discovery" && method === "sendMessage" && String(payload.chat_id) === scope.ownerTelegramId) return;
  }
  // A valid DB-bound challenge is required even for child getMe.
  const { database } = await import("@/db/client");
  const db = database();
  if (managerPurpose) {
    if (scope.mode === "discovery" && method === "sendMessage") {
      const actor = String(payload.chat_id);
      if (!/^[1-9]\d{0,19}$/.test(actor)) return deny();
      const attempts = await db.select({ storeId: managedBotAttempts.storeId, ownerId: managedBotAttempts.ownerId })
        .from(managedBotAttempts).where(and(
          eq(managedBotAttempts.managerBotId, managers[managerPurpose].botId),
          eq(managedBotAttempts.purpose, managerPurpose), eq(managedBotAttempts.telegramUserId, actor),
          isNotNull(managedBotAttempts.managerStartUpdateId), isNull(managedBotAttempts.revokedAt),
          gt(managedBotAttempts.expiresAt, new Date()),
        ));
      for (const attempt of attempts) {
        if (await activeEnrolledManagedOwner(db, attempt.storeId, attempt.ownerId) &&
            await managedTelegramIdentityMatches(db, attempt.storeId, attempt.ownerId, actor)) return;
      }
      return deny();
    }
    // The revoked historical child is not admitted to ordinary transport.
    // Only this exact manager proof permits the one recovery refresh or preflight read.
    if (scope.mode === "discovery" && (method === "getManagedBotToken" || method === "replaceManagedBotToken") &&
        Object.keys(payload).length === 1 &&
        await historicalRecoveryTransportProof(db, managerPurpose, managers[managerPurpose].botId,
          String(payload.user_id), method === "replaceManagedBotToken")) return;
    if (!["getManagedBotToken", "setManagedBotAccessSettings", "getManagedBotAccessSettings"].includes(method) ||
        !(await stagingChildProof(db, managerPurpose, String(payload.user_id)))) return deny();
    if (method === "setManagedBotAccessSettings" && (managerPurpose !== "merchant" ||
        payload.is_access_restricted !== true || !Array.isArray(payload.added_user_ids) || payload.added_user_ids.length)) return deny();
    return;
  }
  let purpose: ManagedBotPurpose | undefined;
  let binding: Awaited<ReturnType<typeof stagingChildBinding>> = null;
  for (const candidate of ["storefront", "merchant"] as const) {
    const proof = await stagingChildBinding(db, candidate, botId);
    if (proof) {
      if (purpose) return deny();
      purpose = candidate;
      binding = proof;
    }
  }
  if (!purpose || !binding) {
    // Exact historical preflight reads only; never enable its ingress or delivery.
    if (scope.mode === "discovery" && readMethods.has(method) && !Object.keys(payload).length) {
      for (const candidate of ["storefront", "merchant"] as const) {
        if (await historicalRecoveryTransportProof(db, candidate, managers[candidate].botId, botId, false)) return;
      }
    }
    return deny();
  }
  if (readMethods.has(method) || method === "setMyCommands" || method === "answerCallbackQuery") return;
  if (method === "setWebhook") {
    const table = purpose === "merchant" ? notificationBots : channelConnections;
    const [row] = await db.select({ webhookUrl: table.webhookUrl, id: table.id }).from(table).where(and(eq(table.providerBotId, botId), eq(table.storeId, binding.storeId))).limit(1);
    const prefix = purpose === "merchant" ? "/api/channels/notification/telegram/" : "/api/channels/telegram/";
    if (row && row.webhookUrl === scope.origin + prefix + row.id + "/webhook" &&
        payload.url === row.webhookUrl && payload.drop_pending_updates === false) return;
  }
  if (method === "getFile" && scope.mode === "discovery" && purpose === "storefront" &&
      Object.keys(payload).length === 1 &&
      await canDownloadDiscoveryPaymentProof(db, binding.storeId, botId, payload.file_id)) return;
  if (method === "sendDocument" && purpose !== "storefront") return deny();
  if (childChatMethods.has(method)) {
    const actor = String(payload.chat_id);
    if (scope.mode !== "discovery") {
      if (actor === scope.ownerTelegramId || (purpose === "storefront" && actor === scope.buyerTelegramId)) return;
    } else if (/^[1-9]\d{0,19}$/.test(actor)) {
      if (actor === binding.telegramUserId) return;
      if (purpose === "storefront") {
        const [recipient] = await db.select({id: channelBuyers.id}).from(channelBuyers)
          .innerJoin(channelConnections, and(
            eq(channelConnections.id, channelBuyers.connectionId), eq(channelConnections.storeId, channelBuyers.storeId),
            eq(channelConnections.providerBotId, channelBuyers.providerBotId), eq(channelConnections.status, "active"),
          )).where(and(
            eq(channelBuyers.storeId, binding.storeId), eq(channelBuyers.providerBotId, botId),
            eq(channelBuyers.providerUserId, actor),
          )).limit(1);
        if (recipient) return;
      }
    }
  }
  // No scheduler bypass, widget calls or arbitrary file download in this pilot.
  return deny();
}
