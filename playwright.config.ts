import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";

const catalogDatabaseUrl = process.env.E2E_DATABASE_URL;
const catalogOrigin = "http://127.0.0.1:3101";
const managedBotDatabaseUrl = process.env.UX01_E2E_DATABASE_URL;
const managedBotOrigin = "http://127.0.0.1:3102";
const conversationsDatabaseUrl = process.env.CONVERSATIONS_E2E_DATABASE_URL;
const conversationsOrigin = "http://127.0.0.1:3103";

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
  NOKMEL_DEPLOYMENT_ENV: "test",
  NOKMEL_TEST_STOREFRONT_MANAGER_USERNAME: "fixturestore_bot",
  NOKMEL_TEST_MERCHANT_MANAGER_USERNAME: "fixturemerchant_bot",
  NOKMEL_TEST_STOREFRONT_MANAGER_ID: "10001",
  NOKMEL_TEST_MERCHANT_MANAGER_ID: "10002",
  NOKMEL_TEST_STOREFRONT_MANAGER_TOKEN: `10001:${"A".repeat(35)}`,
  NOKMEL_TEST_MERCHANT_MANAGER_TOKEN: `10002:${"B".repeat(35)}`,
  NOKMEL_TEST_STOREFRONT_MANAGER_WEBHOOK_SECRET: "S".repeat(43),
  NOKMEL_TEST_MERCHANT_MANAGER_WEBHOOK_SECRET: "M".repeat(43),
  TELEGRAM_WEBHOOK_ORIGIN: "https://telegram.example.test",
  CHANNEL_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
});

const webServers: NonNullable<PlaywrightTestConfig["webServer"]> = [];
// The base server only serves the shared welcome/auth health suite. A
// conversations-only run does not need it, which keeps the dev server and
// Playwright well below the CI runner memory budget.
if (!conversationsDatabaseUrl || catalogDatabaseUrl || managedBotDatabaseUrl) {
  webServers.push({
    command: "pnpm start --hostname 127.0.0.1 --port 3100",
    url: "http://127.0.0.1:3100/api/healthz",
    env: {
      DATABASE_URL: "",
      APP_ORIGIN: "http://127.0.0.1:3100",
      NOKMEL_ROUTE_PROTECTION: "canonical-host",
      BUILD_SHA: "",
      VERCEL_GIT_COMMIT_SHA: "",
    },
    reuseExistingServer: false,
  });
}
if (catalogDatabaseUrl) {
  webServers.push({
    // CI run 52845098010: Turbopack panicked with transient_ref_count underflow
    // after 132 tests, taking down the catalog server. Use Webpack only for
    // this browser fixture in CI; keep local dev and the production build unchanged.
    command: `pnpm dev ${process.env.CI ? "--webpack " : ""}--hostname 127.0.0.1 --port 3101`,
    url: `${catalogOrigin}/api/healthz`,
    env: {
      DATABASE_URL: catalogDatabaseUrl,
      APP_ORIGIN: catalogOrigin,
      // Synthetic known revision enables update/rollback UI coverage.
      BUILD_SHA: "a".repeat(40),
      VERCEL_GIT_COMMIT_SHA: "a".repeat(40),
      RENDER_GIT_COMMIT: "a".repeat(40),
      MEDIA_UPLOAD_MODE: "database-staging",
      MEDIA_STAGING_APPROVED: "true",
      // Isolated synthetic pilot bot ID for M51 Smart eligibility browser verification only.
      TELEGRAM_STOREFRONT_PILOT_BOT_IDS: "999999000001",
      TELEGRAM_RICH_STOREFRONT_ENABLED: "true",
      TELEGRAM_QUANTITY_WIDGET_ENABLED: "true",
      NOKMEL_E2E: "1",
    },
    reuseExistingServer: false,
    timeout: 120_000,
  });
}
if (managedBotDatabaseUrl) {
  webServers.push({
    command: "pnpm dev --hostname 127.0.0.1 --port 3102",
    url: `${managedBotOrigin}/api/healthz`,
    env: managedBotEnv(managedBotDatabaseUrl),
    reuseExistingServer: false,
    timeout: 120_000,
  });
}
if (conversationsDatabaseUrl) {
  webServers.push({
    command: "pnpm dev --hostname 127.0.0.1 --port 3103",
    url: `${conversationsOrigin}/api/healthz`,
    env: {
      DATABASE_URL: conversationsDatabaseUrl,
      APP_ORIGIN: conversationsOrigin,
      BUILD_SHA: "",
      VERCEL_GIT_COMMIT_SHA: "",
      NOKMEL_E2E: "1",
      CONVERSATIONS_ENABLED: "true",
      CHANNEL_SECRET_KEY: Buffer.alloc(32, 7).toString("base64"),
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=./tests/browser/fixtures/conversation-telegram.mjs`.trim(),
      CONVERSATIONS_PILOT_STORE_IDS: process.env.CONVERSATIONS_PILOT_STORE_IDS ?? "",
    },
    reuseExistingServer: false,
    timeout: 120_000,
  });
}

export default defineConfig({
  testDir: "./tests/browser",
  workers: conversationsDatabaseUrl ? 1 : undefined,
  use: { ...devices["Desktop Chrome"], baseURL: "http://127.0.0.1:3100" },
  projects: [
    {
      name: "chromium",
      testIgnore: /catalog\.spec\.ts|catalog01\.spec\.ts|ux02-shell\.spec\.ts|ux03-home\.spec\.ts|ux04-settings\.spec\.ts|conversations\.spec\.ts|managed-bot-(resume|direct)\.spec\.ts/,
      use: { baseURL: "http://127.0.0.1:3100" },
    },
    ...(catalogDatabaseUrl
      ? [
          {
            name: "catalog",
            testMatch: /(catalog01|catalog|ux02-shell|ux03-home|ux04-settings)\.spec\.ts/,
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
    ...(conversationsDatabaseUrl
      ? [
          {
            name: "conversations",
            testMatch: /conversations\.spec\.ts/,
            use: { baseURL: conversationsOrigin },
          },
        ]
      : []),
  ],
  webServer: webServers,
});
