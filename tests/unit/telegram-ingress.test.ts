import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST } from "../../telegram-ingress/relay.mjs";

const root = "https://telegram.example.test";
const dashboard = "https://dashboard.example.test";
const secret = "S".repeat(43);
const access = "relay-only-secret";
const route = "/api/channels/managed/telegram/storefront/webhook";

beforeEach(() => {
  vi.stubEnv("NOKMEL_DASHBOARD_ORIGIN", dashboard);
  vi.stubEnv("NOKMEL_VERCEL_BYPASS_SECRET", access);
  vi.stubEnv("NOKMEL_RENDER_STAGING_EDGE_ORIGIN", undefined);
  vi.stubEnv("NOKMEL_RENDER_STAGING_ORIGIN", undefined);
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_EDGE_SECRET", undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("forwards only the Telegram payload and two server-approved credentials", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response("discarded", { status: 200, headers: {
    "set-cookie": "upstream-cookie", "x-secret": access,
  } }));
  vi.stubGlobal("fetch", fetch);
  const response = await POST(new Request(root + route, { method: "POST", body: "{}",
    headers: { "x-telegram-bot-api-secret-token": secret, cookie: "ignore",
      "x-vercel-protection-bypass": "attacker-value", authorization: "ignore" },
  }));
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("");
  expect([...response.headers]).toEqual([["cache-control", "no-store"]]);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(new URL(dashboard + route), expect.objectContaining({
    method: "POST", redirect: "manual", body: Buffer.from("{}"),
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret,
      "x-vercel-protection-bypass": access },
  }));
});

test("rejects dashboard paths, unexpected methods, query strings, invalid secrets and oversized payloads", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const call = (path: string, header?: string, body = "{}") => POST(new Request(root + path, {
    method: "POST", body, headers: header ? { "x-telegram-bot-api-secret-token": header } : {},
  }));
  expect((await call("/ar/login", secret)).status).toBe(404);
  expect((await call("/api/stores/00000000-0000-4000-8000-000000000001/payment-evidence/test", secret)).status).toBe(404);
  expect((await call(route + "?x-vercel-protection-bypass=bad", secret)).status).toBe(404);
  expect((await POST(new Request(root + route))).status).toBe(405);
  expect((await call(route)).status).toBe(401);
  expect((await call(route, secret, "a".repeat(65_537))).status).toBe(413);
  expect(fetch).not.toHaveBeenCalled();
});

test("does not follow or relay an upstream login redirect", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.redirect("https://vercel.com/login")));
  const result = await POST(new Request(root + route, {
    method: "POST", body: "{}", headers: { "x-telegram-bot-api-secret-token": secret },
  }));
  expect(result.status).toBe(502);
  expect(result.headers.has("location")).toBe(false);
});

test("normalizes the router-injected ID for dynamic webhooks", async () => {
  const id = "020fdf80-442e-499a-900b-06137103812c";
  const path = `/api/channels/telegram/${id}/webhook`;
  const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  const call = (suffix: string) => POST(new Request(root + suffix, {
    method: "POST", body: "{}", headers: { "x-telegram-bot-api-secret-token": secret },
  }));

  expect((await call(`${path}?connectionId=${id}`)).status).toBe(200);
  expect((await call(`/api/channels/telegram/[connectionId]/webhook?connectionId=${id}`)).status).toBe(200);
  expect((await call(`${path}?connectionId=${id}&other=1`)).status).toBe(404);
  expect((await call(`${path}?connectionId=00000000-0000-4000-8000-000000000001`)).status).toBe(404);
  expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([dashboard + path, dashboard + path]);
});

const stageOrigin = "https://isolated-fixture.onrender.com";
const stageEdge = "https://isolated-edge.example.test";
const stageProof = "P".repeat(43);
const childId = "020fdf80-442e-499a-900b-06137103812c";

function configureStageRelay() {
  vi.stubEnv("NOKMEL_RENDER_STAGING_EDGE_ORIGIN", stageEdge);
  vi.stubEnv("NOKMEL_RENDER_STAGING_ORIGIN", stageOrigin);
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_EDGE_SECRET", stageProof);
}

function stageRequest(path: string, headers: Record<string, string> = {}, origin = stageEdge) {
  return new Request(origin + path, {
    method: "POST", body: "{}", headers: {
      "content-type": "application/json", "x-telegram-bot-api-secret-token": secret,
      ...headers,
    },
  });
}

test.each([
  [route, "149.154.160.0"],
  ["/api/channels/managed/telegram/merchant/webhook", "149.154.175.255"],
  [`/api/channels/telegram/${childId}/webhook?connectionId=${childId}`, "91.108.4.0"],
  [`/api/channels/notification/telegram/${childId}/webhook`, "91.108.7.255"],
])("forwards approved Telegram traffic for %s only to pinned Render Staging", async (path, source) => {
  configureStageRelay();
  const fetch = vi.fn().mockResolvedValue(Response.json({}, { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  const result = await POST(stageRequest(path, {
    "x-vercel-forwarded-for": source,
    "x-nokmel-staging-telegram-edge": "attacker-value",
    "x-vercel-protection-bypass": "attacker-value", authorization: "ignore", cookie: "ignore",
  }));
  expect(result.status).toBe(200);
  expect(await result.text()).toBe("");
  expect([...result.headers]).toEqual([["cache-control", "no-store"]]);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(new URL(stageOrigin + path.split("?")[0]), expect.objectContaining({
    method: "POST", redirect: "manual", body: Buffer.from("{}"),
    headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret,
      "x-nokmel-staging-telegram-edge": stageProof },
  }));
});

test.each(["", "149.154.176.0", "149.154.159.255", "91.108.8.0", "91.108.3.255", "91.108.004.1",
  "91.108.4.1, 10.0.0.1", "::ffff:149.154.160.1"])("rejects untrusted Vercel source %s", async (source) => {
  configureStageRelay();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const response = await POST(stageRequest(route, {
    "x-vercel-forwarded-for": source,
    "x-forwarded-for": "149.154.160.1", "x-real-ip": "149.154.160.1",
  }));
  expect(response.status).toBe(403);
  expect(fetch).not.toHaveBeenCalled();
});

test("rejects unpinned hosts, routes, payload formats, encodings and incomplete Stage configuration", async () => {
  configureStageRelay();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const source = { "x-vercel-forwarded-for": "149.154.160.1" };
  expect((await POST(stageRequest(route, source, root))).status).toBe(404);
  expect((await POST(stageRequest("/ar/login", source), route)).status).toBe(404);
  expect((await POST(stageRequest("/api/channels/managed/telegram/unknown/webhook", source))).status).toBe(404);
  expect((await POST(stageRequest(route + "?token=other", source))).status).toBe(404);
  expect((await POST(stageRequest(route, { ...source, "content-type": "text/plain" }))).status).toBe(415);
  expect((await POST(stageRequest(route, { ...source, "content-encoding": "gzip" }))).status).toBe(415);
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_EDGE_SECRET", undefined);
  expect((await POST(stageRequest(route, source))).status).toBe(503);
  vi.stubEnv("NOKMEL_STAGING_TELEGRAM_EDGE_SECRET", stageProof);
  vi.stubEnv("NOKMEL_RENDER_STAGING_ORIGIN", dashboard);
  expect((await POST(stageRequest(route, source))).status).toBe(503);
  expect(fetch).not.toHaveBeenCalled();
});
