import { afterEach, expect, test, vi } from "vitest";
import { isDiscoveryStagingService, isDiscoveryProductionService } from "../../src/shared/staging-discovery";
import { stagingManagedEnrollment } from "../../src/shared/staging-managed";
import { mediaUploadPolicy } from "../../src/modules/media/validation";

const origin = "https://staging.nokmel.tech";
const service = "srv-dcj6akuc6qcc73af6skg";

afterEach(() => vi.unstubAllEnvs());

test("Discovery recognizes both exact Stage origins, not arbitrary hosts or services", () => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV", "staging");
  vi.stubEnv("NOKMEL_STAGING_ACCESS_ENABLED", "true");
  vi.stubEnv("RENDER_SERVICE_ID", service);
  vi.stubEnv("APP_ORIGIN", origin);
  expect(isDiscoveryStagingService()).toBe(true);
  vi.stubEnv("APP_ORIGIN", "https://nokmel-rnd02c-staging.onrender.com");
  expect(isDiscoveryStagingService()).toBe(true);
  vi.stubEnv("APP_ORIGIN", "https://staging.nokmel.tech.evil.example");
  expect(isDiscoveryStagingService()).toBe(false);
  vi.stubEnv("APP_ORIGIN", origin);
  vi.stubEnv("RENDER_SERVICE_ID", "srv-other");
  expect(isDiscoveryStagingService()).toBe(false);
});

test("the custom preview does not enable external Telegram enrollment", () => {
  const env = {
    NODE_ENV: "production",
    NOKMEL_DEPLOYMENT_ENV: "staging",
    NOKMEL_STAGING_ACCESS_ENABLED: "true",
    NOKMEL_STAGING_BROWSER_ACCESS: "app-auth",
    RENDER_SERVICE_ID: service,
    NOKMEL_STAGING_BROWSER_RENDER_SERVICE_ID: service,
    APP_ORIGIN: origin,
    NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID: service,
    NOKMEL_STAGING_MANAGED_BOTS_ENABLED: "true",
    NOKMEL_STAGING_MANAGED_BOTS_WEBHOOK_ORIGIN: origin,
    NOKMEL_STAGING_TELEGRAM_INGRESS_MODE: "discovery",
  };
  for (const [k,v] of Object.entries(env)) vi.stubEnv(k,v);
  expect(stagingManagedEnrollment()).toBeNull();
});

test("the custom Stage origin cannot be interpreted as Production Discovery or media", () => {
  const env = {
    NODE_ENV: "production",
    NOKMEL_DEPLOYMENT_ENV: "production",
    NOKMEL_STAGING_ACCESS_ENABLED: "false",
    RENDER_SERVICE_ID: "srv-other",
    APP_ORIGIN: origin,
    NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID: "srv-other",
    NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN: origin,
    NOKMEL_PRODUCTION_MEDIA_SERVICE_ID: "srv-other",
    MEDIA_UPLOAD_MODE: "database-production-pilot",
    MEDIA_PRODUCTION_PILOT_APPROVED: "true",
  };
  for (const [k,v] of Object.entries(env)) vi.stubEnv(k,v);
  expect(isDiscoveryProductionService()).toBe(false);
  expect(mediaUploadPolicy("00000000-0000-4000-8000-000000000001")).toBeNull();
});
