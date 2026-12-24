import { afterEach, describe, expect, test, vi } from "vitest";
import { main } from "../../scripts/telegram-direct-preflight";
import type { TelegramProvider } from "../../src/modules/channels/telegram-provider";
import {
  evaluateTelegramDirectPreflight, evaluateTelegramDisabledState, providerVerificationFindings,
  type ProviderCheckLine,
} from "../../src/shared/telegram-direct-preflight";

const origin = "https://nokmel-rnd02c-staging.onrender.com";
const relayOrigin = "https://isolated-relay.example.test";
const store = "12345678-1234-4123-8123-123456789abc";
const owner = "12345678-1234-4123-8123-123456789abd";
const sf = "s".repeat(43);
const merchant = "m".repeat(43);
const edge = "e".repeat(48);

function stub(env: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}

function stubDirect() {
  stub({
    NODE_ENV: "production",
    NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true",
    NOKMEL_STAGING_BROWSER_ACCESS: "app-auth",
    RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    APP_ORIGIN: origin,
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: origin,
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true",
    TELEGRAM_MANAGED_BOTS_ENABLED: "true",
    NOKMEL_STAGING_TELEGRAM_INGRESS_MODE: "direct-test",
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED: "true",
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT: new Date(performance.timeOrigin - 1000).toISOString(),
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT: new Date(Date.now() + 60_000).toISOString(),
    NOKMEL_STAGING_MANAGED_STORE_ID: store,
    NOKMEL_STAGING_MANAGED_OWNER_ID: owner,
    NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID: "111",
    NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID: "222",
    NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "nokmelxyz_bot",
    NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "nokmelnotif_bot",
    NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: `9140192605:${"A".repeat(35)}`,
    NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: `9114498103:${"B".repeat(35)}`,
    NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: sf,
    NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: merchant,
    CHANNEL_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
    NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: undefined,
    NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS: undefined,
    NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID: undefined,
    TELEGRAM_QUANTITY_WIDGET_ENABLED: undefined,
    TELEGRAM_STOREFRONT_MANAGER_TOKEN: undefined,
    TELEGRAM_MERCHANT_MANAGER_TOKEN: undefined,
  });
}

function stubDisabled() {
  stub({
    NODE_ENV: "production",
    NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true",
    NOKMEL_STAGING_BROWSER_ACCESS: "app-auth",
    RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "false",
    TELEGRAM_MANAGED_BOTS_ENABLED: "false",
    NOKMEL_STAGING_TELEGRAM_INGRESS_MODE: undefined,
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED: undefined,
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT: undefined,
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT: undefined,
    NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: undefined,
    APP_ORIGIN: origin,
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: undefined,
  });
}

