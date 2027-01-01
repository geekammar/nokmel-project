import { suggestedAssistantUsername } from "../../src/modules/channels/managed-bot-username";
import { isManagerChildRow } from "../../src/modules/channels/manager-identities";
import { managedBotConfig, managedBotUsername, managedBotsEnabled } from "../../src/modules/channels/managed-bot-config";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTelegramManagerAccount, createTelegramManagerProvider, createTelegramProvider } from "../../src/modules/channels/telegram-api";
import { diagnoseManagers } from "../../scripts/register-telegram-managers";
import { TelegramProviderError } from "../../src/modules/channels/telegram-provider";

afterEach(() => vi.unstubAllGlobals());
afterEach(() => vi.unstubAllEnvs());

it("requests managed bot creation with a private reply keyboard and retrieves the issued token", async () => {
  const issued = "123456:abcdefghijklmnopqrstuvwxyz";
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ ok: true, result: { message_id: 12 } }))
    .mockResolvedValueOnce(Response.json({ ok: true, result: issued }));
  vi.stubGlobal("fetch", fetch);
  const provider = createTelegramManagerProvider();
  const token = "111111:abcdefghijklmnopqrstuvwxyz";
  await expect(provider.requestManagedBot({
    token, chatId: "42", text: "Create your storefront bot", label: "Create bot",
    requestId: 9, suggestedName: "QA Shop", suggestedUsername: "qa_shop_bot",
  })).resolves.toEqual({ messageId: 12 });
  expect(JSON.parse(fetch.mock.calls[0][1].body).reply_markup.keyboard[0][0]).toEqual({
    text: "Create bot",
    request_managed_bot: {
      request_id: 9, suggested_name: "QA Shop", suggested_username: "qa_shop_bot",
    },
  });
  await expect(provider.getManagedBotToken({ token, botId: "123456" })).resolves.toBe(issued);
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ user_id: 123456 });
});

beforeEach(() => {
  vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED", "true");
  vi.stubEnv("TELEGRAM_WEBHOOK_ORIGIN", "https://telegram.example.test");
  vi.stubEnv("APP_ORIGIN", "https://dashboard.example.test");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "test");
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_USERNAME", "fixturestore_bot");
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_USERNAME", "fixturemerchant_bot");
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_ID", "20001");
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_ID", "20002");
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_TOKEN", `20001:${"A".repeat(35)}`);
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_TOKEN", `20002:${"B".repeat(35)}`);
  vi.stubEnv("NOKMEL_TEST_STOREFRONT_MANAGER_WEBHOOK_SECRET", "S".repeat(43));
  vi.stubEnv("NOKMEL_TEST_MERCHANT_MANAGER_WEBHOOK_SECRET", "M".repeat(43));
  vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID", undefined);

});

function diagnosticProvider(overrides: {
  storefront?: { canManageBots?: boolean; id?: string; username?: string; webhookUrl?: string; failGetMe?: boolean };
  merchant?: { canManageBots?: boolean; id?: string; username?: string; webhookUrl?: string; failGetMe?: boolean };
}) {
  return {
    getMe: vi.fn(async ({ token }: { token: string }) => {
      const purpose: "storefront" | "merchant" = token.split(":")[0] === "20001" ? "storefront" : "merchant";
      const config = overrides[purpose] ?? {};
      if (config.failGetMe) throw new TelegramProviderError("provider_rejected");
      return {
        id: config.id ?? (purpose === "storefront" ? "20001" : "20002"),
        username: config.username ?? (purpose === "storefront" ? "fixturestore_bot" : "fixturemerchant_bot"),
        ...(config.canManageBots === false ? {} : { canManageBots: true }),
      };
    }),
    getWebhookUrl: vi.fn(async ({ token }: { token: string }) => {
      const purpose: "storefront" | "merchant" = token.split(":")[0] === "20001" ? "storefront" : "merchant";
      const value = overrides[purpose]?.webhookUrl;
      return value === undefined
        ? "https://telegram.example.test/api/channels/managed/telegram/" + purpose + "/webhook"
        : value;
    }),
  };
}

