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
