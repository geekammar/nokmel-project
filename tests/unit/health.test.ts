import { afterEach, expect, test, vi } from "vitest";
import { GET } from "../../src/app/api/healthz/route";

afterEach(() => vi.unstubAllEnvs());

test("reports the verified deployment revision without caching", async () => {
  const sha = "a".repeat(40);
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", sha);
  vi.stubEnv("BUILD_SHA", "b".repeat(40));
  const response = GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({ service: "nokmel", status: "ok", sha });
});

test.each([undefined, "local", "deadbeef"])("does not claim a deployment revision for %s", async (value) => {
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", undefined);
  vi.stubEnv("BUILD_SHA", value);
  expect(await GET().json()).toEqual({ service: "nokmel", status: "ok", sha: null });
});