it("diagnoses manager identity, capability and webhook ownership without writing", async () => {
  const provider = diagnosticProvider({
    storefront: { webhookUrl: "" },
    merchant: { webhookUrl: "https://external.example/webhook" },
  });
  const lines = await diagnoseManagers(provider);
  expect(lines).toEqual([
    { purpose: "storefront", identity: "ok", capability: "ok", webhook: "unset" },
    { purpose: "merchant", identity: "ok", capability: "ok", webhook: "external" },
  ]);
});

it("diagnosis reports identity and capability mismatches and provider failures", async () => {
  const provider = diagnosticProvider({
    storefront: { id: "20999", canManageBots: false },
    merchant: { failGetMe: true },
  });
  const lines = await diagnoseManagers(provider);
  expect(lines).toEqual([
    { purpose: "storefront", identity: "mismatch", capability: "missing", webhook: "expected" },
    { purpose: "merchant", identity: "mismatch", capability: "missing", webhook: "expected" },
  ]);
});

function stageManagerEnvironment() {
  for (const purpose of ["STOREFRONT", "MERCHANT"]) {
    for (const field of ["ID", "USERNAME", "TOKEN", "WEBHOOK_SECRET"]) vi.stubEnv(`NOKMEL_TEST_${purpose}_MANAGER_${field}`, undefined);
  }
  const stageEnv = {
    NODE_ENV: "production",
    NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true",
    RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    APP_ORIGIN: "https://nokmel-rnd02c-staging.onrender.com",
    NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: "https://owned-edge.example.test",
    NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "nokmelxyz_bot",
    NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: `9140192605:${"T".repeat(35)}`,
    NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: "U".repeat(43),
    NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "nokmelnotif_bot",
    NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: `9114498103:${"V".repeat(35)}`,
    NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: "W".repeat(43),
  };
  for (const [key, value] of Object.entries(stageEnv)) vi.stubEnv(key, value);
  return stageEnv;
}

it("only diagnoses dedicated manager identities at the reviewed Stage edge", async () => {
  const env = stageManagerEnvironment();
  const provider = {
    getMe: vi.fn()
      .mockResolvedValueOnce({ id: "9140192605", username: "nokmelxyz_bot", canManageBots: true })
      .mockResolvedValueOnce({ id: "9114498103", username: "nokmelnotif_bot", canManageBots: true }),
    getWebhookUrl: vi.fn()
      .mockResolvedValueOnce(`${env.NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN}/api/channels/managed/telegram/storefront/webhook`)
      .mockResolvedValueOnce(""),
  };
  await expect(diagnoseManagers(provider)).resolves.toEqual([
    { purpose: "storefront", identity: "ok", capability: "ok", webhook: "expected" },
    { purpose: "merchant", identity: "ok", capability: "ok", webhook: "unset" },
  ]);
  const stageCredentials = [
    [{ token: env.NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN }],
    [{ token: env.NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN }],
  ];
  expect(provider.getMe.mock.calls).toEqual(stageCredentials);
  expect(provider.getWebhookUrl.mock.calls).toEqual(stageCredentials);
});

it.each([
  ["NOKMEL_DEPLOYMENT_ENV", "production"],
  ["NOKMEL_STAGING_ACCESS_ENABLED", "false"],
  ["RENDER_SERVICE_ID", "srv-other"],
  ["APP_ORIGIN", "https://wrong-stage.onrender.com"],
  ["NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID", undefined],
  ["NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN", "https://nokmel-rnd02c-staging.onrender.com"],
  ["NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN", "https://owned-edge.example.test/other"],
  ["NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME", "NOKMELNOTIF_BOT"],
  ["NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME", "nokmelxyz_bot"],
  ["NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN", `9140192605:${"X".repeat(35)}`],
  ["NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN", `20002:${"B".repeat(35)}`],
  ["NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET", "U".repeat(43)],
  ["NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET", undefined],
])("fails closed before any provider call for %s", async (key, value) => {
  stageManagerEnvironment();
  vi.stubEnv(key, value);
  const provider = { getMe: vi.fn(), getWebhookUrl: vi.fn() };
  await expect(diagnoseManagers(provider)).rejects.toMatchObject({ code: "channel_provider_config" });
  expect(provider.getMe).not.toHaveBeenCalled();
  expect(provider.getWebhookUrl).not.toHaveBeenCalled();
});

