import { expect, test } from "vitest";
import { assertReturnPath } from "../../src/http/return-path";

test("accepts the store workspace path with the known section parameter", () => {
  expect(assertReturnPath("/ar/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111", "ar"))
    .toBe("/ar/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111");
  expect(assertReturnPath(
    "/ar/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111?return=storefront", "ar",
  )).toBe("/ar/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111?return=storefront");
  expect(assertReturnPath(
    "/en/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111?return=merchant", "en",
  )).toBe("/en/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111?return=merchant");
});

test("accepts the UX-02 Telegram settings destination for the same sections", () => {
  expect(assertReturnPath(
    "/ar/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111/settings/telegram?return=storefront", "ar",
  )).toBe("/ar/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111/settings/telegram?return=storefront");
  expect(assertReturnPath(
    "/en/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111/settings/telegram?return=merchant", "en",
  )).toBe("/en/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111/settings/telegram?return=merchant");
});

test("rejects external, absolute, admin and cross-locale destinations", () => {
  expect(assertReturnPath("https://evil.example/x", "ar")).toBeNull();
  expect(assertReturnPath("//evil.example/x", "ar")).toBeNull();
  expect(assertReturnPath("http://nokmel.invalid/ar/app", "ar")).toBeNull();
  expect(assertReturnPath("/ar/app/stores/abc", "en")).toBeNull();
  expect(assertReturnPath("/ar/admin/stores/abc", "ar")).toBeNull();
  expect(assertReturnPath("/ar/app", "ar")).toBeNull();
  expect(assertReturnPath("app/stores/abc", "ar")).toBeNull();
  expect(assertReturnPath("", "ar")).toBeNull();
  expect(assertReturnPath(null, "ar")).toBeNull();
  expect(assertReturnPath(42, "ar")).toBeNull();
});

test("rejects fragments, unknown queries, slashes and control characters", () => {
  expect(assertReturnPath("/ar/app/stores/abc#channel-title", "ar")).toBeNull();
  expect(assertReturnPath("/ar/app/stores/abc?return=other", "ar")).toBeNull();
  expect(assertReturnPath("/ar/app/stores/abc?return=storefront&x=1", "ar")).toBeNull();
  expect(assertReturnPath("/ar/app//stores/abc", "ar")).toBeNull();
  expect(assertReturnPath("/ar/app/stores/abc\\..\\evil", "ar")).toBeNull();
  expect(assertReturnPath("/ar/app/stores/abc\u0000", "ar")).toBeNull();
  expect(assertReturnPath(`/ar/app/${"a".repeat(600)}`, "ar")).toBeNull();
});

test("preserves a supported preview language only on a store preview path", () => {
  const preview = "/ar/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111/preview";
  expect(assertReturnPath(`${preview}?lang=en`, "ar")).toBe(`${preview}?lang=en`);
  expect(assertReturnPath(`${preview}?lang=fr`, "ar")).toBeNull();
  expect(assertReturnPath(`${preview}?lang=en&lang=ar`, "ar")).toBeNull();
  expect(assertReturnPath(`${preview}/extra?lang=en`, "ar")).toBeNull();
});

test("preserves only the supported order filters and cursor on the store order list", () => {
  const orders = "/en/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111/orders";
  for (const query of ["?view=attention", "?view=transfers&orderCursor=abc-_123", "?orderCursor=abc-_123"]) {
    expect(assertReturnPath(orders + query, "en")).toBe(orders + query);
    expect(assertReturnPath(orders + "/detail" + query, "en")).toBeNull();
    expect(assertReturnPath(orders + query, "ar")).toBeNull();
  }
  for (const query of [
    "?view=unknown",
    "?view=attention&view=transfers",
    "?view=attention&orderCursor=abc&orderCursor=def",
    "?view=attention&extra=1",
    "?orderCursor=abc%2Fdef",
    `?orderCursor=${"a".repeat(257)}`,
  ]) {
    expect(assertReturnPath(orders + query, "en")).toBeNull();
  }
});

test("preserves focused creation and category return only on their catalog routes", () => {
  const products = "/ar/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111/products";
  const create = products + "?new=1";
  const categories = products + "/categories?from=product";
  expect(assertReturnPath(create, "ar")).toBe(create);
  expect(assertReturnPath(categories, "ar")).toBe(categories);
  expect(assertReturnPath(create, "en")).toBeNull();
  expect(assertReturnPath(products + "?from=product", "ar")).toBeNull();
  expect(assertReturnPath(products + "/categories?new=1", "ar")).toBeNull();
  expect(assertReturnPath(create + "&new=1", "ar")).toBeNull();
});

test("preserves the conversation pagination context after login", () => {
  const inbox = "/en/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111/conversations";
  const thread = inbox + "/7a0bc9d0-2c6e-4d5a-8f2b-222222222222";
  for (const path of [
    inbox + "?cursor=abc-_123",
    thread + "?cursor=abc-_123",
    thread + "?inboxCursor=def",
    thread + "?cursor=abc-_123&inboxCursor=def",
  ]) {
    expect(assertReturnPath(path, "en")).toBe(path);
    expect(assertReturnPath(path, "ar")).toBeNull();
  }
  expect(assertReturnPath(inbox + "?inboxCursor=def", "en")).toBeNull();
  expect(assertReturnPath(thread + "?cursor=def&cursor=abc", "en")).toBeNull();
  expect(assertReturnPath(thread + "?cursor=abc&view=attention", "en")).toBeNull();
});
