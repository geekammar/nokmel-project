import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { proxy } from "../../src/proxy";
import { assertFounderDestination, founderLoginHref, FOUNDER_RETURN_CONTEXT_HEADER } from "../../src/http/return-path";
import { buildFounderLocaleHref } from "../../src/ui/founder-locale-switch";
import { FOUNDER_CONTEXT_MAX, parseBackQuery, parseDiscoveryTab } from "../../src/ui/merchant-discovery-view";

test("proxy replaces spoofed context with the actual validated Founder path", () => {
  const target = "/en/admin/merchants?segment=S1";
  const response = proxy(new NextRequest("https://nokmel.invalid" + target, {
    headers: { [FOUNDER_RETURN_CONTEXT_HEADER]: "/en/admin" },
  }));
  expect(response.headers.get("x-middleware-request-" + FOUNDER_RETURN_CONTEXT_HEADER)).toBe(target);
});

test("proxy drops spoofed context on non-Founder routes", () => {
  const response = proxy(new NextRequest("https://nokmel.invalid/en/app", {
    headers: { [FOUNDER_RETURN_CONTEXT_HEADER]: "/en/admin" },
  }));
  expect(response.headers.get("x-middleware-request-" + FOUNDER_RETURN_CONTEXT_HEADER)).toBeNull();
});

test("profile context is tab-specific and the login destination is bounded", () => {
  const path = "/en/admin/merchants/7a0bc9d0-2c6e-4d5a-8f2b-111111111111";
  expect(assertFounderDestination(path + "?tab=notes&noteKind=follow_up", "en")).toBe(path + "?tab=notes&noteKind=follow_up");
  expect(assertFounderDestination(path + "?tab=journey&noteKind=follow_up", "en")).toBeNull();
  expect(founderLoginHref("en", "//evil.invalid")).toBe("/en/admin/login");
});

test("proxy preserves validated store directory cursors and strips invalid store cursors", () => {
  const storeCursor = Buffer.from(
    JSON.stringify({ createdAt: "2026-12-12T10:00:00.000Z", id: "7a0bc9d0-2c6e-4d5a-8f2b-111111111111" }),
    "utf8",
  ).toString("base64url");
  const validPath = `/en/admin/stores?cursor=${storeCursor}`;
  const validResponse = proxy(new NextRequest(`https://nokmel.invalid${validPath}`));
  expect(validResponse.headers.get("x-middleware-request-" + FOUNDER_RETURN_CONTEXT_HEADER)).toBe(validPath);

  const invalidResponse = proxy(new NextRequest("https://nokmel.invalid/en/admin/stores?cursor=bad-cursor&unknown=1"));
  expect(invalidResponse.headers.get("x-middleware-request-" + FOUNDER_RETURN_CONTEXT_HEADER)).toBe("/en/admin/stores");
});

test("cross-consistency checks for Founder query contexts, locale switching and intentional divergences", () => {
  const profileId = "7a0bc9d0-2c6e-4d5a-8f2b-111111111111";
  const arabicSearch = "q=%D8%A8%D9%82%D8%A7%D9%84%D8%A9+%2342&pilotState=participating";
  const directoryPath = `/en/admin/merchants?${arabicSearch}`;

  // Arabic + encoded literal '#' survives return-path, nested back, and locale switch.
  expect(assertFounderDestination(directoryPath, "en")).toBe(directoryPath);
  const back = encodeURIComponent(arabicSearch);
  const profilePath = `/en/admin/merchants/${profileId}?tab=overview&back=${back}`;
  expect(assertFounderDestination(profilePath, "en")).toBe(profilePath);
  expect(parseBackQuery(arabicSearch)).toBe(arabicSearch);
  expect(buildFounderLocaleHref(`/en/admin/merchants/${profileId}`, `tab=overview&back=${back}`, "ar"))
    .toBe(`/ar/admin/merchants/${profileId}?tab=overview&back=${back}`);

  // Invalid/unknown/duplicate parameters rejected or sanitized consistently.
  expect(assertFounderDestination(`/en/admin/merchants?segment=INVALID`, "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/merchants?segment=S1&segment=S2`, "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/merchants?unknown=1`, "en")).toBeNull();
  expect(buildFounderLocaleHref("/en/admin/merchants", "segment=S1&unknown=1", "ar"))
    .toBe("/ar/admin/merchants?segment=S1");

  // Intentional divergence: return-path rejects scope=store without storeId (picker state).
  expect(assertFounderDestination("/en/admin/audit?scope=store", "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/audit?scope=store&storeId=${profileId}`, "en"))
    .toBe(`/en/admin/audit?scope=store&storeId=${profileId}`);

  // Tab-specific filters enforced consistently with parseDiscoveryTab.
  expect(parseDiscoveryTab("bogus")).toBe("overview");
  expect(assertFounderDestination(`/en/admin/merchants/${profileId}?tab=value&valueMetric=lost_orders`, "en"))
    .toBe(`/en/admin/merchants/${profileId}?tab=value&valueMetric=lost_orders`);
  expect(assertFounderDestination(`/en/admin/merchants/${profileId}?tab=notes&valueMetric=lost_orders`, "en")).toBeNull();

  // Maximum-length Arabic search with filters stays within FOUNDER_CONTEXT_MAX and valid login URL.
  const maxQuery = `q=${encodeURIComponent("م".repeat(100))}&segment=S1&primaryChannel=telegram&pilotState=participating&followUp=due&followUpFrom=2026-12-01&followUpThrough=2026-12-31`;
  const maxProfile = `/en/admin/merchants/${profileId}?tab=overview&back=${encodeURIComponent(maxQuery)}`;
  expect(maxProfile.length).toBeLessThanOrEqual(FOUNDER_CONTEXT_MAX);
  expect(assertFounderDestination(maxProfile, "en")).toBe(maxProfile);
  const loginHref = founderLoginHref("en", maxProfile);
  expect(loginHref.startsWith("/en/admin/login?next=")).toBe(true);
  expect(loginHref.length).toBeLessThan(12_000);
});
