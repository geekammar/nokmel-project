import { allowChildCleanupCall,type ChildTarget } from "./stage-child-cleanup";
import { isManagerIdentity, isStageManager } from "./manager-identities";
import { eq } from "drizzle-orm";
import { channelConnections, notificationBots } from "@/db/schema";
import { hasStageManagedPolicy, stagingManagedEnrollment } from "@/shared/staging-managed";
import { founderStageManagerPair, managedBotsEnabled, stagingManagerDiagnosticsConfig, type ManagedBotPurpose } from "./managed-bot-config";
import { TelegramProviderError } from "./telegram-provider";
import { stagingChildProof } from "./staging-managed-proof";

const childChatMethods = new Set(["sendMessage", "editMessageText", "sendRichMessage", "sendPhoto", "editMessageMedia", "deleteMessage"]);
const readMethods = new Set(["getMe", "getWebhookInfo"]);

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
    if (method === "sendMessage" && String(payload.chat_id) === scope.ownerTelegramId) return;
  }
  // A valid DB-bound challenge is required even for child getMe.
  const { database } = await import("@/db/client");
  const db = database();
  if (managerPurpose) {
    if (!["getManagedBotToken", "setManagedBotAccessSettings", "getManagedBotAccessSettings"].includes(method) ||
        !(await stagingChildProof(db, managerPurpose, String(payload.user_id)))) return deny();
    if (method === "setManagedBotAccessSettings" && (managerPurpose !== "merchant" ||
        payload.is_access_restricted !== true || !Array.isArray(payload.added_user_ids) || payload.added_user_ids.length)) return deny();
    return;
  }
  let purpose: ManagedBotPurpose | undefined;
  for (const candidate of ["storefront", "merchant"] as const) {
    if (await stagingChildProof(db, candidate, botId)) {
      if (purpose) return deny();
      purpose = candidate;
    }
  }
  if (!purpose) return deny();
  if (readMethods.has(method) || method === "setMyCommands" || method === "answerCallbackQuery") return;
  if (method === "setWebhook") {
    const table = purpose === "merchant" ? notificationBots : channelConnections;
    const [row] = await db.select({ webhookUrl: table.webhookUrl, id: table.id }).from(table).where(eq(table.providerBotId, botId)).limit(1);
    const prefix = purpose === "merchant" ? "/api/channels/notification/telegram/" : "/api/channels/telegram/";
    if (row && row.webhookUrl === scope.origin + prefix + row.id + "/webhook" &&
        payload.url === row.webhookUrl && payload.drop_pending_updates === false) return;
  }
  if (childChatMethods.has(method) && (String(payload.chat_id) === scope.ownerTelegramId ||
      (purpose === "storefront" && String(payload.chat_id) === scope.buyerTelegramId))) return;
  // No scheduler bypass, widget calls or arbitrary file download in this pilot.
  return deny();
}
