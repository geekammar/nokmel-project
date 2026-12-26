import { afterEach, expect, test, vi } from "vitest";
import { allDiscoveryStoresEnabled, blocksConversationTransport, conversationsEnabled } from "../../src/modules/conversations/availability";
import { NextRequest } from "next/server";
import { proxy } from "../../src/proxy";
import { acceptsStagingTelegramDirectCandidate, allowsStagingManagedOwner, stagingManagedEnrollment } from "../../src/shared/staging-managed";
import { acquireDirectTelegramSlot, readTelegramWebhookBody } from "../../src/http/staging-telegram-direct";

const origin = "https://fixture.onrender.com";
const store = "12345678-1234-4123-8123-123456789abc";
const owner = "12345678-1234-4123-8123-123456789abd";
const sf = "a".repeat(43);
const merchant = "b".repeat(43);
const path = "/api/channels/managed/telegram/storefront/webhook";
const child = "/api/channels/telegram/" + store + "/webhook";
const notification = "/api/channels/notification/telegram/" + owner + "/webhook";
function configure() {
  for (const [key, val] of Object.entries({
    NODE_ENV: "production", NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true", NOKMEL_STAGING_BROWSER_ACCESS: "app-auth",
    RENDER_SERVICE_ID: "srv-fixture", NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID: "srv-fixture",
    NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: "srv-fixture", APP_ORIGIN: origin,
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: origin,
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true", TELEGRAM_MANAGED_BOTS_ENABLED: "true",
    NOKMEL_STAGING_TELEGRAM_INGRESS_MODE: "direct-test", NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED: "true",
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT: new Date(performance.timeOrigin - 1000).toISOString(),
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT: new Date(Date.now() + 60000).toISOString(),
    NOKMEL_STAGING_MANAGED_STORE_ID: store, NOKMEL_STAGING_MANAGED_OWNER_ID: owner,
    NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID: "111", NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID: "222",
    NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: sf, NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: merchant,
  })) vi.stubEnv(key, val);
  for (const key of ["NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID", "TELEGRAM_QUANTITY_WIDGET_ENABLED",
    "TELEGRAM_STOREFRONT_MANAGER_TOKEN", "TELEGRAM_MERCHANT_MANAGER_TOKEN"]) vi.stubEnv(key, undefined);
}
function request(p = path, secret = sf, method = "POST", overrides: Record<string, string> = {}, body = "{}") {
  return new NextRequest(origin + p, { method, headers: { host: "fixture.onrender.com", "x-forwarded-proto": "https",
    "content-type": "application/json", "x-telegram-bot-api-secret-token": secret, ...overrides },
    ...(method === "POST" ? {body} : {}) });
}
afterEach(() => vi.unstubAllEnvs());

test("purpose-specific manager admission and exact path/method/query/host; child only a candidate", () => {
  configure();
  expect(proxy(request()).headers.get("x-middleware-next")).toBe("1");
  expect(proxy(request(child)).headers.get("x-middleware-next")).toBe("1");
  expect(proxy(request(notification)).headers.get("x-middleware-next")).toBe("1");
  for (const r of [request(path, merchant), request(path, ""), request(path + "?a=1"), request(path, sf, "GET"),
    request(path, sf, "POST", {host: "other.onrender.com"}), request(path, sf, "POST", {"x-forwarded-proto": "http"}),
    request("/api/internal/notifications/run"), request("/api/channels/telegram/invalid/webhook")]) {
    expect(proxy(r).headers.get("x-middleware-next")).not.toBe("1");
  }
  expect(allowsStagingManagedOwner(store, owner)).toBe(true);
  expect(allowsStagingManagedOwner(owner, store)).toBe(false);
});
test.each([
  ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", undefined],
  ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", "2000-01-01"],
  ["NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "typo"],
  ["NOKMEL_STAGING_MANAGED_STORE_ID", undefined],
  ["NOKMEL_STAGING_MANAGED_OWNER_ID", undefined],
  ["NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true"],
  ["NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", "srv-wrong"],
  ["NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID", "srv-wrong"],
  ["NOKMEL_STAGING_MANAGED_BOTS_ENABLED", "false"],
  ["NOKMEL_DEPLOYMENT_ENV", "production"],
])("fails closed with %s=%s", (key, val) => {
  configure();
  vi.stubEnv(key, val);
  if (key === "NOKMEL_DEPLOYMENT_ENV") vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "false");
  expect(stagingManagedEnrollment()).toBeNull();
  expect(proxy(request()).headers.get("x-middleware-next")).not.toBe("1");
});
test("route rechecks candidate and applies bounded in-flight admission", () => {
  configure();
  expect(() => acquireDirectTelegramSlot(request(path, merchant))).toThrow();
  const releases = Array.from({length: 4}, () => acquireDirectTelegramSlot(request()));
  try {
    expect(() => acquireDirectTelegramSlot(request())).toThrow();
  } finally { releases.forEach(release => release()); }
  acquireDirectTelegramSlot(request())();
});
test("strict bounded body rejects malformed headers and oversized content", async () => {
  configure();
  expect((await readTelegramWebhookBody(request(), 2)).toString()).toBe("{}");
  await expect(readTelegramWebhookBody(request(path, sf, "POST", {"content-type": "text/plain"}), 2)).rejects.toThrow();
  await expect(readTelegramWebhookBody(request(path, sf, "POST", {"content-length": "abc"}), 2)).rejects.toThrow();
  await expect(readTelegramWebhookBody(request(path, sf, "POST", {}, "123"), 2)).rejects.toThrow();
});

