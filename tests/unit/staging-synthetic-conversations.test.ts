import { afterEach, describe, expect, it, vi } from "vitest";
import { conversationsEnabled, conversationPilotStores, allPreviewStoresEnabled } from "../../src/modules/conversations/availability";
import { createTelegramManagerProvider, createTelegramProvider } from "../../src/modules/channels/telegram-api";
import { isSyntheticStagingConversation } from "../../src/shared/staging-conversations";
import { evaluateStagingAccess } from "../../src/http/staging-access";

const fixture = "1523666a-1d79-4d3b-93a2-d47bc7c394c6";
const other = "f56712b8-b25b-442e-a047-ec884a84c59e";
const testToken = `100000000:${"a".repeat(35)}`;
const defaults = {
  NOKMEL_DEPLOYMENT_ENV: "staging",
  NOKMEL_STAGING_ACCESS_ENABLED: "true",
  NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS: "true",
  NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID: fixture,
  CONVERSATIONS_ENABLED: "true",
  CONVERSATIONS_PILOT_STORE_IDS: fixture,
} as const;

function configure(overrides: Partial<Record<keyof typeof defaults, string | undefined>> = {}) {
  for (const [key, value] of Object.entries({ ...defaults, ...overrides })) vi.stubEnv(key, value);
  vi.stubEnv("VERCEL_ENV", undefined);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("one protected Staging fixture", () => {
  it("enables only the exact fixture without weakening Basic webhook or scheduler denies", () => {
    configure({ CONVERSATIONS_PILOT_STORE_IDS: fixture.toUpperCase() });
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("APP_ORIGIN", "https://fixture.example.test");
    vi.stubEnv("NOKMEL_STAGING_ACCESS_USERNAME", "fixture-user");
    vi.stubEnv("NOKMEL_STAGING_ACCESS_PASSWORD", "x".repeat(43));
    const authorization = `Basic ${Buffer.from(`fixture-user:${"x".repeat(43)}`).toString("base64")}`;
    expect(conversationPilotStores()).toEqual([fixture]);
    expect(conversationsEnabled(fixture)).toBe(true);
    expect(isSyntheticStagingConversation(fixture)).toBe(true);
    expect(conversationsEnabled(other)).toBe(false);
    expect(evaluateStagingAccess("/en/app", authorization, "https").allowed).toBe(true);
    expect(evaluateStagingAccess("/en/app", undefined, "https").allowed).toBe(false);
    for (const path of ["/api/channels/telegram/fixture/webhook", "/api/internal/notifications/scheduler"]) {
      expect(evaluateStagingAccess(path, authorization, "https")).toMatchObject({
        allowed: false, reason: "integration_disabled",
      });
    }
  });

  it.each([
    { NOKMEL_DEPLOYMENT_ENV: "production" },
    { NOKMEL_DEPLOYMENT_ENV: undefined },
    { NOKMEL_STAGING_ACCESS_ENABLED: "false" },
    { NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS: undefined },
    { NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID: undefined },
    { CONVERSATIONS_ENABLED: "false" },
    { CONVERSATIONS_PILOT_STORE_IDS: "*" },
    { CONVERSATIONS_PILOT_STORE_IDS: other },
    { CONVERSATIONS_PILOT_STORE_IDS: `${fixture},${other}` },
    { CONVERSATIONS_PILOT_STORE_IDS: `${fixture},${fixture}` },
    { CONVERSATIONS_PILOT_STORE_IDS: `${fixture},invalid` },
  ])("fails closed for ambiguous, absent or wrong config %j", (override) => {
    configure(override);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(conversationPilotStores()).toEqual([]);
    expect(conversationsEnabled(fixture)).toBe(false);
    expect(conversationsEnabled(other)).toBe(false);
    expect(allPreviewStoresEnabled()).toBe(false);
  });

  it("preserves the existing ordinary live pilot outside synthetic Staging", () => {
    configure({
      NOKMEL_DEPLOYMENT_ENV: "production",
      NOKMEL_STAGING_ACCESS_ENABLED: "false",
      NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS: undefined,
      NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID: undefined,
    });
    expect(conversationsEnabled(fixture)).toBe(true);
    expect(isSyntheticStagingConversation(fixture)).toBe(false);
    expect(conversationsEnabled(other)).toBe(false);
  });
});

describe("real Telegram network boundary", () => {
  it.each(["true", "false"])("blocks both provider families before fetch for incomplete or retained synthetic config (switch %s)", async (enabled) => {
    configure({
      NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS: enabled,
      NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID: enabled === "true" ? undefined : fixture,
    });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const provider = createTelegramProvider();
    const manager = createTelegramManagerProvider();
    await expect(provider.getMe({ token: testToken })).rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(provider.sendMessage({ token: testToken, chatId: "12345", text: "fixture" }))
      .rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(provider.setWebhook({ token: testToken, url: "https://fixture.example.test", secretToken: "fixture" }))
      .rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(provider.sendPhoto!({
      token: testToken, chatId: "12345", caption: "Synthetic fixture", photoUrl: "https://fixture.example.test/photo",
      photo: new Blob(["synthetic"], { type: "image/png" }),
    })).rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(provider.downloadFile!({ token: testToken, fileId: "synthetic-proof" }))
      .rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(manager.setManagerWebhook({ token: testToken, url: "https://fixture.example.test", secretToken: "fixture" }))
      .rejects.toMatchObject({ code: "provider_unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { NOKMEL_DEPLOYMENT_ENV: "production" },
    { NOKMEL_DEPLOYMENT_ENV: undefined },
    { NOKMEL_STAGING_ACCESS_ENABLED: "false" },
  ])("retained synthetic settings deny physical Telegram despite deployment mismatch %j", async (override) => {
    configure(override);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(createTelegramProvider().sendMessage({ token: testToken, chatId: "12345", text: "fixture" }))
      .rejects.toMatchObject({ code: "provider_unavailable" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps normal production provider behavior with an in-memory transport", async () => {
    configure({
      NOKMEL_DEPLOYMENT_ENV: "production",
      NOKMEL_STAGING_ACCESS_ENABLED: "false",
      NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS: undefined,
      NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID: undefined,
    });
    const fetch = vi.fn().mockResolvedValue(Response.json({ ok: true, result: { message_id: 2 } }));
    vi.stubGlobal("fetch", fetch);
    await expect(createTelegramProvider().sendMessage({ token: testToken, chatId: "12345", text: "fixture" }))
      .resolves.toEqual({ messageId: 2 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