function providerMock(opts: {
  identity?: (id: string) => { id: string; username: string; canManageBots?: boolean };
  webhookUrl?: (id: string) => string;
}) {
  const getMe = vi.fn<TelegramProvider["getMe"]>(async ({ token }) => {
    const id = token.split(":")[0];
    if (opts.identity) return opts.identity(id);
    return { id, username: id === "9140192605" ? "nokmelxyz_bot" : "nokmelnotif_bot", canManageBots: true };
  });
  const getWebhookUrl = vi.fn<TelegramProvider["getWebhookUrl"]>(async ({ token }) => {
    const id = token.split(":")[0];
    if (opts.webhookUrl) return opts.webhookUrl(id);
    return `${origin}/api/channels/managed/telegram/${id === "9140192605" ? "storefront" : "merchant"}/webhook`;
  });
  return { getMe, getWebhookUrl };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("secret shape and manager configuration validation", () => {
  const validManagerConfig = () => true;
  const invalidManagerConfig = () => {
    throw new Error("invalid");
  };

  test("a malformed manager secret never passes its shape check", () => {
    stubDirect();
    vi.stubEnv("NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET", "too-short");
    const result = evaluateTelegramDirectPreflight(process.env, Date.now(), validManagerConfig);
    expect(result.findings).toContainEqual(expect.objectContaining({ level: "fail", code: "manager_storefront_secret_weak" }));
    expect(result.findings).not.toContainEqual(expect.objectContaining({ level: "pass", code: "manager_storefront_secret_shape" }));
    expect(JSON.stringify(result)).not.toContain("too-short");
  });

  test("a valid configuration validates both manager configs without disclosing credentials", () => {
    stubDirect();
    const result = evaluateTelegramDirectPreflight(process.env, Date.now(), validManagerConfig);
    expect(result.findings).toContainEqual(expect.objectContaining({ level: "pass", code: "manager_storefront_config_valid" }));
    expect(result.findings).toContainEqual(expect.objectContaining({ level: "pass", code: "manager_merchant_config_valid" }));
    expect(JSON.stringify(result)).not.toContain(sf);
    expect(JSON.stringify(result)).not.toContain(merchant);
  });

  test("invalid required manager configuration is reported redacted", () => {
    stubDirect();
    const result = evaluateTelegramDirectPreflight(process.env, Date.now(), invalidManagerConfig);
    expect(result.findings).toContainEqual(expect.objectContaining({ level: "fail", code: "manager_configuration_invalid" }));
    expect(JSON.stringify(result)).not.toContain(sf);
  });

  test("the CLI wires the real Stage diagnostics config into the result", async () => {
    stubDirect();
    vi.stubEnv("NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET", sf);
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    expect(await main([])).toBe(1);
    const output = write.mock.calls.map((call) => String(call[0])).join("");
    expect(output).toContain("manager_configuration_invalid");
  });
});

describe("provider verification findings", () => {
  const line = (overrides: Partial<ProviderCheckLine>): ProviderCheckLine => ({
    purpose: "storefront", identity: "ok", capability: "ok", webhook: "expected", ...overrides,
  });

  test("verified only when both managers are ok and both webhooks are exactly owned", () => {
    const result = providerVerificationFindings([line({}), line({ purpose: "merchant" })]);
    expect(result.ok).toBe(true);
    expect(result.verified).toBe(true);
    expect(result.pending).toBe(false);
  });

  test("missing or duplicate purpose results cannot produce provider success", () => {
    expect(providerVerificationFindings([]).ok).toBe(false);
    expect(providerVerificationFindings([line({})]).ok).toBe(false);
    expect(providerVerificationFindings([line({}), line({})]).ok).toBe(false);
  });

  test("identity mismatch, missing capability, external ownership and unknown state all fail", () => {
    for (const bad of [
      { identity: "mismatch", code: "manager_storefront_identity_mismatch" },
      { capability: "missing", code: "manager_storefront_capability_missing" },
      { webhook: "external", code: "manager_storefront_webhook_external_owner" },
      { webhook: "unknown", code: "manager_storefront_webhook_state_unknown" },
    ] as const) {
      const result = providerVerificationFindings([line(bad), line({ purpose: "merchant" })]);
      expect(result.ok).toBe(false);
      expect(result.verified).toBe(false);
      expect(result.findings).toContainEqual(expect.objectContaining({ level: "fail", code: bad.code }));
    }
  });

  test("an unset webhook is pending registration, not a verified PASS", () => {
    const result = providerVerificationFindings([line({ webhook: "unset" }), line({ purpose: "merchant" })]);
    expect(result.ok).toBe(true);
    expect(result.verified).toBe(false);
    expect(result.pending).toBe(true);
    expect(result.findings).toContainEqual(expect.objectContaining({ level: "warn", code: "manager_storefront_webhook_unset" }));
  });
});

describe("preflight CLI exit codes and labels", () => {
  test("configuration-only PASS exits 0 with the configuration-only label", async () => {
    stubDirect();
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    expect(await main([])).toBe(0);
    expect(write.mock.calls.map((call) => String(call[0])).join("")).toContain("configuration-only PASS");
  });

  test("provider-verified PASS requires matching identity, capability and ownership", async () => {
    stubDirect();
    const provider = providerMock({});
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    expect(await main(["--provider"], provider)).toBe(0);
    expect(write.mock.calls.map((call) => String(call[0])).join("")).toContain("provider-verified PASS");
  });

  test("provider identity mismatch fails the exit code", async () => {
    stubDirect();
    const provider = providerMock({ identity: () => ({ id: "99999", username: "someone_else_bot", canManageBots: true }) });
    expect(await main(["--provider"], provider)).toBe(1);
  });

  test("provider external webhook ownership fails the exit code", async () => {
    stubDirect();
    const provider = providerMock({ webhookUrl: () => "https://unrelated.example.test/webhook" });
    expect(await main(["--provider"], provider)).toBe(1);
  });

  test("unknown provider webhook state fails the exit code", async () => {
    stubDirect();
    const provider = providerMock({});
    provider.getWebhookUrl.mockRejectedValue(new Error("provider down"));
    expect(await main(["--provider"], provider)).toBe(1);
  });

  test("an unset webhook exits 0 but is labeled pending, not PASS", async () => {
    stubDirect();
    const provider = providerMock({ webhookUrl: () => "" });
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    expect(await main(["--provider"], provider)).toBe(0);
    expect(write.mock.calls.map((call) => String(call[0])).join("")).toContain("webhook registration pending");
  });

  test("provider verification makes zero network calls outside an approved Stage scope", async () => {
    // No staging/direct variables at all: unapproved environment.
    const provider = providerMock({});
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    expect(await main(["--provider"], provider)).toBe(1);
    expect(provider.getMe).not.toHaveBeenCalled();
    expect(provider.getWebhookUrl).not.toHaveBeenCalled();
    expect(write.mock.calls.map((call) => String(call[0])).join("")).toContain("provider_check_blocked_unapproved_environment");
  });

  test("provider verification makes zero network calls when the Stage scope is invalid", async () => {
    stubDirect();
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", "2000-01-01T00:00:00.000Z");
    const provider = providerMock({});
    expect(await main(["--provider"], provider)).toBe(1);
    expect(provider.getMe).not.toHaveBeenCalled();
    expect(provider.getWebhookUrl).not.toHaveBeenCalled();
  });

  test("disabled-state verification passes only in the fully disabled state", async () => {
    stubDisabled();
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    expect(await main(["--expect-disabled"])).toBe(0);
    expect(write.mock.calls.map((call) => String(call[0])).join("")).toContain("disabled-state PASS");
  });

  test.each(["TELEGRAM_MANAGED_BOTS_ENABLED", "NOKMEL_STAGING_MANAGED_BOTS_ENABLED"])("disabled proof requires explicit false for %s", async (flag) => {
    stubDisabled();
    vi.stubEnv(flag, undefined);
    expect(await main(["--expect-disabled"])).toBe(1);
    vi.stubEnv(flag, "true");
    expect(await main(["--expect-disabled"])).toBe(1);
  });

  test("disabled proof rejects a non-Stage or mismatched service", async () => {
    stubDisabled();
    vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
    expect(await main(["--expect-disabled"])).toBe(1);
    stubDisabled();
    vi.stubEnv("NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", "srv-other");
    expect(await main(["--expect-disabled"])).toBe(1);
  });

  test("provider makes zero calls when the config check fails before network access", async () => {
    stubDirect();
    const provider = providerMock({});
    vi.stubEnv("NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET", sf);
    expect(await main(["--provider"], provider)).toBe(1);
    expect(provider.getMe).not.toHaveBeenCalled();
    expect(provider.getWebhookUrl).not.toHaveBeenCalled();
  });

  test("disabled-state verification fails while the direct exception is armed", async () => {
    stubDirect();
    expect(await main(["--expect-disabled"])).toBe(1);
  });

  test("disabled-state verification fails while a relay scope is active", async () => {
    stub({
      NODE_ENV: "production",
      NOKMEL_DEPLOYMENT_ENV: "staging",
      NOKMEL_STAGING_ACCESS_ENABLED: "true",
      NOKMEL_STAGING_BROWSER_ACCESS: "app-auth",
      RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
      NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
      NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
      APP_ORIGIN: origin,
      NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: relayOrigin,
      NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true",
      TELEGRAM_MANAGED_BOTS_ENABLED: "true",
      NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: edge,
      NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID: "111",
      NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID: "222",
      NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "nokmelxyz_bot",
      NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "nokmelnotif_bot",
      NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: `9140192605:${"A".repeat(35)}`,
      NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: `9114498103:${"B".repeat(35)}`,
      NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: sf,
      NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: merchant,
      CHANNEL_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
      NOKMEL_STAGING_TELEGRAM_INGRESS_MODE: undefined,
      NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED: undefined,
      NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT: undefined,
      NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT: undefined,
      NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS: undefined,
      TELEGRAM_QUANTITY_WIDGET_ENABLED: undefined,
      TELEGRAM_STOREFRONT_MANAGER_TOKEN: undefined,
      TELEGRAM_MERCHANT_MANAGER_TOKEN: undefined,
      NOKMEL_STAGING_MANAGED_STORE_ID: undefined,
      NOKMEL_STAGING_MANAGED_OWNER_ID: undefined,
    });
    const result = evaluateTelegramDisabledState();
    expect(result.ok).toBe(false);
    expect(result.findings).toContainEqual(expect.objectContaining({ level: "fail", code: "ingress_scope_active" }));
    expect(await main(["--expect-disabled"])).toBe(1);
  });
});
