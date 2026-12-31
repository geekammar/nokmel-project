import { expect, test, vi } from "vitest";
import { checkMerchantResume, merchantScopeFromPath } from "../../src/ui/merchant-resume";

const opened = "a".repeat(40);
const rollback = "b".repeat(40);
const store = "7602e327-0228-4af2-b136-0e31ff130abd";
const thread = "d6b33109-e444-4c53-9e3a-504b7a3fab8f";
const path = `/en/app/stores/${store}/settings/storefront`;
const accessEndpoint = `/api/auth/merchant-access?storeId=${store}`;
const signal = new AbortController().signal;

test("extracts only the expected store and optional conversation scope", () => {
  expect(merchantScopeFromPath(path)).toEqual({ storeId: store });
  expect(merchantScopeFromPath(`/ar/app/stores/${store}/conversations/${thread}`))
    .toEqual({ storeId: store, conversations: true, threadId: thread });
  expect(merchantScopeFromPath("/ar/app/shortcuts/conversations")).toBeNull();
  expect(merchantScopeFromPath("/en/app/stores/invalid/conversations")).toBeNull();
});

test("resumes with a public no-credential revision and a private status-only check", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ sha: opened })).mockResolvedValueOnce(new Response(null, { status: 204 }));
  await expect(checkMerchantResume(fetch, path, opened, signal)).resolves.toEqual({ revision: opened, access: "allowed" });
  expect(fetch.mock.calls).toEqual([
    ["/api/healthz", { credentials: "omit", cache: "no-store", redirect: "error", signal: expect.any(AbortSignal) }],
    [accessEndpoint, { method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal: expect.any(AbortSignal) }],
  ]);
});

test("a HEAD-only previous revision remains compatible without broadening access", async () => {
  for (const [status, access] of [[204, "allowed"], [403, "denied"], [200, "unverified"]] as const) {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ sha: rollback }))
      .mockResolvedValueOnce(new Response(null, { status: 405 }))
      .mockResolvedValueOnce(new Response(null, { status }));
    await expect(checkMerchantResume(fetch, path, opened, signal, () => true)).resolves.toMatchObject({ access });
    expect(fetch.mock.calls.slice(1).map(([url, init]) => [url, init?.method])).toEqual([
      [accessEndpoint, "GET"], [accessEndpoint, "HEAD"],
    ]);
  }
});

test("a successful-looking intermediary HTML response never grants access", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ sha: opened }))
    .mockResolvedValueOnce(new Response("<html>Proxy challenge</html>", { status: 200 }));
  await expect(checkMerchantResume(fetch, path, opened, signal, () => true)).resolves.toMatchObject({ access: "unverified" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test.each([[200, "allowed"], [403, "denied"], [500, "unverified"]])("old build requires positive scoped access (legacy status %i)", async (status, access) => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ sha: rollback }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status }));
  await expect(checkMerchantResume(fetch, path, opened, signal)).resolves.toEqual({ revision: rollback, access });
  expect(fetch).toHaveBeenLastCalledWith(`/api/stores/${store}/channel`, expect.objectContaining({ method: "HEAD" }));
});

test("rollback checks exact conversation scope and treats disabled or missing thread as denied", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ sha: rollback }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(checkMerchantResume(fetch, `/ar/app/stores/${store}/conversations/${thread}`, opened, signal))
    .resolves.toEqual({ revision: rollback, access: "denied" });
  expect(fetch.mock.calls[1]?.[0]).toBe(`${accessEndpoint}&scope=conversations&threadId=${thread}`);
  expect(fetch.mock.calls[2]?.[0]).toBe(`/api/stores/${store}/conversations/${thread}?limit=1`);
});

test.each([
  [path, opened], [path, null], ["/en/app", rollback],
])("fail closed without a known legacy store scope for %s and revision %s", async (pathname, sha) => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ sha }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(checkMerchantResume(fetch, pathname, opened, signal)).resolves.toMatchObject({ access: "unverified" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("verified denial is not delayed by an unavailable health endpoint", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementationOnce(() => new Promise(() => {}))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(checkMerchantResume(fetch, path, opened, signal)).resolves.toEqual({ revision: null, access: "denied" });
});

test("a foreground retry recovers from a transport failure with the same scope", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ sha: opened }))
    .mockRejectedValueOnce(new TypeError("network unavailable"))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await expect(checkMerchantResume(fetch, path, opened, signal, () => true))
    .resolves.toEqual({ revision: opened, access: "allowed" });
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch.mock.calls[2]?.[0]).toEqual(fetch.mock.calls[1]?.[0]);
  expect(fetch.mock.calls[2]?.[1]).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error" });
});

test.each([401, 403, 404, 429])("foreground retry never repeats an HTTP %i result", async status => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ sha: opened }))
    .mockResolvedValueOnce(new Response(null, { status }));
  await expect(checkMerchantResume(fetch, path, opened, signal, () => true))
    .resolves.toMatchObject({ access: status === 401 || status === 403 ? "denied" : "unverified" });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("a temporary 503 and 502 recover without revealing data before positive access", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ sha: opened }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }));
  await expect(checkMerchantResume(fetch, path, opened, signal, () => true))
    .resolves.toEqual({ revision: opened, access: "allowed" });
  expect(fetch.mock.calls.slice(1).map(call => call[0])).toEqual([accessEndpoint, accessEndpoint, accessEndpoint]);
});

test("a denial after a temporary failure is authoritative and stops all retries", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(Response.json({ sha: opened }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(checkMerchantResume(fetch, path, opened, signal, () => true))
    .resolves.toMatchObject({ access: "denied" });
  expect(fetch).toHaveBeenCalledTimes(3);
});

test("a reconnect retry is abandoned if its scope changes or request is cancelled", async () => {
  for (const cancelled of [false, true]) {
    const controller = new AbortController();
    let current = true;
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ sha: opened }))
      .mockRejectedValueOnce(new TypeError("network unavailable"));
    const result = checkMerchantResume(fetch, path, opened, controller.signal, () => current);
    await Promise.resolve();
    await Promise.resolve();
    current = false;
    if (cancelled) controller.abort();
    await expect(result).resolves.toMatchObject({ access: "unverified" });
    expect(fetch).toHaveBeenCalledTimes(2);
  }
});

test("three consecutive transport failures leave access unverified without further retries", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(Response.json({ sha: opened }))
    .mockRejectedValue(new TypeError("network unavailable"));
  await expect(checkMerchantResume(fetch, path, opened, signal, () => true))
    .resolves.toMatchObject({ access: "unverified" });
  expect(fetch).toHaveBeenCalledTimes(4);
});
