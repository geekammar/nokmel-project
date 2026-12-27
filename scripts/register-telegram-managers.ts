import { isDiscoveryProductionService } from "../src/shared/staging-discovery";
import { stagingManagedEnrollment } from "../src/shared/staging-managed";
import { registrationIngressProbes, stageRegistrationDecision } from "../src/shared/staging-telegram-registration";
import { randomBytes } from "node:crypto";
import { createTelegramManagerProvider, createTelegramManagerAccount } from "../src/modules/channels/telegram-api";
import { managedBotConfig, stagingManagerDiagnosticsConfig, type ManagedBotPurpose } from "../src/modules/channels/managed-bot-config";
import type { TelegramProvider } from "../src/modules/channels/telegram-provider";

export type ManagerDiagnosticLine = {
  purpose: ManagedBotPurpose;
  identity: "ok" | "mismatch";
  capability: "ok" | "missing";
  webhook: "expected" | "external" | "unset" | "unknown";
};

/** Public negative probes do not send the real webhook secret or bypass the
 * Telegram IP boundary. Positive acceptance requires an actual Telegram update. */
export function productionRegistrationProbes(purpose: ManagedBotPurpose, origin: string) {
  const e = process.env;
  const renderOrigin = e.RENDER_EXTERNAL_URL;
  if (!isDiscoveryProductionService() || e.NOKMEL_PRODUCTION_DISCOVERY_ENABLED !== "false" ||
      !e.NOKMEL_PRODUCTION_EDGE_SECRET || !/^[A-Za-z0-9_-]{43,86}$/.test(e.NOKMEL_PRODUCTION_EDGE_SECRET) ||
      !renderOrigin || !/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(renderOrigin) ||
      renderOrigin === e.APP_ORIGIN || renderOrigin === origin ||
      origin !== e.TELEGRAM_WEBHOOK_ORIGIN || origin === e.APP_ORIGIN) {
    throw new Error("manager_production_scope_invalid");
  }
  const path = "/api/channels/managed/telegram/" + purpose + "/webhook";
  const fakeSecret = randomBytes(32).toString("base64url");
  return [
    { name: "outside-telegram-rejected", origin: "public-edge" as const, path: origin + path, secret: fakeSecret, edgeProof: null, expectStatus: 403 },
    { name: "wrong-public-host-rejected", origin: "public-edge" as const, path: e.APP_ORIGIN + path, secret: fakeSecret, edgeProof: null, expectStatus: 404 },
    { name: "direct-render-rejected", origin: "public-edge" as const, path: renderOrigin + path, secret: fakeSecret, edgeProof: null, expectStatus: 403 },
  ];
}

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
  if (args.length > 1 || (args.length === 1 && !["--apply", "--diagnose", "--stage-apply", "--stage-preflight", "--production-apply", "--production-preflight"].includes(args[0]))) {
    throw new Error("invalid_arguments");
  }
  const stageApply = args[0] === "--stage-apply";
  const stagePreflight = args[0] === "--stage-preflight";
  const stageRun = stageApply || stagePreflight;
  const productionApply = args[0] === "--production-apply";
  const productionRun = productionApply || args[0] === "--production-preflight";
  const apply = args[0] === "--apply" || stageApply || productionApply;
  if (productionRun !== (process.env.NOKMEL_DEPLOYMENT_ENV === "production") && args[0] !== "--diagnose") {
    throw new Error("manager_production_scope_invalid");
  }
  if (productionRun && !isDiscoveryProductionService()) throw new Error("manager_production_scope_invalid");
  const diagnose = args[0] === "--diagnose";
  const managerProvider = createTelegramManagerProvider();
  const provider = createTelegramManagerAccount();

  if (diagnose) {
    printDiagnostic(await diagnoseManagers(provider));
    return;
  }
  const stage = targetsRenderStaging() && stageRun ? stagingManagedEnrollment() : null;
  if (targetsRenderStaging() || stageRun) {
    // Relay keeps its existing contract; direct-test applies only inside the
    // approved, unexpired window. Anything else fails closed with no fallback.
    const decision = stageRegistrationDecision(stage);
    if (!decision.allowed) throw new Error(decision.reason);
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
    if (productionRun && manager.secret === process.env.NOKMEL_PRODUCTION_EDGE_SECRET) throw new Error("manager_production_scope_invalid");
    const probes = productionRun ? productionRegistrationProbes(purpose, manager.origin) : stage
      ? registrationIngressProbes(stage, { purpose, origin: manager.origin, secret: manager.secret })
      : [
          { name: "wrong-secret-rejected", origin: "public-edge" as const, path: url, secret: randomBytes(32).toString("base64url"), edgeProof: null, expectStatus: 401 },
          { name: "valid-secret-admitted", origin: "public-edge" as const, path: url, secret: manager.secret, edgeProof: null, expectStatus: 200 },
        ];
    for (const probe of probes) {
      const probeUrl = probe.origin === "app"
        ? process.env.APP_ORIGIN + probe.path
        : probe.path.startsWith("http") ? probe.path : manager.origin + probe.path;
      const response = await fetch(probeUrl, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json",
          ...(probe.secret !== null ? { "x-telegram-bot-api-secret-token": probe.secret } : {}),
          ...(probe.edgeProof !== null ? { "x-nokmel-staging-telegram-edge": probe.edgeProof } : {}) },
        body: JSON.stringify({ update_id: 0 }),
        signal: AbortSignal.timeout(15_000),
      });
      await response.body?.cancel();
      if (response.status !== probe.expectStatus) throw new Error("manager_ingress_check_failed");
    }
    ready.push({ purpose, manager, url, previous });
  }
  for (const { purpose, manager, url, previous } of ready) {
    if (apply && (!productionRun || previous !== url)) await managerProvider.setManagerWebhook({ token: manager.token, url, secretToken: manager.secret });
    if (apply && (await provider.getWebhookUrl({ token: manager.token })) !== url) {
      throw new Error("manager_webhook_verification_failed");
    }
    process.stdout.write(`${purpose}: ${apply ? "registered and verified" : "preflight passed (dry-run)"}\n`);
  }
  if (productionRun) process.stdout.write("Production: real Telegram update acceptance still required; keep onboarding and checkout closed.\n");
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const known = error instanceof Error && /^(invalid_arguments|manager_[a-z_]+)$/.test(error.message);
    process.stderr.write(`Telegram manager setup failed: ${known ? error.message : "configuration or provider error"}\n`);
    process.exitCode = 1;
  });
}