it("restricts managed assistant to owner and verifies the access settings", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ ok: true, result: true }))
    .mockResolvedValueOnce(Response.json({ ok: true, result: { is_access_restricted: true, added_users: [] } }));
  vi.stubGlobal("fetch", fetch);
  const provider = createTelegramManagerProvider();
  await expect(provider.restrictManagedBotToOwner({ token: "111111:abcdefghijklmnopqrstuvwxyz", botId: "123456" })).resolves.toBeUndefined();
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ user_id: 123456, is_access_restricted: true, added_user_ids: [] });
  expect(fetch.mock.calls[1][0]).toContain("/getManagedBotAccessSettings");
});

it("local Stage domain fixtures do not relax the actual Telegram network boundary", async () => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
  vi.stubEnv("RENDER_SERVICE_ID", undefined);
  vi.stubEnv("RENDER", undefined);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const provider = createTelegramManagerProvider();
  await expect(provider.getManagedBotToken({
    token: "111111:abcdefghijklmnopqrstuvwxyz", botId: "123456",
  })).rejects.toMatchObject({ code: "provider_unavailable" });
  expect(fetch).not.toHaveBeenCalled();
});

it("exposes neither Stage manager in an unknown or legacy-only environment", async () => {
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", undefined);
  expect(managedBotsEnabled()).toBe(false);
  expect(managedBotUsername("storefront")).toBe("");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("TELEGRAM_STOREFRONT_MANAGER_TOKEN", `9140192605:${"Z".repeat(35)}`);
  const provider = { getMe: vi.fn(), getWebhookUrl: vi.fn() };
  await expect(diagnoseManagers(provider)).rejects.toMatchObject({ status: 503 });
  expect(provider.getMe).not.toHaveBeenCalled();
  expect(managedBotUsername("merchant")).toBe("");
});

it("requires two explicitly independent production identities; reserved names and IDs never resolve", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
  for (const [purpose, id, username, char] of [
    ["STOREFRONT", "40001", "sample_store_bot", "A"], ["MERCHANT", "40002", "sample_assistant_bot", "B"],
  ] as const) {
    for (const field of ["ID", "USERNAME", "TOKEN", "WEBHOOK_SECRET"]) vi.stubEnv(`NOKMEL_TEST_${purpose}_MANAGER_${field}`, undefined);
    const prefix = `NOKMEL_PRODUCTION_${purpose}_MANAGER`;
    vi.stubEnv(`${prefix}_ID`, id); vi.stubEnv(`${prefix}_USERNAME`, username);
    vi.stubEnv(`${prefix}_TOKEN`, `${id}:${char.repeat(35)}`); vi.stubEnv(`${prefix}_WEBHOOK_SECRET`, char.repeat(43));
  }
  expect(managedBotConfig("storefront").username).toBe("sample_store_bot");
  vi.stubEnv("NOKMEL_PRODUCTION_STOREFRONT_MANAGER_USERNAME", "Nokmelnotif_bot");
  expect(managedBotsEnabled()).toBe(false);
  vi.stubEnv("NOKMEL_PRODUCTION_STOREFRONT_MANAGER_USERNAME", "sample_store_bot");
  vi.stubEnv("NOKMEL_PRODUCTION_STOREFRONT_MANAGER_ID", "9140192605");
  vi.stubEnv("NOKMEL_PRODUCTION_STOREFRONT_MANAGER_TOKEN", `9140192605:${"A".repeat(35)}`);
  expect(managedBotsEnabled()).toBe(false);
});

