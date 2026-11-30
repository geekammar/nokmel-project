import { randomBytes } from "node:crypto";
import { createTelegramManagerProvider, createTelegramProvider } from "../src/modules/channels/telegram-api";
import { managedBotConfig } from "../src/modules/channels/managed-bot-config";

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== "--apply")) {
    throw new Error("invalid_arguments");
  }
  const apply = args[0] === "--apply";
  const managerProvider = createTelegramManagerProvider();
  const provider = createTelegramProvider();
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
      const response = await fetch(url, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret },
        body: JSON.stringify({ update_id: 0 }),
        signal: AbortSignal.timeout(15_000),
      });
      await response.body?.cancel();
      if (response.status !== expected) throw new Error("manager_ingress_check_failed");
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

main().catch((error: unknown) => {
  const known = error instanceof Error && /^(invalid_arguments|manager_[a-z_]+)$/.test(error.message);
  process.stderr.write(`Telegram manager setup failed: ${known ? error.message : "configuration or provider error"}\n`);
  process.exitCode = 1;
});