function configureDiscovery() {
  configure();
  const app = "https://nokmel-rnd02c-staging.onrender.com";
  for (const key of ["RENDER_SERVICE_ID", "NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", "NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID"])
    vi.stubEnv(key, "srv-dcj6akuc6qcc73af6skg");
  vi.stubEnv("APP_ORIGIN", app);
  vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN", app);
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "discovery");
  for (const key of ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT",
    "NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", "NOKMEL_STAGING_MANAGED_STORE_ID", "NOKMEL_STAGING_MANAGED_OWNER_ID",
    "NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID", "NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID",
    "NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID", "NOKMEL_STAGING_TELEGRAM_EDGE_SECRET"]) vi.stubEnv(key, undefined);
}
test("discovery admits multiple store candidates, not arbitrary manager requests", () => {
  configureDiscovery();
  expect(stagingManagedEnrollment()?.mode).toBe("discovery");
  expect(allowsStagingManagedOwner(store, owner)).toBe(true);
  expect(allowsStagingManagedOwner(owner, store)).toBe(true);
  expect(acceptsStagingTelegramDirectCandidate(path, "POST", "", sf)).toBe(true);
  expect(acceptsStagingTelegramDirectCandidate(path, "POST", "", merchant)).toBe(false);
  expect(acceptsStagingTelegramDirectCandidate(path, "GET", "", sf)).toBe(false);
  expect(acceptsStagingTelegramDirectCandidate(path, "POST", "?x=1", sf)).toBe(false);
});
test.each([
  ["NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID", "123"],
  ["NOKMEL_STAGING_CONTROLLED_COD_PERMIT_ID", "fixture"],
  ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", "false"],
  ["NOKMEL_STAGING_MANAGED_BOTS_ENABLED", "false"],
  ["RENDER_SERVICE_ID", "srv-elsewhere"],
  ["NOKMEL_DEPLOYMENT_ENV", "production"],
])("discovery denies invalid environment %s", (key, value) => {
  configureDiscovery();
  vi.stubEnv(key, value);
  expect(stagingManagedEnrollment()).toBeNull();
  expect(acceptsStagingTelegramDirectCandidate(path, "POST", "", sf)).toBe(false);
});


test("discovery manager setup uses the existing direct ingress probes", async () => {
  configureDiscovery();
  const { stageRegistrationDecision, registrationIngressProbes } = await import("../../src/shared/staging-telegram-registration");
  const scope = stagingManagedEnrollment();
  expect(stageRegistrationDecision(scope)).toEqual({ allowed: true, mode: "discovery" });
  expect(registrationIngressProbes(scope, {purpose:"storefront", origin:process.env.APP_ORIGIN!, secret:sf})
    .map(p => [p.name, p.expectStatus, p.edgeProof])).toEqual([
    ["wrong-secret-hidden",404,null], ["missing-secret-hidden",404,null], ["valid-secret-admitted",200,null],
  ]);
});

test("Discovery conversations are self-serve for both stores; legacy pilot flags are not required", () => {
  configureDiscovery();
  vi.stubEnv("CONVERSATIONS_ENABLED", "false");
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", "");
  expect(allDiscoveryStoresEnabled()).toBe(true);
  expect(blocksConversationTransport()).toBe(false);
  expect(conversationsEnabled(store)).toBe(true);
  expect(conversationsEnabled(owner)).toBe(true);
  expect(conversationsEnabled("invalid")).toBe(false);
});
test.each([
  ["NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "direct-test"],
  ["NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true"],
  ["NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID", store],
  ["RENDER_SERVICE_ID", "srv-other"],
  ["NOKMEL_STAGING_MANAGED_BOTS_ENABLED", "false"],
  ["TELEGRAM_MANAGED_BOTS_ENABLED", "false"],
  ["NOKMEL_STAGING_MANAGED_STORE_ID", store],
])("Conversation transport rejects non-Discovery Stage configuration: %s", (key, value) => {
  configureDiscovery();
  vi.stubEnv("CONVERSATIONS_ENABLED", "false");
  vi.stubEnv("CONVERSATIONS_PILOT_STORE_IDS", "");
  vi.stubEnv(key, value);
  expect(allDiscoveryStoresEnabled()).toBe(false);
  expect(blocksConversationTransport()).toBe(true);
  expect(conversationsEnabled(store)).toBe(false);
});
