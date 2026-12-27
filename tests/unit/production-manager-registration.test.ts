import { afterEach, expect, test, vi } from "vitest";
import { productionRegistrationProbes } from "../../scripts/register-telegram-managers";
afterEach(() => vi.unstubAllEnvs());
function setup() {
  Object.entries({NODE_ENV:"production",NOKMEL_DEPLOYMENT_ENV:"production",NOKMEL_STAGING_ACCESS_ENABLED:"false",
    RENDER_SERVICE_ID:"srv-productionfixture",NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID:"srv-productionfixture",
    APP_ORIGIN:"https://app.example.test",NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN:"https://app.example.test",
    RENDER_EXTERNAL_URL:"https://productionfixture.onrender.com",TELEGRAM_WEBHOOK_ORIGIN:"https://telegram.example.test",
    NOKMEL_PRODUCTION_DISCOVERY_ENABLED:"false",NOKMEL_PRODUCTION_EDGE_SECRET:"P".repeat(43),
    NOKMEL_PRODUCTION_STOREFRONT_MANAGER_WEBHOOK_SECRET:"S".repeat(43),
  }).forEach(([k,v]) => vi.stubEnv(k,v));
}
test("only negative public probes, no real provider secret or edge proof", () => {
  setup();
  const probes=productionRegistrationProbes("storefront","https://telegram.example.test");
  expect(probes.map(p=>[new URL(p.path).hostname,p.expectStatus])).toEqual([
    ["telegram.example.test",403],["app.example.test",404],["productionfixture.onrender.com",403],
  ]);
  for(const p of probes) {
    expect(p.edgeProof).toBeNull();
    expect(p.secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(p.secret).not.toBe("S".repeat(43));
    expect(p.secret).not.toBe("P".repeat(43));
  }
});
test("wrong deployment or armed onboarding denies registration preflight", () => {
  setup();
  vi.stubEnv("NOKMEL_PRODUCTION_DISCOVERY_ENABLED","true");
  expect(()=>productionRegistrationProbes("merchant","https://telegram.example.test")).toThrow("manager_production_scope_invalid");
  vi.stubEnv("NOKMEL_PRODUCTION_DISCOVERY_ENABLED","false");
  vi.stubEnv("RENDER_SERVICE_ID","srv-dcj6akuc6qcc73af6skg");
  expect(()=>productionRegistrationProbes("merchant","https://telegram.example.test")).toThrow("manager_production_scope_invalid");
});
