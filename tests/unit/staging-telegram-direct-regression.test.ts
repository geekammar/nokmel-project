import { afterEach, describe, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "../../src/proxy";
import { evaluateStagingAccess } from "../../src/http/staging-access";
import { acquireDirectTelegramSlot, readTelegramWebhookBody } from "../../src/http/staging-telegram-direct";
import { evaluateTelegramDirectPreflight } from "../../src/shared/telegram-direct-preflight";
import {
  acceptsStagingTelegramDirectCandidate, acceptsStagingTelegramEdge, allowsStagingManagedOwner,
  requestsDirectStagingTelegram, stagingManagedEnrollment, stagingTelegramIngressMode,
} from "../../src/shared/staging-managed";
import { managedBotsEnabled } from "../../src/modules/channels/managed-bot-config";
import { registrationIngressProbes, stageRegistrationDecision } from "../../src/shared/staging-telegram-registration";

const origin = "https://nokmel-rnd02c-staging.onrender.com";
const relayOrigin = "https://isolated-relay.example.test";
const store = "12345678-1234-4123-8123-123456789abc";
const owner = "12345678-1234-4123-8123-123456789abd";
const sf = "s".repeat(43);
const merchant = "m".repeat(43);
const edge = "e".repeat(48);
const managerPath = "/api/channels/managed/telegram/storefront/webhook";
const childPath = "/api/channels/telegram/" + store + "/webhook";
const notificationPath = "/api/channels/notification/telegram/" + owner + "/webhook";

const shared = {
  NODE_ENV: "production", NOKMEL_DEPLOYMENT_ENV: "staging",
  NOKMEL_STAGING_ACCESS_ENABLED: "true", NOKMEL_STAGING_BROWSER_ACCESS: "app-auth",
  RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg", NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg",
  NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: "srv-dcj6akuc6qcc73af6skg", APP_ORIGIN: origin,
  NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true", TELEGRAM_MANAGED_BOTS_ENABLED: "true",
  NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID: "111", NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID: "222",
  NOKMEL_STAGING_STOREFRONT_MANAGER_USERNAME: "nokmelxyz_bot",
  NOKMEL_STAGING_MERCHANT_MANAGER_USERNAME: "nokmelnotif_bot",
  NOKMEL_STAGING_STOREFRONT_MANAGER_TOKEN: `9140192605:${"A".repeat(35)}`,
  NOKMEL_STAGING_MERCHANT_MANAGER_TOKEN: `9114498103:${"B".repeat(35)}`,
  NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET: sf,
  NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET: merchant,
  CHANNEL_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
} as const;

const clearedDirect = {
  NOKMEL_STAGING_TELEGRAM_INGRESS_MODE: undefined,
  NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED: undefined,
  NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT: undefined,
  NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT: undefined,
} as const;

const clearedRelay = {
  NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: undefined,
  NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: undefined,
  NOKMEL_STAGING_MANAGED_STORE_ID: undefined,
  NOKMEL_STAGING_MANAGED_OWNER_ID: undefined,
} as const;

function stub(env: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}

function configureDirect(expiresInMs = 60_000) {
  stub({ ...shared, ...clearedRelay,
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: origin,
    NOKMEL_STAGING_TELEGRAM_INGRESS_MODE: "direct-test",
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED: "true",
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT: new Date(performance.timeOrigin - 1000).toISOString(),
    NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT: new Date(Date.now() + expiresInMs).toISOString(),
    NOKMEL_STAGING_MANAGED_STORE_ID: store,
    NOKMEL_STAGING_MANAGED_OWNER_ID: owner,
  });
  for (const key of ["NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID",
    "TELEGRAM_QUANTITY_WIDGET_ENABLED", "TELEGRAM_STOREFRONT_MANAGER_TOKEN", "TELEGRAM_MERCHANT_MANAGER_TOKEN"]) {
    vi.stubEnv(key, undefined);
  }
}

function configureRelay() {
  stub({ ...shared, ...clearedDirect,
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: relayOrigin,
    NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: edge,
  });
  for (const key of ["NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "NOKMEL_STAGING_SYNTHETIC_CONVERSATION_STORE_ID",
    "TELEGRAM_QUANTITY_WIDGET_ENABLED", "TELEGRAM_STOREFRONT_MANAGER_TOKEN", "TELEGRAM_MERCHANT_MANAGER_TOKEN",
    "NOKMEL_STAGING_MANAGED_STORE_ID", "NOKMEL_STAGING_MANAGED_OWNER_ID"]) {
    vi.stubEnv(key, undefined);
  }
}

function request(
  p = managerPath,
  secret: string | null = sf,
  method = "POST",
  overrides: Record<string, string> = {},
  body = "{}",
) {
  return new NextRequest(origin + p, {
    method,
    headers: {
      host: "nokmel-rnd02c-staging.onrender.com", "x-forwarded-proto": "https",
      "content-type": "application/json",
      ...(secret !== null ? { "x-telegram-bot-api-secret-token": secret } : {}),
      ...overrides,
    },
    ...(method === "POST" ? { body } : {}),
  });
}

function admitted(response: Response) {
  return response.headers.get("x-middleware-next") === "1";
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("default relay compatibility", () => {
  test("relay mode resolves with the edge proof boundary and registration planning unchanged", () => {
    configureRelay();
    expect(stagingTelegramIngressMode()).toBe("relay");
    const scope = stagingManagedEnrollment();
    expect(scope).not.toBeNull();
    expect(scope?.mode).toBe("relay");
    expect(scope?.origin).toBe(relayOrigin);
    expect(acceptsStagingTelegramEdge(managerPath, "POST", "", edge)).toBe(true);
    expect(acceptsStagingTelegramEdge(managerPath, "POST", "", "w".repeat(48))).toBe(false);
    expect(acceptsStagingTelegramEdge(managerPath, "GET", "", edge)).toBe(false);
    expect(stageRegistrationDecision(scope)).toEqual({ allowed: true, mode: "relay" });
    const probes = registrationIngressProbes(scope, { purpose: "storefront", origin: relayOrigin, secret: sf });
    expect(probes.map((probe) => [probe.name, probe.expectStatus])).toEqual([
      ["wrong-secret-rejected", 401],
      ["valid-proof-admitted", 200],
      ["public-edge-rejects-operator", 403],
      ["direct-access-without-proof", 404],
    ]);
  });

  test("relay proxy admission requires the edge proof and unchanged bounded body reading", async () => {
    configureRelay();
    expect(admitted(proxy(request(managerPath, sf, "POST", { "x-nokmel-staging-telegram-edge": edge })))).toBe(true);
    expect(admitted(proxy(request(managerPath, sf)))).toBe(false);
    expect(admitted(proxy(request(managerPath, sf, "POST", { "x-nokmel-staging-telegram-edge": "z".repeat(48) })))).toBe(false);
    // Relay mode never applies the strict direct-only body policy.
    expect(admitted(proxy(request(childPath, "c".repeat(43), "POST", { "x-nokmel-staging-telegram-edge": edge })))).toBe(true);
    const slot = acquireDirectTelegramSlot(request(managerPath, sf, "POST", { "x-nokmel-staging-telegram-edge": edge }));
    expect(() => slot()).not.toThrow();
    const lenient = new NextRequest(origin + managerPath, {
      method: "POST",
      headers: { host: "nokmel-rnd02c-staging.onrender.com", "x-forwarded-proto": "https", "content-type": "text/plain" },
      body: "relay-body",
    });
    expect((await readTelegramWebhookBody(lenient, 64)).toString()).toBe("relay-body");
  });

  test("a missing edge secret keeps relay registration refused", () => {
    configureRelay();
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_EDGE_SECRET", undefined);
    expect(stagingManagedEnrollment()).toBeNull();
    expect(stageRegistrationDecision(null).allowed).toBe(false);
  });
});

describe("production denial of the direct-test exception", () => {
  test("a direct-armed production runtime denies integration routes as misconfigured", () => {
    configureDirect();
    vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
    vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "false");
    expect(stagingTelegramIngressMode()).toBeNull();
    expect(stagingManagedEnrollment()).toBeNull();
    const decision = evaluateStagingAccess(managerPath, null, "https",
      { method: "POST", search: "", proof: null, telegramSecret: sf }, "POST");
    expect(decision).toMatchObject({ required: true, allowed: false, reason: "misconfigured" });
    expect(admitted(proxy(request()))).toBe(false);
    expect(proxy(request()).status).toBe(503);
    // Non-integration production routes are unaffected by stray direct vars.
    expect(evaluateStagingAccess("/ar/app/stores", null, "https", undefined, "GET").reason).toBe("disabled");
  });

  test("a clean production runtime keeps integration routes disabled-by-policy without the exception", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
    vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "false");
    expect(requestsDirectStagingTelegram()).toBe(false);
    expect(evaluateStagingAccess(managerPath, null, "https",
      { method: "POST", search: "", proof: null, telegramSecret: sf }, "POST").reason).toBe("disabled");
  });
});

