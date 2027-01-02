import { managedBotsEnabled, telegramWebhookOrigin } from "../../src/modules/channels/managed-bot-config";
import { stageManagers, managerPurposes } from "../../src/shared/telegram-manager-identities";
import { afterEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { evaluateStagingAccess } from "../../src/http/staging-access";
import { stagingManagedEnrollment, acceptsStagingTelegramDirectCandidate } from "../../src/shared/staging-managed";
import { proxy } from "../../src/proxy";

const username = "prelaunch";
const password = "A".repeat(43);
const basic = `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;

function configureStaging() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_USERNAME", username);
  vi.stubEnv("NOKMEL_STAGING_ACCESS_PASSWORD", password);
  vi.stubEnv("NOKMEL_STAGING_BROWSER_ACCESS", undefined);
  vi.stubEnv("NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", undefined);
  vi.stubEnv("APP_ORIGIN", "https://staging.example.test");
  vi.stubEnv("RENDER_SERVICE_ID", undefined);
  vi.stubEnv("RENDER", undefined);
}

afterEach(() => vi.unstubAllEnvs());

test.each(["/en/login", "/ar/login", "/api/auth/login", "/api/stores/store-1/settings", "/api/media/media-1"])(
  "requires the Staging gate on protected route %s",
  (pathname) => {
    configureStaging();
    expect(evaluateStagingAccess(pathname, null, "https")).toMatchObject({
      required: true,
      allowed: false,
      reason: "unauthorized",
    });
    expect(evaluateStagingAccess(pathname, basic, "https")).toMatchObject({
      required: true,
      allowed: true,
      reason: "authorized",
    });
  },
);

test.each([
  ["unset enable flag", "NOKMEL_STAGING_ACCESS_ENABLED", undefined],
  ["disabled enable flag", "NOKMEL_STAGING_ACCESS_ENABLED", "false"],
  ["missing username", "NOKMEL_STAGING_ACCESS_USERNAME", undefined],
  ["weak password", "NOKMEL_STAGING_ACCESS_PASSWORD", "weak-password"],
  ["missing canonical origin", "APP_ORIGIN", undefined],
  ["non-HTTPS canonical origin", "APP_ORIGIN", "http://staging.example.test"],
])("fails closed for %s", (_label, key, value) => {
  configureStaging();
  vi.stubEnv(key, value);
  expect(evaluateStagingAccess("/en/login", basic, "https")).toMatchObject({
    required: true,
    allowed: false,
    reason: "misconfigured",
  });
});

test("fails closed on missing HTTPS indication and an unlabelled Render runtime", () => {
  configureStaging();
  expect(evaluateStagingAccess("/en/login", basic, null)).toMatchObject({ allowed: false, reason: "misconfigured" });

  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", undefined);
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", undefined);
  vi.stubEnv("RENDER_SERVICE_ID", "srv-test");
  expect(evaluateStagingAccess("/en/login", null, "https")).toMatchObject({ allowed: false, reason: "misconfigured" });

  vi.stubEnv("NODE_ENV", "development");
  expect(evaluateStagingAccess("/en/login", null, "https")).toMatchObject({ allowed: false, reason: "misconfigured" });
});

test.each(["/api/channels/telegram/connection/webhook", "/api/channels/managed/telegram/storefront/webhook", "/api/internal/notifications/scheduler"])(
  "keeps external integration route disabled in prelaunch Staging: %s",
  (pathname) => {
    configureStaging();
    expect(evaluateStagingAccess(pathname, basic, "https")).toMatchObject({
      required: true,
      allowed: false,
      reason: "integration_disabled",
    });
  },
);

test("gates public product pages and APIs; only health remains public", () => {
  configureStaging();
  expect(evaluateStagingAccess("/api/healthz", null, null)).toMatchObject({ required: false, allowed: true });
  expect(evaluateStagingAccess("/en/store/example", null, "https")).toMatchObject({ required: true, allowed: false, reason: "unauthorized" });
  expect(evaluateStagingAccess("/api/public/catalog", null, "https")).toMatchObject({ required: true, allowed: false, reason: "unauthorized" });
});

test("does not activate the Staging gate in Production and rejects conflicting enablement", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
  expect(evaluateStagingAccess("/en/login", null, null)).toMatchObject({ required: true, allowed: false, reason: "misconfigured" });

  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "false");
  expect(evaluateStagingAccess("/en/login", null, null)).toMatchObject({ required: false, allowed: true, reason: "disabled" });

  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
  expect(evaluateStagingAccess("/en/login", null, null)).toMatchObject({ required: true, allowed: false, reason: "misconfigured" });
});

test("Proxy challenges without caching and returns no-store for authorized Staging access", () => {
  configureStaging();
  const unauthorized = proxy(new NextRequest("https://staging.example.test/ar/login", {
    headers: { host: "staging.example.test", "x-forwarded-proto": "https" },
  }));
  expect(unauthorized.status).toBe(401);
  expect(unauthorized.headers.get("www-authenticate")).toContain("Basic");
  expect(unauthorized.headers.get("cache-control")).toContain("no-store");

  const authorized = proxy(new NextRequest("https://staging.example.test/en/login", {
    headers: { host: "staging.example.test", "x-forwarded-proto": "https", authorization: basic },
  }));
  expect(authorized.status).toBe(200);
  expect(authorized.headers.get("cache-control")).toContain("no-store");
  expect(authorized.headers.get("x-middleware-request-authorization")).toBeNull();
});

test("Proxy rejects spoofed canonical host before the Staging access gate", () => {
  configureStaging();
  const response = proxy(new NextRequest("https://attacker.example.test/en/login", {
    headers: { host: "attacker.example.test", "x-forwarded-host": "staging.example.test", "x-forwarded-proto": "https", authorization: basic },
  }));
  expect(response.status).toBe(403);
  expect(response.headers.get("cache-control")).toContain("no-store");
});

test("Proxy rejects integration ingress even with valid Staging credentials", () => {
  configureStaging();
  const response = proxy(new NextRequest("https://staging.example.test/api/channels/telegram/connection/webhook", {
    method: "POST",
    headers: { host: "staging.example.test", "x-forwarded-proto": "https", authorization: basic },
  }));
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(response.headers.get("www-authenticate")).toBeNull();
});

const appAuthHost = "isolated-stage-fixture.onrender.com";
const appAuthService = "srv-stagingtest";
function configureAppAuth() {
  configureStaging();
  vi.stubEnv("APP_ORIGIN", "https://" + appAuthHost);
  vi.stubEnv("RENDER_SERVICE_ID", appAuthService);
  vi.stubEnv("NOKMEL_STAGING_BROWSER_ACCESS", "app-auth");
  vi.stubEnv("NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", appAuthService);
  vi.stubEnv("NOKMEL_STAGING_ACCESS_USERNAME", undefined);
  vi.stubEnv("NOKMEL_STAGING_ACCESS_PASSWORD", undefined);
}

function browserRequest(path: string, headers: Record<string, string> = {}) {
  return new NextRequest("https://" + appAuthHost + path, {
    headers: { host: appAuthHost, "x-forwarded-proto": "https", ...headers },
  });
}

test.each(["/en/login", "/ar/admin/login", "/ar/admin/stores", "/en/app", "/api/auth/login", "/api/stores/store-1/settings", "/ar"])(
  "app-auth hands %s to existing route handlers without Basic credentials",
  (pathname) => {
    configureAppAuth();
    expect(evaluateStagingAccess(pathname, null, "https")).toEqual({
      required: true, allowed: true, reason: "app_auth",
    });
    const result = proxy(browserRequest(pathname, { authorization: basic }));
    expect(result.status).toBe(200);
    expect(result.headers.get("x-middleware-next")).toBe("1");
    expect(result.headers.get("www-authenticate")).toBeNull();
    expect(result.headers.get("x-middleware-request-authorization")).toBeNull();
    expect(result.headers.get("x-middleware-override-headers")?.split(",")).not.toContain("authorization");
    expect(result.headers.get("cache-control")).toContain("no-store");
    expect(result.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  },
);

test.each([
  "/api/channels/telegram/connection/webhook",
  "/api/channels/notification/telegram/bot/webhook",
  "/api/channels/managed/telegram/storefront/webhook",
  "/api/internal/notifications/scheduler",
  "/api/public/catalog",
  "/en/store/anything",
])("app-auth does not open %s", (pathname) => {
  configureAppAuth();
  const result = proxy(browserRequest(pathname));
  expect(result.status).toBe(404);
  expect(result.headers.get("www-authenticate")).toBeNull();
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(result.headers.get("x-robots-tag")).toBe("noindex, nofollow");
});

const stagingBrandAssets = [
  "/merchant-install/nokmel-v1-192.png",
  "/merchant-install/nokmel-v1-512.png",
  "/nokmel-mark-light-surface.svg",
  "/nokmel-mark-dark-surface.svg",
];

test.each(stagingBrandAssets)(
  "app-auth serves the approved public brand asset %s for GET and HEAD only",
  (pathname) => {
    configureAppAuth();
    for (const method of ["GET", "HEAD"]) {
      expect(evaluateStagingAccess(pathname, null, "https", undefined, method)).toEqual({
        required: true, allowed: true, reason: "public_asset",
      });
      const result = proxy(new NextRequest("https://" + appAuthHost + pathname, {
        method,
        headers: { host: appAuthHost, "x-forwarded-proto": "https" },
      }));
      expect(result.status).toBe(200);
      expect(result.headers.get("x-middleware-next")).toBe("1");
      expect(result.headers.get("www-authenticate")).toBeNull();
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      expect(evaluateStagingAccess(pathname, null, "https", undefined, method)).toMatchObject({
        required: true, allowed: false, reason: "browser_route_disabled",
      });
      const result = proxy(new NextRequest("https://" + appAuthHost + pathname, {
        method,
        headers: { host: appAuthHost, "x-forwarded-proto": "https" },
      }));
      expect(result.status).toBe(404);
      expect(result.headers.get("x-middleware-next")).toBeNull();
    }
  },
);

test.each([
  "/merchant-install/",
  "/merchant-install/nokmel-v1-192.png.bak",
  "/merchant-install/nokmel-v1-192.svg",
  "/merchant-install/nokmel-v1-193.png",
  "/merchant-install/nokmel-v1-512.png/",
  "/nokmel-mark-light-surface.svg.bak",
  "/nokmel-mark-light-surface",
  "/nokmel-mark-light-surface.svg/",
  "/Nokmel-Mark-Light-Surface.svg",
  "/nokmel-mark-light-surface.svg%20",
  "/public/nokmel-mark-light-surface.svg",
  "/_next/static/media/nokmel-mark-light-surface.svg",
  "/media/nokmel-mark-light-surface.svg",
  "/uploads/nokmel-mark-light-surface.svg",
  "/api/public/catalog",
])("app-auth keeps nearby or non-asset path %s denied", (pathname) => {
  configureAppAuth();
  expect(evaluateStagingAccess(pathname, null, "https", undefined, "GET")).toMatchObject({
    required: true, allowed: false, reason: "browser_route_disabled",
  });
  const result = proxy(browserRequest(pathname));
  expect(result.status).toBe(404);
  expect(result.headers.get("x-middleware-next")).toBeNull();
});

test("the public asset allowance does not bypass Basic Staging credentials", () => {
  configureStaging();
  const pathname = "/nokmel-mark-light-surface.svg";
  expect(evaluateStagingAccess(pathname, null, "https", undefined, "GET")).toMatchObject({
    required: true, allowed: false, reason: "unauthorized",
  });
  expect(evaluateStagingAccess(pathname, basic, "https", undefined, "GET")).toMatchObject({
    required: true, allowed: true, reason: "authorized",
  });
  expect(evaluateStagingAccess(pathname, basic, "https", undefined, "POST")).toMatchObject({
    required: true, allowed: true, reason: "authorized",
  });
});

test.each([
  ["missing pin", "NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", undefined],
  ["different service", "RENDER_SERVICE_ID", "srv-different"],
  ["non-Render origin", "APP_ORIGIN", "https://other.example.test"],
  ["non-HTTPS origin", "APP_ORIGIN", "http://isolated-stage-fixture.onrender.com"],
])("the public asset allowance still fails closed on app-auth %s", (_label, key, value) => {
  configureAppAuth();
  vi.stubEnv(key, value);
  expect(evaluateStagingAccess("/merchant-install/nokmel-v1-192.png", null, "https", undefined, "GET")).toMatchObject({
    required: true, allowed: false, reason: "misconfigured",
  });
});

test("the public asset allowance keeps the HTTPS assertion in app-auth mode", () => {
  configureAppAuth();
  expect(evaluateStagingAccess("/nokmel-mark-light-surface.svg", null, "http", undefined, "GET")).toMatchObject({
    required: true, allowed: false, reason: "misconfigured",
  });
  // The canonical-host policy rejects a non-HTTPS forwarded scheme before the
  // Staging gate is even consulted.
  expect(proxy(browserRequest("/nokmel-mark-light-surface.svg", { "x-forwarded-proto": "http" })).status).toBe(403);
});

test("the public asset allowance has no effect in Production", () => {
  configureAppAuth();
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "false");
  expect(evaluateStagingAccess("/nokmel-mark-light-surface.svg", null, null, undefined, "GET")).toMatchObject({
    required: false, allowed: true, reason: "disabled",
  });
  const result = proxy(browserRequest("/nokmel-mark-light-surface.svg"));
  expect(result.headers.get("x-robots-tag")).toBeNull();
});

test.each([
  ["missing pin", "NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", undefined],
  ["different service", "RENDER_SERVICE_ID", "srv-different"],
  ["missing runtime identity", "RENDER_SERVICE_ID", undefined],
  ["disabled marker", "NOKMEL_STAGING_ACCESS_ENABLED", "false"],
  ["typoed browser mode", "NOKMEL_STAGING_BROWSER_ACCESS", "app-only"],
  ["non-Render origin", "APP_ORIGIN", "https://other.example.test"],
  ["non-HTTPS origin", "APP_ORIGIN", "http://isolated-stage-fixture.onrender.com"],
])("fails closed on app-auth %s", (_label, key, value) => {
  configureAppAuth();
  vi.stubEnv(key, value);
  expect(evaluateStagingAccess("/ar/login", null, "https")).toMatchObject({
    required: true, allowed: false, reason: "misconfigured",
  });
});

test("app-auth retains HTTPS and rejects wrong hosts even for the landing", () => {
  configureAppAuth();
  expect(evaluateStagingAccess("/ar/login", null, null).allowed).toBe(false);
  expect(evaluateStagingAccess("/ar/login", null, "http").allowed).toBe(false);
  expect(proxy(browserRequest("/ar", { host: "other.example.test" })).status).toBe(403);
  expect(proxy(browserRequest("/en/admin", { "x-forwarded-host": "other.example.test" })).status).toBe(403);
});

test("the browser opt-in has no effect in Production", () => {
  configureAppAuth();
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "production");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "false");
  expect(evaluateStagingAccess("/ar/login", null, null)).toMatchObject({
    required: false, allowed: true, reason: "disabled",
  });
  const result = proxy(browserRequest("/ar/admin/login"));
  expect(result.headers.get("x-robots-tag")).toBeNull();
});

test.each([
  "/api/channels/managed/telegram/storefront/webhook",
  "/api/channels/managed/telegram/merchant/webhook",
  "/api/channels/telegram/020fdf80-442e-499a-900b-06137103812c/webhook",
  "/api/channels/notification/telegram/020fdf80-442e-499a-900b-06137103812c/webhook",
])("a Staging relay proof cannot activate %s before app-side authorization is implemented", (path) => {
  configureAppAuth();
  const result = proxy(new NextRequest("https://" + appAuthHost + path, {
    method: "POST", body: "{}", headers: {
      host: appAuthHost, "x-forwarded-proto": "https",
      "x-nokmel-staging-telegram-edge": "P".repeat(43),
      "x-telegram-bot-api-secret-token": "T".repeat(43),
    },
  }));
  expect(result.status).toBe(404);
  expect(result.headers.get("x-middleware-next")).toBeNull();
});

test("managed Stage admits exact POST paths only with separate pinned edge proof", () => {
  configureStaging();
  const config = {
    RENDER_SERVICE_ID: "srv-test",
    APP_ORIGIN: "https://stage-test.onrender.com",
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true",
    NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: "srv-test",
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: "https://edge.example.test",
    NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: "a".repeat(48),
    NOKMEL_STAGING_MANAGED_STORE_ID: "00000000-0000-4000-8000-000000000001",
    NOKMEL_STAGING_MANAGED_OWNER_ID: "00000000-0000-4000-8000-000000000002",
    NOKMEL_STAGING_MANAGED_OWNER_TELEGRAM_ID: "111111",
    NOKMEL_STAGING_MANAGED_BUYER_TELEGRAM_ID: "222222",
  };
  for (const [k,v] of Object.entries(config)) vi.stubEnv(k,v);
  const proof = config.NOKMEL_STAGING_TELEGRAM_EDGE_SECRET;
  const id = config.NOKMEL_STAGING_MANAGED_STORE_ID;
  const valid = { method: "POST", search: "", proof };
  for (const path of [
    "/api/channels/managed/telegram/storefront/webhook",
    "/api/channels/managed/telegram/merchant/webhook",
    "/api/channels/telegram/" + id + "/webhook",
    "/api/channels/notification/telegram/" + id + "/webhook",
  ]) {
    expect(evaluateStagingAccess(path, null, "https", valid)).toMatchObject({allowed: true, reason: "telegram_edge"});
    for (const invalid of [{...valid, proof: null}, {...valid, proof: "b".repeat(48)}, {...valid, method: "GET"}, {...valid, search: "?x=1"}]) {
      expect(evaluateStagingAccess(path, basic, "https", invalid)).toMatchObject({allowed: false, reason: "integration_disabled"});
    }
  }
  for (const path of ["/api/internal/notifications/run", "/api/channels/telegram/other/webhook", "/api/channels/managed/telegram/storefront/webhook/extra"]) {
    expect(evaluateStagingAccess(path, basic, "https", valid)).toMatchObject({allowed: false, reason: "integration_disabled"});
  }
  vi.stubEnv("NOKMEL_STAGING_SYNTHETIC_CONVERSATIONS", "true");
  expect(evaluateStagingAccess("/api/channels/managed/telegram/storefront/webhook", null, "https", valid).allowed).toBe(false);
});

test("the exact custom Stage domain is app-auth only on the pinned Stage service", () => {
  configureAppAuth();
  const host = "staging.nokmel.tech";
  vi.stubEnv("APP_ORIGIN", "https://" + host);
  vi.stubEnv("RENDER_SERVICE_ID", "srv-dcj6akuc6qcc73af6skg");
  vi.stubEnv("NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", "srv-dcj6akuc6qcc73af6skg");
  const req = (pathname: string, headers: Record<string, string> = {}) => new NextRequest(
    "https://" + host + pathname, { headers: { host, "x-forwarded-proto": "https", ...headers } },
  );
  expect(proxy(req("/ar/login")).status).toBe(200);
  expect(proxy(req("/ar/login")).headers.get("cache-control")).toContain("no-store");
  expect(proxy(req("/ar/login")).headers.get("x-robots-tag")).toBe("noindex, nofollow");
  expect(proxy(req("/ar/login", {host: "nokmel-rnd02c-staging.onrender.com"})).status).toBe(403);
  expect(proxy(req("/ar/login", {"x-forwarded-host": "app.nokmel.tech"})).status).toBe(403);
  expect(proxy(req("/ar/login", {"x-forwarded-proto": "http"})).status).toBe(403);
  expect(proxy(req("/api/internal/notifications/scheduler")).status).toBe(404);
  expect(proxy(req("/api/public/catalog")).status).toBe(404);
  expect(evaluateStagingAccess("/ar/login", null, "https").allowed).toBe(true);

  vi.stubEnv("RENDER_SERVICE_ID", "srv-other");
  vi.stubEnv("NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", "srv-other");
  expect(evaluateStagingAccess("/ar/login", null, "https")).toMatchObject({allowed: false, reason: "misconfigured"});
  vi.stubEnv("RENDER_SERVICE_ID", "srv-dcj6akuc6qcc73af6skg");
  vi.stubEnv("NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", "srv-dcj6akuc6qcc73af6skg");
  vi.stubEnv("APP_ORIGIN", "https://staging.nokmel.tech.evil.example");
  expect(evaluateStagingAccess("/ar/login", null, "https").allowed).toBe(false);
});

test("Discovery accepts the canonical Stage domain only with matching service, callback and manager proof", () => {
  configureStaging();
  const origin = "https://staging.nokmel.tech";
  const service = "srv-dcj6akuc6qcc73af6skg";
  const proof = "s".repeat(43);
  const path = "/api/channels/managed/telegram/storefront/webhook";
  vi.stubEnv("APP_ORIGIN", origin);
  vi.stubEnv("RENDER_SERVICE_ID", service);
  vi.stubEnv("NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID", service);
  vi.stubEnv("NOKMEL_STAGING_BROWSER_ACCESS", "app-auth");
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "discovery");
  vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_ENABLED", "true");
  vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID", service);
  vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN", origin);
  vi.stubEnv("TELEGRAM_MANAGED_BOTS_ENABLED", "true");
  vi.stubEnv("NOKMEL_STAGING_STOREFRONT_MANAGER_WEBHOOK_SECRET", proof);
  vi.stubEnv("NOKMEL_STAGING_MERCHANT_MANAGER_WEBHOOK_SECRET", "m".repeat(43));
  for (const purpose of managerPurposes) {
    const prefix = "NOKMEL_STAGING_" + purpose.toUpperCase() + "_MANAGER";
    vi.stubEnv(prefix + "_USERNAME", stageManagers[purpose].username);
    vi.stubEnv(prefix + "_TOKEN", stageManagers[purpose].id + ":" + "A".repeat(35));
  }
  expect(managedBotsEnabled()).toBe(true);
  expect(telegramWebhookOrigin()).toBe(origin);
  expect(stagingManagedEnrollment()).toMatchObject({ mode: "discovery", origin });
  expect(acceptsStagingTelegramDirectCandidate(path, "POST", "", proof)).toBe(true);
  expect(acceptsStagingTelegramDirectCandidate(path, "POST", "", "m".repeat(43))).toBe(false);
  expect(acceptsStagingTelegramDirectCandidate(path, "POST", "", null)).toBe(false);
  vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN", "https://app.nokmel.tech");
  expect(stagingManagedEnrollment()).toBeNull();
  vi.stubEnv("APP_ORIGIN", "https://app.nokmel.tech");
  expect(stagingManagedEnrollment()).toBeNull();
  vi.stubEnv("APP_ORIGIN", origin);
  vi.stubEnv("NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN", origin);
  vi.stubEnv("RENDER_SERVICE_ID", "srv-other");
  expect(stagingManagedEnrollment()).toBeNull();
});
