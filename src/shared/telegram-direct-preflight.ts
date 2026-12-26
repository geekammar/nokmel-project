import { requestsDirectStagingTelegram, stagingManagedEnrollment, stagingTelegramIngressMode, strictDirectTimestamp, validDirectApprovalWindow } from "./staging-managed";
import { isProtectedRenderStaging, blocksTelegramDuringStagingSimulation } from "./staging-conversations";

/**
 * Read-only, env-scoped diagnostics for the temporary direct-test ingress
 * exception. Every finding is a redacted status; no token, secret, webhook
 * URL or credential value is ever part of a finding detail. The guards below
 * intentionally mirror `stagingTelegramIngressMode()` in staging-managed.ts so
 * an operator can see which guard failed instead of a single combined null.
 */

export type PreflightLevel = "pass" | "warn" | "fail";

export type PreflightFinding = {
  level: PreflightLevel;
  code: string;
  detail: string;
};

export type DirectPreflightResult = {
  /** Resolved ingress mode as computed by the runtime. */
  mode: "relay" | "direct-test" | "discovery" | "unconfigured" | "invalid";
  /** True when the runtime currently admits the direct-test exception. */
  directActive: boolean;
  /** Redacted findings; never contains credential values. */
  findings: PreflightFinding[];
  ok: boolean;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const secretPattern = /^[A-Za-z0-9_-]{43,86}$/;
const DIRECT_MAX_WINDOW_MS = 4 * 60 * 60 * 1000;

function add(
  findings: PreflightFinding[],
  level: PreflightLevel,
  code: string,
  detail: string,
): void {
  findings.push({ level, code, detail });
}

export function evaluateTelegramDirectPreflight(
  env: NodeJS.ProcessEnv = process.env,
  now: number = Date.now(),
  /** Optional Stage-managed manager-config validator injected by the script
   * (shared code must not import channel modules directly). Returns true when
   * both manager configurations are valid; throws or returns false otherwise. */
  validateManagerConfig?: () => boolean,
): DirectPreflightResult {
  const findings: PreflightFinding[] = [];
  const mode = stagingTelegramIngressMode();
  const scope = stagingManagedEnrollment();
  const result: DirectPreflightResult = {
    mode: mode ?? (requestsDirectStagingTelegram() ? "invalid" : "unconfigured"),
    directActive: mode === "direct-test" || mode === "discovery",
    findings,
    ok: false,
  };

  // ---- Arming semantics -------------------------------------------------
  const ingressModeRaw = env.NOKMEL_STAGING_TELEGRAM_INGRESS_MODE;
  const approvedRaw = env.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED;
  if (ingressModeRaw !== undefined && ingressModeRaw !== "relay" && ingressModeRaw !== "direct-test" && ingressModeRaw !== "discovery") {
    add(findings, "fail", "ingress_mode_invalid", "NOKMEL_STAGING_TELEGRAM_INGRESS_MODE must be 'relay', 'direct-test' or 'discovery' when set.");
  }
  if (approvedRaw !== undefined && approvedRaw !== "true") {
    // requestsDirectStagingTelegram() arms on ANY defined value, so a defined
    // non-'true' value disables relay and managed flows without enabling
    // direct-test. Surface it loudly; runtime intentionally fails closed.
    add(findings, "fail", "direct_approval_flag_not_true",
      "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED is defined but not 'true'; the runtime treats this as an armed direct exception and denies both relay and direct ingress.");
  }
  if (approvedRaw === "true" && ingressModeRaw !== "direct-test") {
    add(findings, "fail", "direct_approval_without_mode",
      "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED is 'true' but NOKMEL_STAGING_TELEGRAM_INGRESS_MODE is not 'direct-test'; ingress is denied.");
  }
  if (ingressModeRaw === "direct-test" && approvedRaw !== "true") {
    add(findings, "fail", "direct_mode_without_approval",
      "NOKMEL_STAGING_TELEGRAM_INGRESS_MODE is 'direct-test' but NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED is not 'true'; ingress is denied.");
  }

  // ---- Runtime guard mirror ----------------------------------------------
  if (ingressModeRaw === "discovery") {
    add(findings, mode === "discovery" && scope ? "pass" : "fail", "discovery_scope",
      "Discovery requires the exact isolated Stage service, app-auth and absent legacy actor/window pins.");
  } else if (mode === "direct-test" || requestsDirectStagingTelegram()) {
    const check = (condition: boolean, code: string, detail: string) =>
      add(findings, condition ? "pass" : "fail", code, detail);

    check(env.NODE_ENV === "production", "node_env_production", "NODE_ENV is 'production'.");
    check(isProtectedRenderStaging(), "protected_render_staging", "NOKMEL_DEPLOYMENT_ENV is 'staging' with the staging access marker enabled.");
    check(env.NOKMEL_STAGING_BROWSER_ACCESS === "app-auth", "browser_app_auth", "Browser access is pinned to app-auth, keeping the browser gate in place.");
    check(Boolean(env.RENDER_SERVICE_ID) && /^srv-[a-z0-9]+$/.test(env.RENDER_SERVICE_ID ?? ""), "render_service_id", "RENDER_SERVICE_ID is present and well-formed.");
    check(env.RENDER_SERVICE_ID === env.NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID, "browser_service_pin", "The browser app-auth Render service pin matches this service.");
    check(uuid.test(env.NOKMEL_STAGING_MANAGED_STORE_ID ?? ""), "store_pin", "NOKMEL_STAGING_MANAGED_STORE_ID is a valid UUID (mandatory in direct-test).");
    check(uuid.test(env.NOKMEL_STAGING_MANAGED_OWNER_ID ?? ""), "owner_pin", "NOKMEL_STAGING_MANAGED_OWNER_ID is a valid UUID (mandatory in direct-test).");

    const expires = strictDirectTimestamp(env.NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT);
    if (expires === null) {
      add(findings, "fail", "direct_expiry_invalid", "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT is missing or not a strict ISO-8601 timestamp.");
    } else if (expires <= now) {
      add(findings, "fail", "direct_expiry_passed", "The direct-test window has already expired.");
    } else if (expires > now + DIRECT_MAX_WINDOW_MS) {
      add(findings, "fail", "direct_expiry_too_far", "The direct-test window exceeds the 4-hour maximum.");
    } else if (!validDirectApprovalWindow(env, now)) {
      add(findings, "fail", "direct_approval_window_invalid", "Approval timestamp must be strict UTC ISO, no later than process start, and the total approved interval at most four hours.");
    } else {
      add(findings, "pass", "direct_expiry_valid", `The direct-test window is valid for approximately ${Math.floor((expires - now) / 60_000)} minute(s) more.`);
    }
  } else if (mode === "relay") {
    add(findings, "pass", "relay_mode", "Relay ingress mode is active with the existing edge boundary.");
  }

  // ---- Enrollment scope --------------------------------------------------
  if (scope) {
    add(findings, "pass", "enrollment_scope_valid", `Enrollment scope resolves in ${scope.mode} mode.`);
    if (scope.mode === "direct-test" && env.NOKMEL_STAGING_TELEGRAM_EDGE_SECRET) {
      add(findings, "warn", "edge_secret_present_in_direct", "The relay edge secret is set while direct-test is active; it is ignored in direct-test and should be removed to avoid confusion.");
    }
    if (scope.mode === "relay" && scope.origin === env.APP_ORIGIN) {
      add(findings, "fail", "relay_origin_equals_app", "The relay webhook origin equals APP_ORIGIN; a separate ingress is required in relay mode.");
    }
  } else if (requestsDirectStagingTelegram() || ingressModeRaw === "direct-test") {
    add(findings, "fail", "enrollment_scope_invalid", "stagingManagedEnrollment() resolves to null; direct-test and relay ingress are both denied until the configuration is corrected.");
  } else {
    add(findings, "fail", "enrollment_scope_inactive", "No valid Stage managed-bot enrollment scope is configured; use the separate disabled-state check if intentionally off.");
  }

  // ---- Manager identities (config-only, redacted) -------------------------
  const edgeSecret = env.NOKMEL_STAGING_TELEGRAM_EDGE_SECRET;
  for (const purpose of ["STOREFRONT", "MERCHANT"] as const) {
    const prefix = `NOKMEL_STAGING_${purpose}_MANAGER`;
    const secret = env[`${prefix}_WEBHOOK_SECRET`];
    const label = purpose.toLowerCase();
    if (!secret) {
      add(findings, (mode === "direct-test" || mode === "discovery") ? "fail" : "warn", `manager_${label}_secret_missing`, `Manager webhook secret for ${label} is not configured.`);
      continue;
    }
    if (!secretPattern.test(secret)) {
      add(findings, "fail", `manager_${label}_secret_weak`, `Manager webhook secret for ${label} does not meet the 43-86 character high-entropy pattern.`);
      continue;
    }
    if (edgeSecret && secret === edgeSecret) {
      add(findings, "fail", `manager_${label}_secret_equals_edge`, `Manager webhook secret for ${label} must never equal the relay edge secret.`);
      continue;
    }
    add(findings, "pass", `manager_${label}_secret_shape`, `Manager webhook secret for ${label} has the required shape.`);
  }
  const sf = env.NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET;
  const mer = env.NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET;
  if (sf && mer) {
    add(findings, sf === mer ? "fail" : "pass", "manager_secrets_distinct",
      sf === mer ? "Storefront and merchant manager webhook secrets are identical; cross-purpose admission would be ambiguous." :
        "Storefront and merchant manager webhook secrets are distinct.");
  }
  if (env.TELEGRAM_STOREFRONT_MANAGER_TOKEN || env.TELEGRAM_MERCHANT_MANAGER_TOKEN) {
    add(findings, "fail", "legacy_manager_tokens_present", "Legacy TELEGRAM_*_MANAGER_TOKEN variables cannot coexist with the Stage managed pilot.");
  }

  // ---- Required manager configuration (redacted; Stage-managed only) ------
  // The validator is injected by the operator script and wraps only the
  // Stage-managed diagnostics config. Legacy/Production manager credentials
  // are never read or validated by this preflight.
  if (validateManagerConfig) {
    let configValid = false;
    try {
      configValid = validateManagerConfig();
    } catch {
      configValid = false;
    }
    if (configValid) {
      for (const purpose of ["storefront", "merchant"] as const) {
        add(findings, "pass", `manager_${purpose}_config_valid`,
          `Stage manager configuration for ${purpose} is valid (username, token, secret shape, origin and service pins verified).`);
      }
    } else {
      add(findings, "fail", "manager_configuration_invalid",
        "The required Stage manager configuration (usernames, tokens, secrets, origins, service pins) is missing or invalid. Credential values are not disclosed.");
    }
  }

  // ---- Cross-cutting blockers ----------------------------------------------
  if (env.TELEGRAM_MANAGED_BOTS_ENABLED !== "true") {
    add(findings, "fail", "managed_bots_disabled", "TELEGRAM_MANAGED_BOTS_ENABLED is not 'true'; managed webhook admission is off.");
  } else {
    add(findings, "pass", "managed_bots_enabled", "Managed bots are enabled.");
  }
  if (blocksTelegramDuringStagingSimulation()) {
    add(findings, "fail", "synthetic_mode_active", "Synthetic conversation mode is active and blocks real Telegram transport.");
  } else {
    add(findings, "pass", "synthetic_mode_inactive", "Synthetic conversation mode is inactive.");
  }
  if (env.TELEGRAM_QUANTITY_WIDGET_ENABLED === "true") {
    add(findings, "fail", "quantity_widget_enabled", "The quantity widget conflicts with the isolated Stage transport pins.");
  }
  if (env.NOKMEL_STAGING_MANAGED_BOTS_ENABLED !== "true") {
    add(findings, "fail", "staging_managed_bots_disabled", "NOKMEL_STAGING_MANAGED_BOTS_ENABLED is not 'true'; the Stage managed scope is off.");
  } else {
    add(findings, "pass", "staging_managed_bots_enabled", "The Stage managed scope is enabled.");
  }

  result.ok = findings.every((finding) => finding.level !== "fail");
  return result;
}

/**
 * Structured result of the read-only provider checks (identity, capability and
 * webhook ownership) produced by `diagnoseManagers`. No URLs, tokens or secret
 * values are part of any finding detail.
 */
export type ProviderCheckLine = {
  purpose: "storefront" | "merchant";
  identity: "ok" | "mismatch";
  capability: "ok" | "missing";
  webhook: "expected" | "external" | "unset" | "unknown";
};

export type ProviderCheckResult = {
  findings: PreflightFinding[];
  /** Identity/capability ok for both managers and both webhooks exactly owned. */
  verified: boolean;
  /** Nothing failed but at least one webhook is still unset (pre-registration). */
  pending: boolean;
  ok: boolean;
};

export function providerVerificationFindings(lines: ProviderCheckLine[]): ProviderCheckResult {
  const findings: PreflightFinding[] = [];
  let unset = false;
  if (lines.length !== 2 || new Set(lines.map(line => line.purpose)).size !== 2) {
    add(findings, "fail", "manager_provider_results_incomplete", "Both distinct manager purposes must be verified.");
  }
  for (const line of lines) {
    const label = line.purpose;
    if (line.identity === "ok") {
      add(findings, "pass", `manager_${label}_identity_ok`, `Manager identity for ${label} matches the configured bot.`);
    } else {
      add(findings, "fail", `manager_${label}_identity_mismatch`, `Manager identity for ${label} does not match the configured bot.`);
    }
    if (line.capability === "ok") {
      add(findings, "pass", `manager_${label}_capability_ok`, `Manager for ${label} has the required capability.`);
    } else {
      add(findings, "fail", `manager_${label}_capability_missing`, `Manager for ${label} lacks the required capability.`);
    }
    if (line.webhook === "expected") {
      add(findings, "pass", `manager_${label}_webhook_expected`, `Manager webhook for ${label} is owned by this deployment (exact expected URL).`);
    } else if (line.webhook === "external") {
      add(findings, "fail", `manager_${label}_webhook_external_owner`, `Manager webhook for ${label} is owned by an unrelated URL; registration would refuse to overwrite it.`);
    } else if (line.webhook === "unknown") {
      add(findings, "fail", `manager_${label}_webhook_state_unknown`, `Manager webhook ownership for ${label} could not be determined (provider unavailable); treat as unverified.`);
    } else {
      unset = true;
      add(findings, "warn", `manager_${label}_webhook_unset`, `Manager webhook for ${label} is not registered yet; registration remains pending owner approval.`);
    }
  }
  const ok = findings.every((finding) => finding.level !== "fail");
  const verified = ok && lines.length === 2 && lines.every((line) =>
    line.identity === "ok" && line.capability === "ok" && line.webhook === "expected");
  const pending = ok && !verified && unset;
  return { findings, verified, pending, ok };
}

/**
 * Deterministic, offline verification of the disabled state. A disabled state
 * PASS means: no direct-test variables armed, no managed-bot enrollment scope
 * resolves and the managed flag is off — i.e. the runtime denies Telegram
 * ingress. This is the check to run after deactivation; the active-mode
 * preflight is intentionally not expected to PASS in the disabled state.
 */
export function evaluateTelegramDisabledState(
  env: NodeJS.ProcessEnv = process.env,
): { mode: "relay" | "direct-test" | "discovery" | "unconfigured" | "invalid"; findings: PreflightFinding[]; ok: boolean } {
  const findings: PreflightFinding[] = [];
  const mode = stagingTelegramIngressMode();
  const scope = stagingManagedEnrollment();

  if (env.NODE_ENV !== "production" || !isProtectedRenderStaging() ||
      env.NOKMEL_STAGING_BROWSER_ACCESS !== "app-auth" ||
      !/^srv-[a-z0-9]+$/.test(env.RENDER_SERVICE_ID ?? "") ||
      env.RENDER_SERVICE_ID !== env.NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID ||
      !/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(env.APP_ORIGIN ?? "")) {
    add(findings, "fail", "disabled_environment_unverified", "Disabled-state proof requires the pinned protected Stage environment.");
  }

  if (requestsDirectStagingTelegram()) {
    add(findings, "fail", "direct_exception_armed",
      "Direct-test variables are still armed; ingress denial is not guaranteed until they are removed.");
  } else {
    add(findings, "pass", "direct_exception_removed", "No direct-test exception variables are armed.");
  }
  if (scope) {
    add(findings, "fail", "ingress_scope_active",
      "A managed-bot enrollment scope is still active; Telegram ingress is NOT fully disabled.");
  } else {
    add(findings, "pass", "ingress_scope_inactive", "No managed-bot enrollment scope resolves; Telegram ingress is denied.");
  }
  if (env.TELEGRAM_MANAGED_BOTS_ENABLED !== "false" || env.NOKMEL_STAGING_MANAGED_BOTS_ENABLED !== "false") {
    add(findings, "fail", "managed_flag_still_on",
      "Both global and Stage managed flags must be explicitly false for disabled-state proof.");
  } else {
    add(findings, "pass", "managed_flag_off", "Both managed flags are explicitly false.");
  }

  return {
    mode: mode ?? "unconfigured",
    findings,
    ok: findings.every((finding) => finding.level !== "fail"),
  };
}
