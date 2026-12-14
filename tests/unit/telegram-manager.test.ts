import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTelegramManagerProvider } from "../../src/modules/channels/telegram-api";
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
  vi.stubEnv("TELEGRAM_STOREFRONT_MANAGER_TOKEN", `20001:${"A".repeat(35)}`);
  vi.stubEnv("TELEGRAM_MERCHANT_MANAGER_TOKEN", `20002:${"B".repeat(35)}`);
  vi.stubEnv("TELEGRAM_STOREFRONT_MANAGER_WEBHOOK_SECRET", "S".repeat(43));
  vi.stubEnv("TELEGRAM_MERCHANT_MANAGER_WEBHOOK_SECRET", "M".repeat(43));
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
        username: config.username ?? (purpose === "storefront" ? "nokmelxyz_bot" : "nokmelnotif_bot"),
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
