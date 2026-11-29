import { defineConfig, devices } from "@playwright/test";

const catalogDatabaseUrl = process.env.E2E_DATABASE_URL;
const catalogOrigin = "http://127.0.0.1:3101";

export default defineConfig({
  testDir: "./tests/browser",
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:3100" },
  projects: [
    {
      name: "chromium",
      testIgnore: /catalog\.spec\.ts/,
      use: { baseURL: "http://127.0.0.1:3100" },
    },
    ...(catalogDatabaseUrl
      ? [
          {
            name: "catalog",
            testMatch: /catalog\.spec\.ts/,
            use: { baseURL: catalogOrigin },
          },
        ]
      : []),
  ],
  webServer: [
    {
      command: "pnpm start --hostname 127.0.0.1 --port 3100",
      url: "http://127.0.0.1:3100/api/healthz",
      env: { DATABASE_URL: "", BUILD_SHA: "", VERCEL_GIT_COMMIT_SHA: "" },
      reuseExistingServer: false,
    },
    ...(catalogDatabaseUrl
      ? [
          {
            command: "pnpm dev --hostname 127.0.0.1 --port 3101",
            url: `${catalogOrigin}/api/healthz`,
            env: {
              DATABASE_URL: catalogDatabaseUrl,
              APP_ORIGIN: catalogOrigin,
              BUILD_SHA: "",
              VERCEL_GIT_COMMIT_SHA: "",
              MEDIA_UPLOAD_MODE: "database-staging",
              MEDIA_STAGING_APPROVED: "true",
              NOKMEL_E2E: "1",
            },
            reuseExistingServer: false,
            timeout: 120_000,
          },
        ]
      : []),
  ],
});
