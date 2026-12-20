import { afterEach, expect, test, vi } from "vitest";
import { deploymentRevision } from "../../src/shared/deployment-revision";

afterEach(() => vi.unstubAllEnvs());
test("only exposes a public, full release commit; unknown deployments stay unversioned", () => {
  for (const key of ["RENDER_GIT_COMMIT", "VERCEL_GIT_COMMIT_SHA", "BUILD_SHA"]) vi.stubEnv(key, undefined);
  expect(deploymentRevision()).toBeNull();
  vi.stubEnv("BUILD_SHA", "not-a-release");
  expect(deploymentRevision()).toBeNull();
  vi.stubEnv("BUILD_SHA", "b".repeat(40));
  expect(deploymentRevision()).toBe("b".repeat(40));
  vi.stubEnv("RENDER_GIT_COMMIT", "A".repeat(40));
  expect(deploymentRevision()).toBe("a".repeat(40));
  vi.stubEnv("RENDER_GIT_COMMIT", "unexpected-value");
  expect(deploymentRevision()).toBeNull();
});

test("known-offline store writes never call fetch or replay on reconnect", async () => {
  const { postJson } = await import("../../src/ui/api");
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("navigator", { onLine: false });
  try {
    await expect(postJson("/api/stores/test/settings", {})).rejects.toMatchObject({ code: "offline_before_send" });
    vi.stubGlobal("navigator", { onLine: true });
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

test("voluntary reopen observes pending store writes until their response is handled", async () => {
  const { postJson, hasPendingStoreWrite } = await import("../../src/ui/api");
  let complete!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(resolve => { complete = resolve; })));
  vi.stubGlobal("navigator", { onLine: true });
  try {
    const saving = postJson("/api/stores/test/settings", {});
    expect(hasPendingStoreWrite()).toBe(true);
    complete(Response.json({ saved: true }));
    await saving;
    expect(hasPendingStoreWrite()).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("an account boundary erases private product snapshots but preserves safe reconciliation and unrelated storage", async () => {
  const { redactMerchantTabDrafts, reviewedProductsRequired } = await import("../../src/ui/merchant-tab-privacy");
  const { decodeQuickAttempt } = await import("../../src/ui/quick-product-workflow");
  const namespace = "nokmel:quick-product:fixture-user:fixture-store";
  const data = new Map([
    [namespace, "private catalog text"], [namespace + ":images", "private image references"],
    [namespace + ":recovery", "original pending product and operation data"], ["unrelated", "keep"],
  ]);
  const storage: Storage = {
    clear() { data.clear(); }, getItem: (k: string) => data.get(k) ?? null,
    get length() { return data.size; }, key: (i: number) => [...data.keys()][i] ?? null,
    removeItem(k: string) { data.delete(k); }, setItem(k: string, v: string) { data.set(k, v); },
  };
  redactMerchantTabDrafts(storage);
  expect([...data.entries()]).toEqual([[namespace + ":recovery", reviewedProductsRequired], ["unrelated", "keep"]]);
  expect(decodeQuickAttempt(reviewedProductsRequired)).toBeNull();
});
