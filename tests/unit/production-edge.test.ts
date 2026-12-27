import { afterEach, expect, test, vi } from "vitest";
import { productionEdgeAllowed, requiresProductionEdge, PRODUCTION_EDGE_HEADER } from "../../src/http/production-edge";
afterEach(() => vi.unstubAllEnvs());
function setup() {
  Object.entries({NODE_ENV:"production", NOKMEL_DEPLOYMENT_ENV:"production", NOKMEL_STAGING_ACCESS_ENABLED:"false",
    RENDER_SERVICE_ID:"srv-productionfixture", NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID:"srv-productionfixture",
    APP_ORIGIN:"https://app.example.test", NOKMEL_PRODUCTION_DISCOVERY_APP_ORIGIN:"https://app.example.test",
    TELEGRAM_WEBHOOK_ORIGIN:"https://telegram.example.test", NOKMEL_PRODUCTION_EDGE_SECRET:"P".repeat(43),
  }).forEach(([k,v]) => vi.stubEnv(k,v));
}
function req(pathname: string, host: string, method = "GET", proof = "P".repeat(43)) {
  return {pathname, method, search:"", headers:new Headers({host,"x-forwarded-proto":"https",
    [PRODUCTION_EDGE_HEADER]:proof,"x-telegram-bot-api-secret-token":"T".repeat(43)})};
}
test("Production app and webhook are fenced by the matching host and edge proof", () => {
  setup();
  expect(requiresProductionEdge()).toBe(true);
  expect(productionEdgeAllowed(req("/ar/app", "app.example.test"))).toBe(true);
  expect(productionEdgeAllowed(req("/ar/app", "telegram.example.test"))).toBe(false);
  expect(productionEdgeAllowed(req("/ar/app", "app.example.test", "GET", ""))).toBe(false);
  expect(productionEdgeAllowed(req("/ar/app", "origin.onrender.com"))).toBe(false);
  const path = "/api/channels/managed/telegram/storefront/webhook";
  expect(productionEdgeAllowed(req(path,"telegram.example.test","POST"))).toBe(true);
  expect(productionEdgeAllowed(req(path,"app.example.test","POST"))).toBe(false);
  expect(productionEdgeAllowed(req(path,"telegram.example.test","GET"))).toBe(false);
  expect(productionEdgeAllowed({...req(path,"telegram.example.test","POST"), search:"?x=1"})).toBe(false);
  expect(productionEdgeAllowed(req(path,"telegram.example.test","POST","X".repeat(43)))).toBe(false);
  vi.stubEnv("NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID","srv-other");
  expect(productionEdgeAllowed(req("/ar/app","app.example.test"))).toBe(false);
});
test("Stage is unchanged, health checks remain available on Production", () => {
  setup();
  expect(productionEdgeAllowed(req("/api/healthz","origin.onrender.com","GET",""))).toBe(true);
  vi.stubEnv("NOKMEL_DEPLOYMENT_ENV","staging");
  vi.stubEnv("NOKMEL_PRODUCTION_DISCOVERY_SERVICE_ID",undefined);
  expect(requiresProductionEdge()).toBe(false);
});
