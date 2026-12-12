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
