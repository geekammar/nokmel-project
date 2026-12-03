import { defineConfig, devices } from "@playwright/test";

const catalogDatabaseUrl = process.env.E2E_DATABASE_URL;
const catalogOrigin = "http://127.0.0.1:3101";
const managedBotDatabaseUrl = process.env.UX01_E2E_DATABASE_URL;
const managedBotOrigin = "http://127.0.0.1:3102";

// Synthetic fixtures only: fake manager tokens/secrets matching the managed-bot
// configuration format. No real Telegram credentials are ever used.
const managedBotEnv = (dbUrl: string) => ({
  DATABASE_URL: dbUrl,
  APP_ORIGIN: managedBotOrigin,
  BUILD_SHA: "",
  VERCEL_GIT_COMMIT_SHA: "",
  NOKMEL_E2E: "1",
  TELEGRAM_MANAGED_BOTS_ENABLED: "true",
  TELEGRAM_DIRECT_CREATION_ENABLED: "true",
  TELEGRAM_LINKING_APPROVED: "true",
  TELEGRAM_NOTIFICATION_BOT_APPROVED: "true",
  TELEGRAM_STOREFRONT_MANAGER_TOKEN: `10001:${"A".repeat(35)}`,
  TELEGRAM_MERCHANT_MANAGER_TOKEN: `10002:${"B".repeat(35)}`,
  TELEGRAM_STOREFRONT_MANAGER_WEBHOOK_SECRET: "S".repeat(43),
  TELEGRAM_MERCHANT_MANAGER_WEBHOOK_SECRET: "M".repeat(43),
  TELEGRAM_WEBHOOK_ORIGIN: "https://telegram.example.test",
  CHANNEL_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
});

export default defineConfig({
  testDir: "./tests/browser",
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:3100" },
  projects: [
    {
      name: "chromium",
      testIgnore: /catalog\.spec\.ts|catalog01\.spec\.ts|ux02-shell\.spec\.ts|ux03-home\.spec\.ts|ux04-settings\.spec\.ts|managed-bot-(resume|direct)\.spec\.ts/,
      use: { baseURL: "http://127.0.0.1:3100" },
    },
    ...(catalogDatabaseUrl
      ? [
          {
            name: "catalog",
            testMatch: /(admin|catalog01|catalog|ux02-shell|ux03-home|ux04-settings)\.spec\.ts/,
            use: { baseURL: catalogOrigin },
          },
        ]
      : []),
    ...(managedBotDatabaseUrl
      ? [
          {
            name: "managed-bot",
            testMatch: /managed-bot-(resume|direct)\.spec\.ts/,
            use: { baseURL: managedBotOrigin },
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
    ...(managedBotDatabaseUrl
      ? [
          {
            command: "pnpm dev --hostname 127.0.0.1 --port 3102",
            url: `${managedBotOrigin}/api/healthz`,
            env: managedBotEnv(managedBotDatabaseUrl),
            reuseExistingServer: false,
            timeout: 120_000,
          },
        ]
      : []),
  ],
});