describe("missing, malformed or expired configuration", () => {
  test.each([
    ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", undefined],
    ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", "false"],
    ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", ""],
    ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", undefined],
    ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", "2000-01-01"],
    ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", "not-a-date"],
    ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", new Date(Date.now() - 60_000).toISOString()],
    ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", new Date(Date.now() + 5 * 3_600_000).toISOString()],
    ["NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", undefined],
    ["NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "typo"],
    ["NOKMEL_STAGING_MANAGED_STORE_ID", undefined],
    ["NOKMEL_STAGING_MANAGED_OWNER_ID", undefined],
    ["NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true"],
    ["NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", "srv-wrong"],
    ["NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID", "srv-wrong"],
    ["NOKMEL_STAGING_MANAGED_BOTS_ENABLED", "false"],
    ["NOKMEL_DEPLOYMENT_ENV", "production"],
  ])("fails closed with %s=%s", (key, value) => {
    configureDirect();
    vi.stubEnv(key, value);
    if (key === "NOKMEL_DEPLOYMENT_ENV") vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "false");
    expect(stagingManagedEnrollment()).toBeNull();
    expect(admitted(proxy(request()))).toBe(false);
  });

  test("invalid approval, expiry or mode values never resolve a direct ingress mode", () => {
    for (const [key, value] of [
      ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", "false"],
      ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", "not-a-date"],
      ["NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", new Date(Date.now() - 60_000).toISOString()],
      ["NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "typo"],
      ["NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", undefined],
    ] as const) {
      configureDirect();
      vi.stubEnv(key, value);
      expect(stagingTelegramIngressMode()).toBeNull();
    }
  });

  test("admission-level managed flag disables the candidate without touching the scope", () => {
    configureDirect();
    vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED", "false");
    expect(stagingTelegramIngressMode()).toBe("direct-test");
    expect(acceptsStagingTelegramDirectCandidate(managerPath, "POST", "", sf)).toBe(false);
    expect(managedBotsEnabled()).toBe(false);
    expect(admitted(proxy(request()))).toBe(false);
  });

  test("a defined but non-true approval flag arms the direct exception and denies both modes", () => {
    configureDirect();
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", "false");
    expect(requestsDirectStagingTelegram()).toBe(true);
    expect(stagingTelegramIngressMode()).toBeNull();
    expect(stagingManagedEnrollment()).toBeNull();
    expect(managedBotsEnabled()).toBe(false);
  });

  test("manager secrets missing or identical disable direct manager admission", () => {
    configureDirect();
    expect(acceptsStagingTelegramDirectCandidate(managerPath, "POST", "", sf)).toBe(true);
    vi.stubEnv("NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET", undefined);
    expect(acceptsStagingTelegramDirectCandidate(managerPath, "POST", "", sf)).toBe(false);
    vi.stubEnv("NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET", sf);
    vi.stubEnv("NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET", sf);
    expect(acceptsStagingTelegramDirectCandidate(managerPath, "POST", "", sf)).toBe(false);
    expect(admitted(proxy(request()))).toBe(false);
  });
});

describe("wrong manager secrets and cross-purpose secrets", () => {
  test("purpose-bound secrets are verified and the sibling purpose is always rejected", () => {
    configureDirect();
    const merchantPath = "/api/channels/managed/telegram/merchant/webhook";
    expect(admitted(proxy(request(managerPath, sf)))).toBe(true);
    expect(admitted(proxy(request(merchantPath, merchant)))).toBe(true);
    for (const r of [
      request(managerPath, merchant),
      request(merchantPath, sf),
      request(managerPath, "z".repeat(43)),
      request(managerPath, "z".repeat(42)),
      request(managerPath, `z${"!".repeat(42)}`),
      request(managerPath, null),
      request(managerPath, sf, "GET"),
      request(managerPath + "?probe=1", sf),
    ]) {
      expect(admitted(proxy(r))).toBe(false);
    }
  });
});

describe("child webhook admission and database enrollment requirements", () => {
  test("child paths are admission candidates only with a well-formed secret and exact route shape", () => {
    configureDirect();
    expect(admitted(proxy(request(childPath, "c".repeat(43))))).toBe(true);
    expect(admitted(proxy(request(notificationPath, "c".repeat(43))))).toBe(true);
    expect(admitted(proxy(request("/api/channels/telegram/invalid/webhook", "c".repeat(43))))).toBe(false);
    expect(admitted(proxy(request(childPath, "c".repeat(42))))).toBe(false);
    expect(admitted(proxy(request(childPath, null)))).toBe(false);
    expect(admitted(proxy(request(childPath, "c".repeat(43), "GET")))).toBe(false);
  });

  test("direct mode pins the single store/owner scope for the managed owner filter", () => {
    configureDirect();
    expect(allowsStagingManagedOwner(store, owner)).toBe(true);
    expect(allowsStagingManagedOwner(owner, store)).toBe(false);
    expect(allowsStagingManagedOwner(store, "12345678-1234-4123-8123-123456789abe")).toBe(false);
  });
});

describe("synthetic-mode isolation", () => {
  test("synthetic conversation mode blocks direct-test and relay transport", () => {
    configureDirect();
    vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true");
    expect(stagingManagedEnrollment()).toBeNull();
    expect(admitted(proxy(request()))).toBe(false);
    configureRelay();
    vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true");
    expect(stagingManagedEnrollment()).toBeNull();
    expect(admitted(proxy(request(managerPath, sf, "POST", { "x-nokmel-staging-telegram-edge": edge })))).toBe(false);
  });
});

describe("body size, read timeout and admission limits", () => {
  test("strict bounded body rejects malformed headers, mismatches and oversized content", async () => {
    configureDirect();
    const max = 64 * 1024;
    expect((await readTelegramWebhookBody(request(managerPath, sf, "POST", {}, "{}"), max)).toString()).toBe("{}");
    await expect(readTelegramWebhookBody(request(managerPath, sf, "POST", { "content-type": "text/plain" }), 2)).rejects.toThrow();
    await expect(readTelegramWebhookBody(request(managerPath, sf, "POST", { "content-length": "abc" }), 2)).rejects.toThrow();
    await expect(readTelegramWebhookBody(request(managerPath, sf, "POST", { "content-length": "0" }, "{}"), 2)).rejects.toThrow();
    await expect(readTelegramWebhookBody(request(managerPath, sf, "POST", { "content-length": "5" }, "{}"), 2)).rejects.toThrow();
    await expect(readTelegramWebhookBody(request(managerPath, sf, "POST", { "content-encoding": "gzip" }), 2)).rejects.toThrow();
    await expect(readTelegramWebhookBody(request(managerPath, sf, "POST", {}, ""), 2)).rejects.toThrow();
    await expect(readTelegramWebhookBody(request(managerPath, sf, "POST", {}, "123"), 2)).rejects.toThrow();
    expect((await readTelegramWebhookBody(request(managerPath, sf, "POST", {}, "x".repeat(max)), max)).length).toBe(max);
    await expect(readTelegramWebhookBody(request(managerPath, sf, "POST", {}, "x".repeat(max + 1)), max)).rejects.toThrow();
  });

  test("a stalled body read is cut off by the read deadline", async () => {
    configureDirect();
    vi.useFakeTimers();
    const stalled = new NextRequest(new Request(origin + managerPath, {
      method: "POST",
      headers: { host: "nokmel-rnd02c-staging.onrender.com", "x-forwarded-proto": "https",
        "content-type": "application/json", "x-telegram-bot-api-secret-token": sf },
      body: new ReadableStream({ start() { /* never enqueue or close */ } }),
      duplex: "half",
    } as RequestInit));
    const reading = readTelegramWebhookBody(stalled, 1024);
    const assertion = expect(reading).rejects.toMatchObject({ code: "webhook_invalid", status: 408 });
    await vi.advanceTimersByTimeAsync(5_500);
    await assertion;
  });

  test("route rechecks the candidate and applies the bounded in-flight admission", () => {
    configureDirect();
    expect(() => acquireDirectTelegramSlot(request(managerPath, merchant))).toThrow();
    const releases = Array.from({ length: 4 }, () => acquireDirectTelegramSlot(request()));
    try {
      expect(() => acquireDirectTelegramSlot(request())).toThrow();
    } finally {
      releases.forEach((release) => release());
    }
    const release = acquireDirectTelegramSlot(request());
    release();
    release();
    expect(() => acquireDirectTelegramSlot(request())).not.toThrow();
  });
});

describe("safe rollback and deactivation", () => {
  test("removing the direct variables restores the relay boundary", () => {
    configureDirect();
    expect(stagingTelegramIngressMode()).toBe("direct-test");
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", undefined);
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", undefined);
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT", undefined);
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", undefined);
    vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN", relayOrigin);
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_EDGE_SECRET", edge);
    expect(stagingTelegramIngressMode()).toBe("relay");
    expect(admitted(proxy(request(managerPath, sf, "POST", { "x-nokmel-staging-telegram-edge": edge })))).toBe(true);
    expect(admitted(proxy(request(managerPath, sf)))).toBe(false);
  });

  test("expiry disables the direct exception and the window cannot be extended silently", () => {
    configureDirect(60_000);
    vi.useFakeTimers({ now: Date.now() });
    expect(stagingTelegramIngressMode()).toBe("direct-test");
    vi.advanceTimersByTime(61_000);
    expect(stagingTelegramIngressMode()).toBeNull();
    expect(stagingManagedEnrollment()).toBeNull();
    expect(admitted(proxy(request()))).toBe(false);
  });

  test("an overlong approved interval does not become eligible just by waiting", () => {
    configureDirect(5 * 3_600_000);
    vi.useFakeTimers({ now: Date.now() });
    expect(stagingTelegramIngressMode()).toBeNull();
    vi.advanceTimersByTime(2 * 3_600_000);
    expect(stagingTelegramIngressMode()).toBeNull();
    expect(admitted(proxy(request()))).toBe(false);
  });

  test("a future approval cannot arm this running process later", () => {
    configureDirect(2 * 60 * 60_000);
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT", new Date(Date.now() + 60_000).toISOString());
    vi.useFakeTimers({ now: Date.now() });
    expect(stagingTelegramIngressMode()).toBeNull();
    vi.advanceTimersByTime(120_000);
    expect(stagingTelegramIngressMode()).toBeNull();
  });

  test("a missing approval timestamp or noncanonical expiry denies ingress", () => {
    configureDirect();
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT", undefined);
    expect(stagingTelegramIngressMode()).toBeNull();
    configureDirect();
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", new Date(Date.now() + 60_000).toUTCString());
    expect(stagingTelegramIngressMode()).toBeNull();
  });

  test("a residual direct timestamp does not silently restore relay", () => {
    configureRelay();
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED_AT", new Date(performance.timeOrigin - 1000).toISOString());
    expect(stagingTelegramIngressMode()).toBeNull();
  });

  test("deactivation via the managed scope flag denies both modes", () => {
    configureDirect();
    vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_ENABLED", "false");
    expect(stagingManagedEnrollment()).toBeNull();
    expect(admitted(proxy(request()))).toBe(false);
    configureRelay();
    vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_ENABLED", "false");
    expect(stagingManagedEnrollment()).toBeNull();
    expect(admitted(proxy(request(managerPath, sf, "POST", { "x-nokmel-staging-telegram-edge": edge })))).toBe(false);
  });
});

describe("read-only preflight and dry-run planning", () => {
  test("a valid direct configuration preflights clean with redacted output", () => {
    configureDirect();
    const result = evaluateTelegramDirectPreflight();
    expect(result.ok).toBe(true);
    expect(result.mode).toBe("direct-test");
    expect(result.directActive).toBe(true);
    expect(result.findings).toContainEqual(expect.objectContaining({ level: "pass", code: "direct_expiry_valid" }));
    const serialized = JSON.stringify(result);
    for (const secret of [sf, merchant, edge]) {
      expect(serialized).not.toContain(secret);
    }
  });

  test("a broken configuration reports specific failures", () => {
    configureDirect();
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_APPROVED", "false");
    vi.stubEnv("NOKMEL_STAGING_TELEGRAM_DIRECT_TEST_EXPIRES_AT", "2000-01-01");
    vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true");
    const result = evaluateTelegramDirectPreflight();
    expect(result.ok).toBe(false);
    expect(result.findings).toContainEqual(expect.objectContaining({ level: "fail", code: "direct_approval_flag_not_true" }));
    expect(result.findings).toContainEqual(expect.objectContaining({ level: "fail", code: "direct_expiry_invalid" }));
    expect(result.findings).toContainEqual(expect.objectContaining({ level: "fail", code: "synthetic_mode_active" }));
  });

  test("direct registration planning applies only inside the approved window", () => {
    configureDirect();
    const scope = stagingManagedEnrollment();
    expect(stageRegistrationDecision(scope)).toEqual({ allowed: true, mode: "direct-test" });
    const probes = registrationIngressProbes(scope, { purpose: "storefront", origin, secret: sf });
    expect(probes.map((probe) => [probe.name, probe.origin, probe.expectStatus])).toEqual([
      ["wrong-secret-hidden", "app", 404],
      ["missing-secret-hidden", "app", 404],
      ["valid-secret-admitted", "app", 200],
    ]);
    expect(probes.some((probe) => probe.secret === sf)).toBe(true);
    expect(stageRegistrationDecision(null)).toEqual({ allowed: false, reason: "manager_staging_registration_disabled" });
  });
});