it("refuses swapped Stage purposes, a renamed bot with a reserved ID, or any legacy credentials", async () => {
  const env = stageManagerEnvironment();
  const provider = { getMe: vi.fn(), getWebhookUrl: vi.fn() };
  for (const [key, bad, restore] of [
    ["NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME", "Nokmelxyz_bot", env.NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME],
    ["NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME", "different_store_bot", env.NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME],
    ["NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN", `40001:${"T".repeat(35)}`, env.NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN],
    ["TELEGRAM_STOREFRONT_MANAGER_TOKEN", `40001:${"T".repeat(35)}`, undefined],
  ] as const) {
    vi.stubEnv(key, bad);
    await expect(diagnoseManagers(provider)).rejects.toMatchObject({ code: "channel_provider_config" });
    vi.stubEnv(key, restore);
  }
  expect(provider.getMe).not.toHaveBeenCalled();
  expect(provider.getWebhookUrl).not.toHaveBeenCalled();
});

it("quarantines both reserved credentials at actual physical entry points outside Stage, including disabled-manager reads", async () => {
  const network = vi.fn(async () => Response.json({ ok: true, result: { message_id: 8 } }));
  vi.stubGlobal("fetch", network);
  vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED", "false");
  const child = createTelegramProvider();
  for (const id of ["9140192605", "9114498103"]) {
    const token = id + ":" + "X".repeat(35);
    await expect(child.getMe({ token })).rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(child.sendMessage({ token, chatId: "42", text: "fixture" })).rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(createTelegramManagerAccount().getWebhookUrl({ token })).rejects.toMatchObject({ code: "provider_unavailable" });
  }
  expect(network).not.toHaveBeenCalled();
  await expect(child.sendMessage({ token: "55555:" + "X".repeat(35), chatId: "42", text: "fixture" })).resolves.toEqual({ messageId: 8 });
  expect(network).toHaveBeenCalledTimes(1);
});

it("inside protected Stage the same reserved credential is valid only on the explicit manager lane", async () => {
  const env = stageManagerEnvironment();
  const token = env.NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN;
  const fakeNetwork = vi.fn(async () => Response.json({ ok: true, result: { url: "" } }));
  vi.stubGlobal("fetch", fakeNetwork);
  await expect(createTelegramProvider().getWebhookUrl({ token })).rejects.toMatchObject({ code: "provider_unavailable" });
  await expect(createTelegramManagerAccount().getWebhookUrl({ token: "9140192605:" + "Z".repeat(35) })).rejects.toMatchObject({ code: "provider_unavailable" });
  expect(fakeNetwork).not.toHaveBeenCalled();
  await expect(createTelegramManagerAccount().getWebhookUrl({token})).resolves.toBe("");
  expect(fakeNetwork).toHaveBeenCalledTimes(1);
});

it("normalizes legacy display forms without trusting an absent or unrelated numeric ID", () => {
  expect(isManagerChildRow({ providerBotId: null, botUsername: " @NokmelXYZ_Bot " })).toBe(true);
  expect(isManagerChildRow({ providerBotId: "84444", botUsername: "@NokmelNotif_BOT" })).toBe(true);
  expect(isManagerChildRow({ providerBotId: "84444", botUsername: "independent_child_bot" })).toBe(false);
});

 it("can explicitly refresh only the supplied managed bot ID and never silently retries", async () => {
  const token = "111111:abcdefghijklmnopqrstuvwxyz";
  const issued = "123456:abcdefghijklmnopqrstuvwxyz";
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ ok: true, result: issued }));
  vi.stubGlobal("fetch", fetch);
  const provider = createTelegramManagerProvider();
  await expect(provider.replaceManagedBotToken!({ token, botId: "123456" })).resolves.toBe(issued);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toContain("/replaceManagedBotToken");
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ user_id: 123456 });
});

it("assistant suggestions preserve the short agentbot suffix on collisions", () => {
  expect(suggestedAssistantUsername("أفنان للعطور")).toBe("afnanperfumesagentbot");
  expect(suggestedAssistantUsername("أفنان", "Afnan", "7")).toBe("afnan7agentbot");
  expect(suggestedAssistantUsername("Afnan", null, "42")).toBe("afnan42agentbot");
  expect(suggestedAssistantUsername("a".repeat(60), null, "1234")).toHaveLength(24);
});
