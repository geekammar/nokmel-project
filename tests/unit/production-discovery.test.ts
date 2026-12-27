import { afterEach, describe, expect, test, vi } from "vitest";
import { isDiscoveryOnboardingEnabled, isDiscoveryProductionEnabled, isDiscoveryService, isDiscoveryStagingService } from "../../src/shared/staging-discovery";
import { conversationsEnabled } from "../../src/modules/conversations/availability";

const env = {
  NODE_ENV: "production",
  NOKMEL_DEPLOYMENT_ENV: "production",
  NOKMEL_STAGING_ACCESS_ENABLED: "false",
  RENDER_SERVICE_ID: "srv-production123",
  NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID: "srv-production123",
  APP_ORIGIN: "https://production.example.test",
  NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN: "https://production.example.test",
  NOKMEL_PRODUCTION_DISCOVERY_ENABLED: "true",
  TELEGRAM_MANAGED_BOTS_ENABLED: "true",
  CONVERSATIONS_ENABLED: "true",
  CONVERSATIONS_PILOT_STORE_IDS: "",
};
const store = "12345678-abcd-4000-8000-123456789abc";
function setup() {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
}
afterEach(() => vi.unstubAllEnvs());

describe("Production Discovery", () => {
  test("uses its own exact identity, not the Stage profile or a merchant allowlist", () => {
    setup();
    expect(isDiscoveryProductionEnabled()).toBe(true);
    expect(isDiscoveryStagingService()).toBe(false);
    expect(isDiscoveryOnboardingEnabled()).toBe(true);
    expect(conversationsEnabled(store)).toBe(true);
    expect(conversationsEnabled("not-a-uuid")).toBe(false);
    vi.stubEnv("CONVERSATIONS_ENABLED", "false");
    expect(conversationsEnabled(store)).toBe(false);
    vi.stubEnv("NOKMEL_PRODUCTION_DISCOVERY_ENABLED", "false");
    expect(isDiscoveryOnboardingEnabled()).toBe(false);
    expect(isDiscoveryService()).toBe(true);
  });
  test.each([
    ["NODE_ENV", "test"],
    ["NOKMEL_DEPLOYMENT_ENV", "staging"],
    ["NOKMEL_STAGING_ACCESS_ENABLED", "true"],
    ["NOKMEL_STAGING_TELEGRAM_INGRESS_MODE", "discovery"],
    ["NOKMEL_STAGING_MANAGED_BOTS_SERVICE_ID", "srv-stage"],
    ["RENDER_SERVICE_ID", "srv-dcj6akuc6qcc73af6skg"],
    ["NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID", "srv-other"],
    ["APP_ORIGIN", "https://nokmel-rnd02c-staging.onrender.com"],
    ["NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN", "https://other.example.test"],
    ["NOKMEL_PRODUCTION_DISCOVERY_ENABLED", "false"],
  ])("rejects mixed or incomplete Production profile: %s", (key, value) => {
    setup();
    vi.stubEnv(key, value);
    expect(isDiscoveryProductionEnabled()).toBe(false);
    expect(isDiscoveryOnboardingEnabled()).toBe(false);
    expect(conversationsEnabled(store)).toBe(false);
  });
});
