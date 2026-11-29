import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/browser",
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:3100" },
  webServer: {
    command: "pnpm start --hostname 127.0.0.1 --port 3100",
    url: "http://127.0.0.1:3100/api/healthz",
    env: { DATABASE_URL: "", BUILD_SHA: "", VERCEL_GIT_COMMIT_SHA: "" },
    reuseExistingServer: false,
  },
});
