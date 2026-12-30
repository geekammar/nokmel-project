import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiClientError,
  canReloadSafely,
  clearAllUncertainOperations,
  clearUncertainOperation,
  getUncertainEpoch,
  hasOtherScopeUncertainOperation,
  hasPendingStoreWrite,
  hasUncertainHoldId,
  hasUncertainOperation,
  postJson,
  setUncertainOperation,
} from "../../src/ui/api";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function collectFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...collectFiles(full));
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
  clearAllUncertainOperations();
});

describe("MERCHANT-V2-PRE-MERGE: managed-bot reload guard & deferred postJson epoch safety", () => {
  it("A/B/C/D: enforces tab-global canReloadSafely across stores, pending writes, and security reauth", async () => {
    clearAllUncertainOperations();
    const epoch0 = getUncertainEpoch();

    // A: No unresolved holds and no pending writes -> safe to refresh route state.
    expect(canReloadSafely("store-b")).toBe(true);

    // B: Store A has an uncertain hold while merchant is operating in Store B.
    setUncertainOperation({ id: "hold-store-a", scope: "store-a", domain: "orders" }, epoch0);
    expect(hasUncertainOperation("store-b")).toBe(false);
    expect(hasOtherScopeUncertainOperation("store-b")).toBe(true);
    expect(canReloadSafely("store-b")).toBe(false);
    expect(hasUncertainHoldId("hold-store-a")).toBe(true);

    // Resolving Store A restores safety when no pending writes exist.
    clearUncertainOperation("hold-store-a", epoch0);
    expect(canReloadSafely("store-b")).toBe(true);

    // C: Another HTTP mutation is still pending -> canReloadSafely must return false.
    const inflight = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => inflight.promise));
    const req = postJson<{ ok: boolean }>("/api/stores/store-b/settings", { nameEn: "X" });
    expect(hasPendingStoreWrite()).toBe(true);
    expect(canReloadSafely("store-b")).toBe(false);
    inflight.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await req;
    expect(hasPendingStoreWrite()).toBe(false);
    expect(canReloadSafely("store-b")).toBe(true);

    // D: Security reauthorization unconditionally clears holds and bumps epoch.
    setUncertainOperation({ id: "hold-before-reauth", scope: "store-a", domain: "telegram" }, epoch0);
    clearAllUncertainOperations();
    expect(getUncertainEpoch()).toBeGreaterThan(epoch0);
    expect(hasUncertainHoldId("hold-before-reauth")).toBe(false);
    expect(canReloadSafely("store-a")).toBe(true);
  });

  it("forbids unguarded window.location.reload() anywhere in src/ui/merchant-v2", () => {
    const offenders: string[] = [];
    for (const file of collectFiles("src/ui/merchant-v2")) {
      const src = readFileSync(file, "utf8");
      if (/\blocation\.reload\s*\(/.test(src)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it("handles late HTTP 200 success after epoch change without resurrecting holds or leaking pending count", async () => {
    clearAllUncertainOperations();
    const d = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => d.promise));

    const epochBefore = getUncertainEpoch();
    const promise = postJson<{ ok: boolean }>(
      "/api/stores/store-alpha/products/p1",
      { name: "Late Success" },
      { uncertainHold: { id: "late-success-hold", scope: "store-alpha", domain: "catalog" } },
    );
    expect(hasPendingStoreWrite()).toBe(true);

    // Session invalidation / logout / reauth occurs while HTTP request is in flight.
    clearAllUncertainOperations();
    expect(getUncertainEpoch()).toBeGreaterThan(epochBefore);

    d.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await expect(promise).resolves.toEqual({ ok: true });
    expect(hasPendingStoreWrite()).toBe(false);
    expect(hasUncertainHoldId("late-success-hold")).toBe(false);
    expect(hasUncertainOperation("store-alpha")).toBe(false);
  });

  it("handles late network failure after epoch change without resurrecting stale hold", async () => {
    clearAllUncertainOperations();
    const d = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => d.promise));

    const promise = postJson(
      "/api/stores/store-alpha/settings",
      { nameEn: "Late Fail" },
      { uncertainHold: { id: "late-net-hold", scope: "store-alpha", domain: "settings" } },
    );
    expect(hasPendingStoreWrite()).toBe(true);

    clearAllUncertainOperations();
    d.reject(new TypeError("Failed to fetch"));

    await expect(promise).rejects.toMatchObject({ name: "ApiClientError", code: "network" });
    expect(hasPendingStoreWrite()).toBe(false);
    expect(hasUncertainHoldId("late-net-hold")).toBe(false);
    expect(hasUncertainOperation("store-alpha")).toBe(false);
  });

  it("handles late HTTP 500 internal error after epoch change and prevents old response clearing new hold", async () => {
    clearAllUncertainOperations();
    const d1 = deferred<Response>();
    const d2 = deferred<Response>();
    const fetchMock = vi.fn()
      .mockImplementationOnce(() => d1.promise)
      .mockImplementationOnce(() => d2.promise);
    vi.stubGlobal("fetch", fetchMock);

    const epoch1 = getUncertainEpoch();
    const req1 = postJson(
      "/api/stores/store-alpha/orders/o1/command",
      { action: "accept" },
      { uncertainHold: { id: "shared-op-id", scope: "store-alpha", domain: "orders" } },
    );
    expect(hasPendingStoreWrite()).toBe(true);

    // Epoch boundary (logout/reauth).
    clearAllUncertainOperations();
    const epoch2 = getUncertainEpoch();
    expect(epoch2).toBeGreaterThan(epoch1);

    // New session creates a fresh hold with the same logical ID.
    setUncertainOperation({ id: "shared-op-id", scope: "store-alpha", domain: "orders" }, epoch2);
    const req2 = postJson(
      "/api/stores/store-beta/settings",
      { nameEn: "Active" },
    );
    expect(hasPendingStoreWrite()).toBe(true);

    // Late 500 from epoch 1 settles; stale clear with epoch1 MUST be an atomic no-op.
    d1.resolve(new Response(JSON.stringify({ error: { code: "internal" } }), { status: 500 }));
    await expect(req1).rejects.toBeInstanceOf(ApiClientError);
    clearUncertainOperation("shared-op-id", epoch1);
    expect(hasUncertainHoldId("shared-op-id")).toBe(true);
    expect(hasPendingStoreWrite()).toBe(true);

    // Active request in epoch 2 settles cleanly -> pending count reaches 0 accurately.
    d2.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await expect(req2).resolves.toEqual({ ok: true });
    expect(hasPendingStoreWrite()).toBe(false);
    expect(hasUncertainHoldId("shared-op-id")).toBe(true);
  });
});
