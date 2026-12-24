import { createTelegramManagerAccount } from "../src/modules/channels/telegram-api";
import type { TelegramProvider } from "../src/modules/channels/telegram-provider";
import { hasStageManagedPolicy, stagingManagedEnrollment } from "../src/shared/staging-managed";
import { stagingManagerDiagnosticsConfig } from "../src/modules/channels/managed-bot-config";
import {
  evaluateTelegramDirectPreflight, evaluateTelegramDisabledState, providerVerificationFindings,
  type PreflightFinding, type ProviderCheckLine,
} from "../src/shared/telegram-direct-preflight";
import { diagnoseManagers } from "./register-telegram-managers";

/**
 * Read-only preflight for the temporary direct-test Telegram ingress.
 *
 * Usage:
 *   pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts
 *   pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts --provider
 *   pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts --expect-disabled
 *   pnpm exec tsx --conditions=react-server scripts/telegram-direct-preflight.ts --json
 *
 * --provider adds read-only Telegram identity/capability/webhook-ownership
 * checks and only ever runs inside an approved, resolved Stage-managed scope;
 * outside that scope it fails with zero network calls and never touches
 * legacy or Production manager credentials. The final result distinguishes
 * configuration-only PASS from provider-verified PASS; a mismatch, missing
 * capability, external ownership or unknown provider state fails.
 *
 * --expect-disabled is the offline disabled-state verification to run after
 * deactivation (no network). The active-mode preflight is NOT expected to
 * PASS in the disabled state.
 *
 * No token, secret or webhook URL is ever printed.
 */
export type PreflightCliOutput = {
  label: string;
  ok: boolean;
  findings: PreflightFinding[];
  providers: ProviderCheckLine[] | null;
};

export async function main(
  args: string[] = process.argv.slice(2),
  provider?: Pick<TelegramProvider, "getMe" | "getWebhookUrl">,
): Promise<number> {
  const allowed = new Set(["--provider", "--json", "--expect-disabled"]);
  if (args.some((arg) => !allowed.has(arg))) throw new Error("invalid_arguments");
  const json = args.includes("--json");
  const providerRequested = args.includes("--provider");
  const expectDisabled = args.includes("--expect-disabled");
  if (providerRequested && expectDisabled) throw new Error("invalid_arguments");

  let label: string;
  let findings: PreflightFinding[];
  let providers: ProviderCheckLine[] | null = null;

  if (expectDisabled) {
    const result = evaluateTelegramDisabledState();
    label = result.ok ? "disabled-state PASS" : "FAIL";
    findings = result.findings;
  } else {
    // Manager-config validation uses only the Stage-managed diagnostics
    // config, injected here so shared code never imports channel modules.
    const config = evaluateTelegramDirectPreflight(process.env, Date.now(),
      hasStageManagedPolicy() ? () => { stagingManagerDiagnosticsConfig(); return true; } : undefined);
    findings = [...config.findings];
    let ok = config.ok;
    label = config.ok ? "configuration-only PASS" : "FAIL";
    if (providerRequested) {
      // Environment isolation: no Telegram network call unless the environment
      // is an approved protected Stage with a resolved managed scope.
      if (!config.ok || !hasStageManagedPolicy() || !stagingManagedEnrollment()) {
        findings.push({
          level: "fail",
          code: "provider_check_blocked_unapproved_environment",
          detail: "Provider verification requires an approved, resolved Stage-managed scope; no Telegram network call was made.",
        });
        ok = false;
        label = "FAIL";
      } else {
        const lines = await diagnoseManagers(provider ?? createTelegramManagerAccount());
        const check = providerVerificationFindings(lines);
        findings.push(...check.findings);
        providers = lines;
        ok = ok && check.ok;
        label = !ok ? "FAIL"
          : check.verified ? "provider-verified PASS"
            : "provider-checked (webhook registration pending)";
      }
    }
  }

  const output: PreflightCliOutput = { label, ok: findings.every((finding) => finding.level !== "fail"), findings, providers };
  if (json) {
    process.stdout.write(JSON.stringify(output) + "\n");
  } else {
    process.stdout.write(`result=${output.label} ok=${output.ok}\n`);
    for (const finding of output.findings) {
      process.stdout.write(`[${finding.level.toUpperCase()}] ${finding.code}: ${finding.detail}\n`);
    }
  }
  return output.ok ? 0 : 1;
}

if (import.meta.main) {
  main().then((code) => {
    if (code) process.exitCode = code;
  }).catch((error: unknown) => {
    const known = error instanceof Error && /^(invalid_arguments)$/.test(error.message);
    process.stderr.write(`Telegram direct preflight failed: ${known ? error.message : "configuration or provider error"}\n`);
    process.exitCode = 1;
  });
}
