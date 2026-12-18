import { afterEach, expect, test, vi } from "vitest";
import { evaluateRoutePolicy, isRouteHostRestricted } from "../../src/http/route-policy";

const canonical = {
  requestOrigin: "https://staging.example.test",
  hostHeader: "staging.example.test",
};

afterEach(() => vi.unstubAllEnvs());

test.each([
  "/en/login",
  "/ar/admin/merchants",
  "/api/auth/login",
  "/api/invitations/accept",
  "/api/stores/123/settings",
  "/api/channels/telegram/123/webhook",
  "/api/channels/managed/telegram/storefront/webhook",
  "/api/internal/notifications/scheduler",
])("restricts sensitive localized and API route %s", (pathname) => {
  expect(isRouteHostRestricted(pathname)).toBe(true);
});

test.each(["/en", "/ar", "/api/healthz", "/api/media/123"])(
  "keeps public route %s outside the host gate",
  (pathname) => {
    vi.stubEnv("NODE_ENV", "production");
    expect(evaluateRoutePolicy({ pathname, ...canonical })).toMatchObject({
      protected: false,
      allowed: true,
      reason: "unprotected",
    });
  },
);

test("allows protected routes only on the configured canonical host", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_ORIGIN", "https://staging.example.test/path");
  expect(evaluateRoutePolicy({ pathname: "/en/admin", ...canonical })).toMatchObject({ allowed: true });
  expect(evaluateRoutePolicy({
    pathname: "/ar/login",
    requestOrigin: "https://other.example.test",
    hostHeader: "other.example.test",
  })).toMatchObject({ allowed: false, reason: "host_mismatch" });
});

test("fails closed when production lacks a valid canonical origin", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_ORIGIN", undefined);
  expect(evaluateRoutePolicy({ pathname: "/en/login", ...canonical })).toMatchObject({
    allowed: false,
    reason: "missing_canonical_origin",
  });

  vi.stubEnv("APP_ORIGIN", "not-an-origin");
  expect(evaluateRoutePolicy({ pathname: "/en/login", ...canonical })).toMatchObject({
    allowed: false,
    reason: "missing_canonical_origin",
  });
});

test("does not let Host or forwarded headers authorize a different request host", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("APP_ORIGIN", "https://staging.example.test");
  expect(evaluateRoutePolicy({
    pathname: "/api/stores/store/settings",
    requestOrigin: "https://attacker.example.test",
    hostHeader: "attacker.example.test",
    forwardedHost: "staging.example.test",
    forwardedProto: "https",
  })).toMatchObject({ allowed: false });
  expect(evaluateRoutePolicy({
    pathname: "/api/stores/store/settings",
    ...canonical,
    forwardedHost: "attacker.example.test",
    forwardedProto: "https",
  })).toMatchObject({ allowed: false });
  expect(evaluateRoutePolicy({
    pathname: "/api/stores/store/settings",
    ...canonical,
    forwardedHost: "staging.example.test",
    forwardedProto: "http",
  })).toMatchObject({ allowed: false });
});

test("does not add a gate during the existing local development workflow", () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("APP_ORIGIN", undefined);
  expect(evaluateRoutePolicy({
    pathname: "/ar/app/stores/123",
    requestOrigin: "http://localhost:3000",
    hostHeader: "localhost:3000",
  })).toMatchObject({ protected: true, allowed: true, reason: "disabled" });
});
