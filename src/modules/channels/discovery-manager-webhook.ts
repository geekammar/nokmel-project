import { stagingManagedEnrollment } from "@/shared/staging-managed";
import { registrationIngressProbes } from "@/shared/staging-telegram-registration";
import { AppError } from "../identity";
import { managedBotConfig, type ManagedBotPurpose } from "./managed-bot-config";
import { createTelegramManagerAccount, createTelegramManagerProvider } from "./telegram-api";
import type { TelegramManagerProvider, TelegramProvider } from "./telegram-provider";

type Manager = ReturnType<typeof managedBotConfig>;
type Scope = NonNullable<ReturnType<typeof stagingManagedEnrollment>>;
type Port = Pick<TelegramProvider, "getMe" | "getWebhookUrl"> &
  Pick<TelegramManagerProvider, "setManagerWebhook">;
const unavailable = () => new AppError("channel_provider_config", 503);

/** Only restore an absent callback; never take over an existing foreign URL.
 * The caller uses the fixed, validated Stage manager, never request credentials. */
export async function restoreMissingDiscoveryManagerWebhook(
  scope: Scope, purpose: ManagedBotPurpose, manager: Manager, port: Port,
  probe: (url: string, secret: string | null) => Promise<number>,
) {
  if (scope.mode !== "discovery" || scope.origin !== manager.origin) throw unavailable();
  const url = manager.origin + "/api/channels/managed/telegram/" + purpose + "/webhook";
  const identity = await port.getMe({ token: manager.token });
  if (identity.id !== manager.botId || identity.username !== manager.username || !identity.canManageBots) throw unavailable();
  const previous = await port.getWebhookUrl({ token: manager.token });
  if (previous === url) return;
  if (previous !== "") throw unavailable();
  for (const check of registrationIngressProbes(scope, { ...manager, purpose })) {
    if (await probe(manager.origin + check.path, check.secret) !== check.expectStatus) throw unavailable();
  }
  const latest = await port.getWebhookUrl({ token: manager.token });
  if (latest === url) return;
  if (latest !== "") throw unavailable();
  await port.setManagerWebhook({ token: manager.token, url, secretToken: manager.secret });
  if (await port.getWebhookUrl({ token: manager.token }) !== url) throw unavailable();
}

// One in-flight check per purpose per process; no background task, cache, database
// mutation, or provider work on ordinary status reads / deployment startup.
const pending = new Map<ManagedBotPurpose, Promise<void>>();
export async function ensureDiscoveryManagerWebhook(purpose: ManagedBotPurpose): Promise<void> {
  const scope = stagingManagedEnrollment();
  if (scope?.mode !== "discovery") throw unavailable();
  const existing = pending.get(purpose);
  if (existing) return existing;
  const manager = managedBotConfig(purpose);
  const read = createTelegramManagerAccount();
  const write = createTelegramManagerProvider();
  const operation = restoreMissingDiscoveryManagerWebhook(scope, purpose, manager,
    { getMe: read.getMe, getWebhookUrl: read.getWebhookUrl, setManagerWebhook: write.setManagerWebhook },
    async (url, secret) => {
      const response = await fetch(url, {
        method: "POST", cache: "no-store", redirect: "error",
        headers: { "content-type": "application/json", ...(secret ? { "x-telegram-bot-api-secret-token": secret } : {}) },
        body: '{"update_id":0}', signal: AbortSignal.timeout(8000),
      });
      await response.body?.cancel();
      return response.status;
    },
  ).catch(() => { throw unavailable(); }).finally(() => { pending.delete(purpose); });
  pending.set(purpose, operation);
  return operation;
}
