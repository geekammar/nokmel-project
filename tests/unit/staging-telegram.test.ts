import { afterEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { evaluateStagingAccess } from "../../src/http/staging-access";
import { proxy } from "../../src/proxy";
import {
  isStagingTelegramPrivateUser, isStagingTelegramProviderCall, isStagingTelegramWebhookBot, stagingTelegramPilot, STAGING_TELEGRAM_EDGE_HEADER, usesHostedStagingTelegramBoundary,
} from "../../src/shared/staging-telegram";
import { createTelegramProvider } from "../../src/modules/channels/telegram-api";
import { conversationsEnabled } from "../../src/modules/conversations/availability";
import { preflightStagingManualTelegramBot } from "../../src/modules/channels/staging-telegram-preflight";

const storeId = "12345678-1234-4234-8234-123456789012";
const wrongStore = "abcdefab-1234-4234-8234-123456789012";
const edgeKey = "b".repeat(43);
const password = "A".repeat(43);
const basic = `Basic ${Buffer.from(`prelaunch:${password}`).toString("base64")}`;
const storefront = "/api/channels/telegram/12345678-1234-4234-8234-123456789001/webhook";
const merchant = "/api/channels/notification/telegram/12345678-1234-4234-8234-123456789002/webhook";
const scoped = "/api/stores/" + storeId + "/channel/telegram/link";
function configure() {
  Object.entries({
    NODE_ENV: "production",
    APP_ORIGIN: "https://staging.example.test",
    NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true",
    NOKMEL_STAGING_ACCESS_USERNAME: "prelaunch",
    NOKMEL_STAGING_ACCESS_PASSWORD: password,
    RENDER_SERVICE_ID: "srv-example",
    NOKMEL_STAGING_TELEGRAM_PILOT: "true",
    NOKMEL_STAGING_TELEGRAM_PILOT_SERVICE_ID: "srv-example",
    NOKMEL_STAGING_TELEGRAM_PILOT_STORE_ID: storeId,
    NOKMEL_STAGING_TELEGRAM_PILOT_STOREFRONT_BOT_ID: "101",
    NOKMEL_STAGING_TELEGRAM_PILOT_MERCHANT_BOT_ID: "102",
    NOKMEL_STAGING_TELEGRAM_PILOT_BUYER_ID: "103",
    NOKMEL_STAGING_TELEGRAM_PILOT_MERCHANT_ID: "104",
    NOKMEL_STAGING_TELEGRAM_PILOT_EDGE_KEY: edgeKey,
    CHANNEL_SECRET_KEY: Buffer.alloc(32, 65).toString("base64url"),
    TELEGRAM_WEBHOOK_ORIGIN: "https://ingress.example.test",
    TELEGRAM_LINKING_APPROVED: "true",
    TELEGRAM_NOTIFICATION_BOT_APPROVED: "true",
    TELEGRAM_MANAGED_BOTS_ENABLED: "false",
    TELEGRAM_DIRECT_CREATION_ENABLED: "false",
    TELEGRAM_RICH_STOREFRONT_ENABLED: "false",
    TELEGRAM_QUANTITY_WIDGET_ENABLED: "false",
    NOTIFICATION_SCHEDULER_APPROVED: "false",
    CONVERSATIONS_ENABLED: "true",
    CONVERSATIONS_PILOT_STORE_IDS: storeId,
  }).forEach(([key, value]) => vi.stubEnv(key, value));
  vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "false");
  vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID", undefined);
  vi.stubEnv("TELEGRAM_STOREFRONT_MANAGER_TOKEN", undefined);
  vi.stubEnv("TELEGRAM_MERCHANT_MANAGER_TOKEN", undefined);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("protected Staging Telegram pilot", () => {
  test.each([storefront, merchant])("permits only edge-authenticated POST to %s", (path) => {
    configure();
    expect(evaluateStagingAccess(path, null, "https", { method: "POST", query: "", proof: edgeKey }).reason).toBe("telegram_edge");
    expect(evaluateStagingAccess(path, basic, "https").reason).toBe("integration_disabled");
    expect(evaluateStagingAccess(path, basic, "https", { method: "GET", query: "", proof: edgeKey }).reason).toBe("integration_disabled");
    expect(evaluateStagingAccess(path, null, "https", { method: "POST", query: "?v=1", proof: edgeKey }).reason).toBe("integration_disabled");
    expect(evaluateStagingAccess(path, null, "https", { method: "POST", query: "", proof: "c".repeat(43) }).reason).toBe("integration_disabled");
  });

  test("there is no dashboard protection exception or global job exception", () => {
    configure();
    const request = { method: "POST", query: "", proof: edgeKey };
    expect(evaluateStagingAccess("/ar/login", null, "https", request).reason).toBe("unauthorized");
    expect(evaluateStagingAccess(scoped, null, "https", request).reason).toBe("unauthorized");
    expect(evaluateStagingAccess(scoped, basic, "https", request).reason).toBe("authorized");
    expect(evaluateStagingAccess(scoped.replace(storeId, wrongStore), basic, "https", request).reason).toBe("integration_disabled");
    expect(evaluateStagingAccess("/api/internal/notifications/scheduler", basic, "https", request).reason).toBe("integration_disabled");
    expect(evaluateStagingAccess("/api/channels/managed/telegram/merchant/webhook", basic, "https", request).reason).toBe("integration_disabled");
  });

  test.each([
    ["NOKMEL_STAGING_TELEGRAM_PILOT", "false"],
    ["NOKMEL_STAGING_TELEGRAM_PILOT_SERVICE_ID", "srv-wrong"],
    ["NOKMEL_STAGING_TELEGRAM_PILOT_MERCHANT_BOT_ID", "101"],
    ["NOKMEL_STAGING_TELEGRAM_PILOT_MERCHANT_ID", "103"],
    ["CONVERSATIONS_PILOT_STORE_IDS", "*"],
    ["CONVERSATIONS_PILOT_STORE_IDS", storeId + "," + wrongStore],
    ["NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID", storeId],
    ["TELEGRAM_WEBHOOK_ORIGIN", "https://staging.example.test"],
    ["TELEGRAM_MANAGED_BOTS_ENABLED", "true"],
    ["NOTIFICATION_SCHEDULER_APPROVED", "true"],
  ])("fails closed with %s=%s", (key, value) => {
    configure();
    vi.stubEnv(key, value);
    expect(stagingTelegramPilot()).toBeNull();
    expect(evaluateStagingAccess(storefront, basic, "https", { method: "POST", query: "", proof: edgeKey }).reason).toBe("integration_disabled");
  });

  test("test-only rollout label is not a hosted boundary, but an actual mismarked Render still denies", () => {
    configure();
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("RENDER_SERVICE_ID", undefined);
    vi.stubEnv("RENDER", undefined);
    expect(usesHostedStagingTelegramBoundary()).toBe(false);
    expect(stagingTelegramPilot()).toBeNull();
    vi.stubEnv("RENDER", "true");
    expect(usesHostedStagingTelegramBoundary()).toBe(true);
    expect(stagingTelegramPilot()).toBeNull();
    expect(evaluateStagingAccess(storefront, basic, "https", { method: "POST", query: "", proof: edgeKey }).reason).toBe("misconfigured");
  });

  test("binds both bot purposes and private actors", () => {
    configure();
    expect(isStagingTelegramWebhookBot("storefront", storeId, "101")).toBe(true);
    expect(isStagingTelegramWebhookBot("storefront", wrongStore, "101")).toBe(false);
    expect(isStagingTelegramWebhookBot("merchant", storeId, "101")).toBe(false);
    expect(isStagingTelegramPrivateUser("storefront", true, "103")).toBe(false);
    expect(isStagingTelegramPrivateUser("storefront", false, "103")).toBe(true);
    expect(isStagingTelegramPrivateUser("merchant", false, "103")).toBe(false);
    expect(isStagingTelegramPrivateUser("merchant", false, "104")).toBe(true);
  });

  test("enables durable conversations for one store, never a second", () => {
    configure();
    expect(conversationsEnabled(storeId)).toBe(true);
    expect(conversationsEnabled(wrongStore)).toBe(false);
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_PILOT", "false");
    expect(conversationsEnabled(storeId)).toBe(false);
  });

  test("provider may transmit only the approved role, synthetic chat and matching webhook ingress", async () => {
    configure();
    const fakeToken = "101:" + "x".repeat(35);
    const notificationToken = "102:" + "x".repeat(35);
    const noNetwork = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, result: { message_id: 123 } })));
    vi.stubGlobal("fetch", noNetwork);
    const provider = createTelegramProvider();

    await expect(provider.sendMessage({ token: notificationToken, chatId: "103", text: "sample" })).rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(provider.sendMessage({ token: fakeToken, chatId: "666", text: "sample" })).rejects.toMatchObject({ code: "provider_unavailable" });
    await expect(provider.downloadFile({ token: fakeToken, fileId: "fake" })).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(noNetwork).not.toHaveBeenCalled();
    await expect(provider.sendMessage({ token: fakeToken, chatId: "103", text: "sample" })).resolves.toEqual({ messageId: 123 });
    expect(noNetwork).toHaveBeenCalledTimes(1);

    const payload = { url: "https://ingress.example.test" + storefront, allowed_updates: ["message", "callback_query"], drop_pending_updates: false };
    expect(isStagingTelegramProviderCall(fakeToken, "setWebhook", payload)).toBe(true);
    expect(isStagingTelegramProviderCall(notificationToken, "setWebhook", payload)).toBe(false);
    expect(isStagingTelegramProviderCall(fakeToken, "setWebhook", { ...payload, url: "https://staging.example.test" + storefront })).toBe(false);
    expect(isStagingTelegramProviderCall(fakeToken, "setWebhook", { ...payload, drop_pending_updates: true })).toBe(false);
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_PILOT", "false");
    expect(isStagingTelegramProviderCall(fakeToken, "getMe", {})).toBe(false);
  });

  test("real proxy leaves direct and wrong-host requests denied and scrubs internal auth", () => {
    configure();
    const request = (host: string, proof?: string) => new NextRequest("https://" + host + storefront, {
      method: "POST", headers: {
        host, "x-forwarded-proto": "https", authorization: basic,
        ...(proof ? { [STAGING_TELEGRAM_EDGE_HEADER]: proof } : {}),
      },
    });
    expect(proxy(request("staging.example.test")).status).toBe(404);
    expect(proxy(request("other.example.test", edgeKey)).status).toBe(403);
    const response = proxy(request("staging.example.test", edgeKey));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("x-middleware-request-authorization")).toBeNull();
    expect(response.headers.get("x-middleware-request-" + STAGING_TELEGRAM_EDGE_HEADER)).toBeNull();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  test("pinned app-auth and separately verified Telegram ingress remain independent", () => {
    configure();
    const host = "staging.example.onrender.com";
    const origin = "https://" + host;
    vi.stubEnv("APP_ORIGIN", origin);
    vi.stubEnv("NOKMEL_STAGING_BROWSER_ACCESS", "app-auth");
    vi.stubEnv("NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", "srv-example");
    vi.stubEnv("NOKMEL_STAGING_ACCESS_USERNAME", undefined);
    vi.stubEnv("NOKMEL_STAGING_ACCESS_PASSWORD", undefined);

    const request = (path: string, method = "GET", proof?: string) => new NextRequest(origin + path, {
      method, headers: { host, "x-forwarded-proto": "https", ...(proof ? { [STAGING_TELEGRAM_EDGE_HEADER]: proof } : {}) },
    });
    expect(evaluateStagingAccess("/ar/admin", null, "https").reason).toBe("app_auth");
    expect(evaluateStagingAccess("/ar/app", null, "https").reason).toBe("app_auth");
    expect(proxy(request("/ar/login")).headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(proxy(request("/ar/admin")).headers.get("www-authenticate")).toBeNull();
    expect(proxy(request("/ar/admin")).headers.get("cache-control")).toContain("no-store");
    expect(proxy(request(storefront, "POST")).status).toBe(404);
    expect(proxy(request("/api/internal/notifications/scheduler", "POST", edgeKey)).status).toBe(404);
    expect(proxy(request(scoped.replace(storeId, wrongStore), "POST", edgeKey)).status).toBe(404);
    const edge = proxy(request(merchant, "POST", edgeKey));
    expect(edge.headers.get("x-middleware-next")).toBe("1");
    expect(edge.headers.get("x-middleware-request-" + STAGING_TELEGRAM_EDGE_HEADER)).toBeNull();
    expect(edge.headers.get("set-cookie")).toBeNull();
    expect(edge.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_PILOT", "false");
    expect(proxy(request(merchant, "POST", edgeKey)).status).toBe(404);
    expect(evaluateStagingAccess("/ar/app", null, "https").reason).toBe("app_auth");

    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_PILOT", "true");
    vi.stubEnv("NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", "srv-other");
    expect(proxy(request(merchant, "POST", edgeKey)).status).toBe(503);
    expect(proxy(request("/ar/login")).status).toBe(503);
  });

  test("checks token purpose, owner and empty provider webhook before link reservation", async () => {
    configure();
    const getMe = vi.fn().mockResolvedValue({ id: "101", username: "testonly" });
    const getWebhookUrl = vi.fn().mockResolvedValue("");
    const input = {
      role: "storefront" as const, storeId, owner: true, token: "101:test-only",
      provider: { getMe, getWebhookUrl }, existingConfigRecovery: false,
    };
    await expect(preflightStagingManualTelegramBot({ ...input, token: "102:test-only" })).rejects.toMatchObject({ code: "not_found" });
    await expect(preflightStagingManualTelegramBot({ ...input, owner: false })).rejects.toMatchObject({ code: "forbidden" });
    expect(getMe).not.toHaveBeenCalled();
    await expect(preflightStagingManualTelegramBot(input)).resolves.toBe(true);

    getMe.mockResolvedValueOnce({ id: "102", username: "testonly" });
    await expect(preflightStagingManualTelegramBot(input)).rejects.toMatchObject({ code: "channel_provider_error" });
    getWebhookUrl.mockResolvedValueOnce("https://ingress.example.test" + storefront);
    await expect(preflightStagingManualTelegramBot(input)).rejects.toMatchObject({ code: "channel_webhook_conflict" });
  });
});
