import { afterEach, expect, test, vi } from "vitest";
import { NextRequest } from "next/server";
import { evaluateStagingAccess } from "../../src/http/staging-access";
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
