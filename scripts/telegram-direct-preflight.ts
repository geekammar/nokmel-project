import { evaluateTelegramDirectPreflight } from "../src/shared/telegram-direct-preflight";
import { diagnoseManagers } from "./register-telegram-managers";
import { createTelegramProvider } from "../src/modules/channels/telegram-api";

/**
 * Read-only preflight for the temporary direct-test Telegram ingress.
 *
 * Usage:
 *   pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts
 *   pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts --provider
 *   pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts --json
 *
 * --provider additionally verifies manager identity/capability and webhook
 * ownership against the Telegram API (read-only getMe/getWebhookInfo; no
 * registration, no writes). Never prints tokens, secrets or webhook URLs.
 */
async function main() {
  const args = process.argv.slice(2);
  const allowed = new Set(["--provider", "--json"]);
  if (args.some((arg) => !allowed.has(arg))) throw new Error("invalid_arguments");
  const providerCheck = args.includes("--provider");
  const json = args.includes("--json");

  const result = evaluateTelegramDirectPreflight();
  const provider = providerCheck ? await diagnoseManagers(createTelegramProvider()) : null;

  if (json) {
    process.stdout.write(JSON.stringify({
      mode: result.mode,
      directActive: result.directActive,
      ok: result.ok,
      findings: result.findings,
      providers: provider,
    }) + "\n");
  } else {
    process.stdout.write(`mode=${result.mode} directActive=${result.directActive} ok=${result.ok}\n`);
    for (const finding of result.findings) {
      process.stdout.write(`[${finding.level.toUpperCase()}] ${finding.code}: ${finding.detail}\n`);
    }
    if (provider) {
      for (const line of provider) {
        process.stdout.write(
          `manager.${line.purpose}: identity=${line.identity} capability=${line.capability} webhook=${line.webhook}\n`,
        );
      }
    }
    process.stdout.write(`result=${result.ok ? "PASS" : "FAIL"}\n`);
  }
  if (!result.ok) process.exitCode = 1;
}

main().catch((error: unknown) => {
  const known = error instanceof Error && /^(invalid_arguments|configuration or provider error)$/.test(error.message);
  process.stderr.write(`Telegram direct preflight failed: ${known ? error.message : "configuration or provider error"}\n`);
  process.exitCode = 1;
});
