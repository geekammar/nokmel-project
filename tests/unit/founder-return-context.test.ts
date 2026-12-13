import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import { proxy } from "../../src/proxy";
import { assertFounderDestination, founderLoginHref, FOUNDER_RETURN_CONTEXT_HEADER } from "../../src/http/return-path";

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
