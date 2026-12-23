import { stagingManagedEnrollment } from "../src/shared/staging-managed";
import { randomBytes } from "node:crypto";
import { createTelegramManagerProvider, createTelegramProvider } from "../src/modules/channels/telegram-api";
import { managedBotConfig, stagingManagerDiagnosticsConfig, type ManagedBotPurpose } from "../src/modules/channels/managed-bot-config";
import type { TelegramProvider } from "../src/modules/channels/telegram-provider";

export type ManagerDiagnosticLine = {
  purpose: ManagedBotPurpose;
  identity: "ok" | "mismatch";
  capability: "ok" | "missing";
  webhook: "expected" | "external" | "unset" | "unknown";
};

function targetsRenderStaging(): boolean {
  const { env } = process;
  return !!env.NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID || (env.NOKMEL_DEPLOYMENT_ENV === "staging" &&
    (env.RENDER === "true" || !!env.RENDER_SERVICE_ID));
}

/**
 * Read-only manager preflight for the Lead.
 *
 * Verifies the configured manager identity and capability (getMe) and the
 * current webhook ownership (getWebhookInfo) without writing any setting,
 * probing ingress or printing credentials. Actual live verification remains a
 * separate Lead-owned field acceptance gate.
 */
export async function diagnoseManagers(
  provider: Pick<TelegramProvider, "getMe" | "getWebhookUrl">,
  purposes: readonly ManagedBotPurpose[] = ["storefront", "merchant"],
): Promise<ManagerDiagnosticLine[]> {
  const staging = targetsRenderStaging() ? stagingManagerDiagnosticsConfig() : null;
  const lines: ManagerDiagnosticLine[] = [];
  for (const purpose of purposes) {
    const manager = staging?.[purpose] ?? managedBotConfig(purpose);
    const expectedUrl = `${manager.origin}/api/channels/managed/telegram/${purpose}/webhook`;
    let identity: ManagerDiagnosticLine["identity"] = "mismatch";
    let capability: ManagerDiagnosticLine["capability"] = "missing";
    let webhook: ManagerDiagnosticLine["webhook"] = "unknown";
    try {
      const bot = await provider.getMe({ token: manager.token });
      if (bot.id === manager.botId && bot.username === manager.username.toLowerCase()) {
        identity = "ok";
      }
      capability = bot.canManageBots ? "ok" : "missing";
    } catch {
      identity = "mismatch";
      capability = "missing";
    }
    try {
      const previous = await provider.getWebhookUrl({ token: manager.token });
      webhook = previous === "" ? "unset" : previous === expectedUrl ? "expected" : "external";
    } catch {
      webhook = "unknown";
    }
    lines.push({ purpose, identity, capability, webhook });
  }
  return lines;
}

function printDiagnostic(lines: ManagerDiagnosticLine[]): void {
  // No credentials, tokens, secrets or URLs are printed.
  for (const line of lines) {
    process.stdout.write(
      `${line.purpose}: identity=${line.identity} capability=${line.capability} webhook=${line.webhook}\n`,
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && !["--apply", "--diagnose", "--stage-apply"].includes(args[0]))) {
    throw new Error("invalid_arguments");
  }
  const stageApply = args[0] === "--stage-apply";
  const apply = args[0] === "--apply" || stageApply;
  const diagnose = args[0] === "--diagnose";
  const managerProvider = createTelegramManagerProvider();
  const provider = createTelegramProvider();

  if (diagnose) {
    printDiagnostic(await diagnoseManagers(provider));
    return;
  }
  const stage = targetsRenderStaging() && stageApply ? stagingManagedEnrollment() : null;
  if ((targetsRenderStaging() || stageApply) && (!stage || stage.mode !== "relay" || !stage.edgeSecret)) {
    throw new Error("manager_staging_registration_disabled");
  }

  const ready = [];
  for (const purpose of ["storefront", "merchant"] as const) {
    const manager = managedBotConfig(purpose);
    const bot = await provider.getMe({ token: manager.token });
    if (!bot.canManageBots || bot.id !== manager.botId || bot.username !== manager.username.toLowerCase()) {
      throw new Error("manager_identity_or_capability_mismatch");
    }
    const url = `${manager.origin}/api/channels/managed/telegram/${purpose}/webhook`;
    const previous = await provider.getWebhookUrl({ token: manager.token });
    if (previous && previous !== url) throw new Error("manager_webhook_already_owned");
    for (const [secret, expected] of [[randomBytes(32).toString("base64url"), 401], [manager.secret, 200]] as const) {
      const response = await fetch(stage ? process.env.APP_ORIGIN + "/api/channels/managed/telegram/" + purpose + "/webhook" : url, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret,
          ...(stage ? { "x-nokmel-staging-telegram-edge": stage.edgeSecret! } : {}) },
        body: JSON.stringify({ update_id: 0 }),
        signal: AbortSignal.timeout(15_000),
      });
      await response.body?.cancel();
      if (response.status !== expected) throw new Error("manager_ingress_check_failed");
    }
    if (stage) {
      // The public edge must reject non-Telegram operator traffic; direct app access without edge proof must fail closed.
      for (const [probe, expected] of [[url, 403], [process.env.APP_ORIGIN + "/api/channels/managed/telegram/" + purpose + "/webhook", 404]] as const) {
        const response = await fetch(probe, { method: "POST", redirect: "error", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": manager.secret }, body: JSON.stringify({ update_id: 0 }), signal: AbortSignal.timeout(15_000) });
        await response.body?.cancel();
        if (response.status !== expected) throw new Error("manager_ingress_check_failed");
      }
    }
    ready.push({ purpose, manager, url });
  }
  for (const { purpose, manager, url } of ready) {
    if (apply) await managerProvider.setManagerWebhook({ token: manager.token, url, secretToken: manager.secret });
    if (apply && (await provider.getWebhookUrl({ token: manager.token })) !== url) {
      throw new Error("manager_webhook_verification_failed");
    }
    process.stdout.write(`${purpose}: ${apply ? "registered and verified" : "preflight passed"}\n`);
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const known = error instanceof Error && /^(invalid_arguments|manager_[a-z_]+)$/.test(error.message);
    process.stderr.write(`Telegram manager setup failed: ${known ? error.message : "configuration or provider error"}\n`);
    process.exitCode = 1;
  });
}
