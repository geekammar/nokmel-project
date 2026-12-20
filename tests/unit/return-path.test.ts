import { expect, test } from "vitest";
import { assertFounderDestination, assertFounderReturnPath, assertReturnPath } from "../../src/http/return-path";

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

test("preserves alert history only at its store’s Telegram settings destination", () => {
  for (const locale of ["ar", "en"]) {
    const store = `/${locale}/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111`;
    const target = `${store}/settings/telegram?return=delivery-status`;
    expect(assertReturnPath(target, locale)).toBe(target);
    expect(assertReturnPath(`${store}/settings?return=delivery-status`, locale)).toBeNull();
    expect(assertReturnPath(`${target}&extra=1`, locale)).toBeNull();
  }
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

test("keeps only bounded catalog filters on same-locale catalog destinations", () => {
  const uuid = "7a0bc9d0-2c6e-4d5a-8f2b-111111111111";
  const products = `/ar/app/stores/${uuid}/products`;
  const cursor = Buffer.from(JSON.stringify({ createdAt: "2026-01-10T12:20:00.000Z", id: uuid })).toString("base64url");
  const query = `?q=Catalog+%2B+%26+test&status=draft&productCursor=${cursor}`;
  for (const path of [products, `${products}/categories`, `${products}/${uuid}`]) {
    expect(assertReturnPath(path + query, "ar")).toBe(path + query);
    expect(assertReturnPath(path + query, "en")).toBeNull();
    for (const invalid of [
      "?q=one&q=two", "?q=%00", "?q=", `?q=${"a".repeat(81)}`, "?status=available",
      "?productCursor=not-a-cursor", `${query}&next=https%3A%2F%2Fexample.test`, `${query}&from=unknown`,
    ]) {
      expect(assertReturnPath(path + invalid, "ar")).toBeNull();
    }
  }
  expect(assertReturnPath(`${products}/not-a-product${query}`, "ar")).toBeNull();
});

test("preserves long localized Catalog context without widening unrelated return URLs", () => {
  const uuid = "7a0bc9d0-2c6e-4d5a-8f2b-111111111111";
  const store = `/ar/app/stores/${uuid}`;
  const products = `${store}/products`;
  const cursor = Buffer.from(JSON.stringify({ createdAt: "2026-01-10T12:20:00.000Z", id: uuid })).toString("base64url");
  const q = "ع".repeat(80);
  const context = (search: string, productCursor = cursor) =>
    new URLSearchParams({ q: search, status: "published", productCursor }).toString();
  for (const path of [products, `${products}/categories`, `${products}/${uuid}`]) {
    for (const search of [q, "香".repeat(80)]) {
      const location = `${path}?${context(search)}`;
      expect(location.length).toBeGreaterThan(512);
      expect(assertReturnPath(location, "ar")).toBe(location);
      expect(assertReturnPath(location, "en")).toBeNull();
    }
  }
  const validArabic = context(q);
  for (const destination of [
    `${store}/orders?${validArabic}`,
    `/ar/app/${"a".repeat(512)}`,
    `${products}?${context(q + "ع")}`,
    `${products}?${context(" " + q.slice(1))}`,
    `${products}?${context(q, "not-a-cursor")}`,
    `${products}?${validArabic.replace("%D8", "%d8")}`,
    `${products}?${validArabic}&other=1`,
    `${products}?${validArabic}&q=${"x".repeat(1200)}`,
  ]) {
    expect(assertReturnPath(destination, "ar")).toBeNull();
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
  const cursor = Buffer.from(JSON.stringify({ createdAt: "2026-01-10T12:20:00.000Z", id: "7a0bc9d0-2c6e-4d5a-8f2b-111111111111" })).toString("base64url");
  for (const journey of [create, categories]) {
    const destination = journey + "&" + new URLSearchParams({ q: "ع".repeat(80), status: "draft", productCursor: cursor });
    expect(assertReturnPath(destination, "ar")).toBe(destination);
    expect(assertReturnPath(destination, "en")).toBeNull();
    for (const extra of ["&new=1", "&from=product", "&next=https%3A%2F%2Fexample.test", "&storeId=other"]) {
      expect(assertReturnPath(journey + "&q=tea" + extra, "ar")).toBeNull();
    }
  }
  expect(assertReturnPath(products + "/7a0bc9d0-2c6e-4d5a-8f2b-111111111111?new=1&q=tea", "ar")).toBeNull();
});

test("preserves the conversation pagination context after login", () => {
  const inbox = "/en/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111/conversations";
  const thread = inbox + "/7a0bc9d0-2c6e-4d5a-8f2b-222222222222";
  for (const path of [
    inbox + "?view=waiting",
    inbox + "?view=waiting&cursor=abc-_123",
    inbox + "?cursor=abc-_123",
    thread + "?inboxView=waiting",
    thread + "?cursor=abc&inboxView=waiting",
    thread + "?inboxCursor=abc&inboxView=waiting",
    thread + "?cursor=abc&inboxCursor=def&inboxView=waiting",
    thread + "?cursor=abc-_123",
    thread + "?inboxCursor=def",
    thread + "?cursor=abc-_123&inboxCursor=def",
  ]) {
    expect(assertReturnPath(path, "en")).toBe(path);
    expect(assertReturnPath(path, "ar")).toBeNull();
  }
  for (const invalid of [
    inbox + "?view=all", inbox + "?inboxView=waiting", inbox + "?view=waiting&view=waiting",
    thread + "?view=waiting", thread + "?inboxView=other", thread + "?inboxView=waiting&next=bad",
  ]) expect(assertReturnPath(invalid, "en")).toBeNull();
  expect(assertReturnPath(inbox + "?inboxCursor=def", "en")).toBeNull();
  expect(assertReturnPath(thread + "?cursor=def&cursor=abc", "en")).toBeNull();
  expect(assertReturnPath(thread + "?cursor=abc&view=attention", "en")).toBeNull();
});

const STORE_ID = "7a0bc9d0-2c6e-4d5a-8f2b-111111111111";
const PROFILE_ID = "7a0bc9d0-2c6e-4d5a-8f2b-222222222222";
const DISCOVERY_CURSOR = `2026-12-12T10:00:00.000000Z.${PROFILE_ID}`;
const STORE_CURSOR = Buffer.from(
  JSON.stringify({ createdAt: "2026-12-12T10:00:00.000Z", id: STORE_ID }),
  "utf8",
).toString("base64url");

test("founder destinations accept the bounded admin routes with validated query contexts", () => {
  expect(assertFounderDestination("/en/admin", "en")).toBe("/en/admin");
  expect(assertFounderDestination(`/ar/admin?cursor=${STORE_CURSOR}`, "ar")).toBe(`/ar/admin?cursor=${STORE_CURSOR}`);
  expect(assertFounderDestination("/en/admin/merchants", "en")).toBe("/en/admin/merchants");
  expect(assertFounderDestination(
    `/en/admin/merchants?q=cafe&segment=S1&primaryChannel=telegram&pilotState=participating&archive=active&followUp=due&followUpFrom=2026-12-01&followUpThrough=2026-12-12&limit=20&cursor=${DISCOVERY_CURSOR}`,
    "en",
  )).toBe(
    `/en/admin/merchants?q=cafe&segment=S1&primaryChannel=telegram&pilotState=participating&archive=active&followUp=due&followUpFrom=2026-12-01&followUpThrough=2026-12-12&limit=20&cursor=${DISCOVERY_CURSOR}`,
  );
  const arabicQuery = "/en/admin/merchants?q=بقالة";
  expect(assertFounderDestination(arabicQuery, "en")).toBe(new URL(arabicQuery, "https://nokmel.invalid").pathname + new URL(arabicQuery, "https://nokmel.invalid").search);
  expect(assertFounderDestination(`/en/admin/merchants/${PROFILE_ID}?tab=journey`, "en"))
    .toBe(`/en/admin/merchants/${PROFILE_ID}?tab=journey`);
  expect(assertFounderDestination(
    `/en/admin/merchants/${PROFILE_ID}?tab=value&back=${encodeURIComponent(`q=بقالة&segment=unknown&cursor=${DISCOVERY_CURSOR}`)}`, "en",
  )).toBe(`/en/admin/merchants/${PROFILE_ID}?tab=value&back=${encodeURIComponent(`q=بقالة&segment=unknown&cursor=${DISCOVERY_CURSOR}`)}`);
  expect(assertFounderDestination("/en/admin/stores", "en")).toBe("/en/admin/stores");
  expect(assertFounderDestination(`/en/admin/stores?cursor=${STORE_CURSOR}`, "en"))
    .toBe(`/en/admin/stores?cursor=${STORE_CURSOR}`);
  expect(assertFounderDestination(`/ar/admin/stores?cursor=${STORE_CURSOR}`, "ar"))
    .toBe(`/ar/admin/stores?cursor=${STORE_CURSOR}`);
  expect(assertFounderDestination(`/en/admin/stores/${STORE_ID}`, "en")).toBe(`/en/admin/stores/${STORE_ID}`);
  expect(assertFounderDestination("/en/admin/audit?scope=platform", "en")).toBe("/en/admin/audit?scope=platform");
  expect(assertFounderDestination("/en/admin/audit", "en")).toBe("/en/admin/audit");
  expect(assertFounderDestination(`/en/admin/audit?scope=store&storeId=${STORE_ID}`, "en"))
    .toBe(`/en/admin/audit?scope=store&storeId=${STORE_ID}`);
  expect(assertFounderDestination(
    `/en/admin/audit?scope=store&storeId=${STORE_ID}&action=founder.sessions.revoke&reason=recovery&cursor=${STORE_ID}`, "en",
  )).toBe(`/en/admin/audit?scope=store&storeId=${STORE_ID}&action=founder.sessions.revoke&reason=recovery&cursor=${STORE_ID}`);
});

test("founder destinations reject external, cross-locale, traversal and malformed paths", () => {
  expect(assertFounderDestination("https://evil.example/en/admin", "en")).toBeNull();
  expect(assertFounderDestination("//evil.example/en/admin", "en")).toBeNull();
  expect(assertFounderDestination("http://nokmel.invalid/en/admin", "en")).toBeNull();
  expect(assertFounderDestination("/ar/admin", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin/merchants", "ar")).toBeNull();
  expect(assertFounderDestination("/en/admin/../admin", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin/stores/../../app", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin\\stores", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin\u0000", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin#fragment", "en")).toBeNull();
  expect(assertFounderDestination("/en%2Fadmin", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin%2Fmerchants", "en")).toBeNull();
  expect(assertFounderDestination("/%65n/admin", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin/whatever", "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/merchants/${PROFILE_ID}/extra`, "en")).toBeNull();
  expect(assertFounderDestination("/en/admin/login", "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/${"a".repeat(600)}`, "en")).toBeNull();
});

test("founder destinations reject unknown, duplicate, unbounded and unsafe query contexts", () => {
  expect(assertFounderDestination("/en/admin?x=1", "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin?cursor=${"a".repeat(300)}`, "en")).toBeNull();
  expect(assertFounderDestination("/en/admin?cursor=a+b", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin?cursor=a&cursor=b", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin/merchants?nope=1", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin/merchants?q=a&q=b", "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/merchants?q=${"a".repeat(500)}`, "en")).toBeNull();
  expect(assertFounderDestination("/en/admin/stores?cursor=1", "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/stores?cursor=${STORE_CURSOR}&extra=1`, "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/stores?cursor=${STORE_CURSOR}&cursor=${STORE_CURSOR}`, "en")).toBeNull();
  expect(assertFounderDestination(`/ar/admin/stores?cursor=${STORE_CURSOR}`, "en")).toBeNull();
  expect(assertFounderDestination(`//evil.example/en/admin/stores?cursor=${STORE_CURSOR}`, "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/stores/${STORE_ID}?tab=overview`, "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/merchants/${PROFILE_ID}?tab=unknown`, "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/merchants/${PROFILE_ID}?tab=journey&extra=1`, "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/merchants/${PROFILE_ID}?tab=journey&tab=notes`, "en")).toBeNull();
  expect(assertFounderDestination(
    `/en/admin/merchants/${PROFILE_ID}?back=${encodeURIComponent("next=//evil.example")}`, "en",
  )).toBeNull();
  expect(assertFounderDestination(
    `/en/admin/merchants/${PROFILE_ID}?back=${encodeURIComponent("cursor=a&cursor=b")}`, "en",
  )).toBeNull();
  expect(assertFounderDestination(`/en/admin/merchants/${PROFILE_ID}?back=${encodeURIComponent("q=" + "a".repeat(500))}`, "en"))
    .toBeNull();
  expect(assertFounderDestination("/en/admin/audit?scope=store", "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/audit?scope=store&storeId=nope`, "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/audit?scope=platform&storeId=${STORE_ID}`, "en")).toBeNull();
  expect(assertFounderDestination("/en/admin/audit?scope=weird", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin/audit?scope=platform&scope=store", "en")).toBeNull();
  expect(assertFounderDestination("/en/admin/audit?scope=platform&action=unknown", "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/audit?scope=platform&cursor=nope`, "en")).toBeNull();
});

test("R01: founder directory and nested back queries enforce semantic discovery validation", () => {
  const invalidQueries = [
    "segment=S9",
    "pilotState=active",
    "primaryChannel=tiktok",
    "archive=deleted",
    "followUp=overdue",
    "followUpFrom=2026-02-30",
    "followUpThrough=2026-13-01",
    "followUpFrom=0000-01-01",
    "followUpFrom=2026-12-20&followUpThrough=2026-12-10",
    "followUp=unset&followUpFrom=2026-12-01",
    "followUp=unset&followUpThrough=2026-12-10",
    "limit=0",
    "limit=51",
    "limit=100",
    "limit=abc",
    "cursor=abc",
    `cursor=2026-02-30T10:00:00.000000Z.${PROFILE_ID}`,
    `cursor=2026-12-12T10:00:00.000000Z.00000000-0000-0000-0000-000000000000`,
    `q=${"a".repeat(101)}`,
    "q=%20%20",
    "q=cafe%00",
    "q=cafe%0a",
    "q=",
    "archive=",
  ];
  for (const query of invalidQueries) {
    expect(assertFounderDestination(`/en/admin/merchants?${query}`, "en"), `direct: ${query}`).toBeNull();
    expect(
      assertFounderDestination(`/en/admin/merchants/${PROFILE_ID}?tab=overview&back=${encodeURIComponent(query)}`, "en"),
      `back: ${query}`,
    ).toBeNull();
  }
});

test("R02: founder destinations enforce strict RFC UUIDs and valid store cursor payloads", () => {
  const nonRfcUuid = "00000000-0000-0000-0000-000000000000";
  const badVariantUuid = "7a0bc9d0-2c6e-4d5a-0f2b-111111111111";
  const badVersionUuid = "7a0bc9d0-2c6e-9d5a-8f2b-111111111111";
  for (const id of [nonRfcUuid, badVariantUuid, badVersionUuid]) {
    expect(assertFounderDestination(`/en/admin/stores/${id}`, "en"), `store: ${id}`).toBeNull();
    expect(assertFounderDestination(`/en/admin/merchants/${id}`, "en"), `profile: ${id}`).toBeNull();
    expect(assertFounderDestination(`/en/admin/audit?scope=store&storeId=${id}`, "en"), `audit storeId: ${id}`).toBeNull();
    expect(assertFounderDestination(`/en/admin/audit?scope=platform&cursor=${id}`, "en"), `audit cursor: ${id}`).toBeNull();
  }
  const badCursors = [
    "Abc-_123",
    "abc",
    Buffer.from("not json", "utf8").toString("base64url"),
    Buffer.from(JSON.stringify({ createdAt: "not-a-date", id: STORE_ID }), "utf8").toString("base64url"),
    Buffer.from(JSON.stringify({ createdAt: "2026-12-12T10:00:00.000Z", id: nonRfcUuid }), "utf8").toString("base64url"),
    Buffer.from(JSON.stringify({ createdAt: "2026-12-12T10:00:00.000Z" }), "utf8").toString("base64url"),
  ];
  for (const cursor of badCursors) {
    expect(assertFounderDestination(`/ar/admin?cursor=${cursor}`, "ar"), `store cursor: ${cursor}`).toBeNull();
    expect(assertFounderDestination(`/ar/admin/stores?cursor=${cursor}`, "ar"), `stores route cursor: ${cursor}`).toBeNull();
  }
});

test("the dedicated entry is founder-scoped while the legacy founder return path stays merchant-compatible", () => {
  const merchant = "/ar/app/stores/7a0bc9d0-2c6e-4d5a-8f2b-111111111111?return=storefront";
  expect(assertFounderDestination(merchant, "ar")).toBeNull();
  expect(assertFounderReturnPath(merchant, "ar")).toBe(merchant);
  expect(assertFounderDestination("/ar/app", "ar")).toBeNull();
  expect(assertFounderReturnPath("/en/admin/merchants?q=cafe", "en")).toBe("/en/admin/merchants?q=cafe");
  expect(assertFounderReturnPath(`/en/admin/audit?scope=platform`, "en")).toBe("/en/admin/audit?scope=platform");
  expect(assertFounderReturnPath("https://evil.example/en/admin", "en")).toBeNull();
});

test("Founder return paths reject malformed encodings at both query layers and empty fragments", () => {
  for (const query of ["q=%FF", "q=%", "q=%E0%A4%A"]) {
    expect(assertFounderDestination(`/en/admin/merchants?${query}`, "en")).toBeNull();
    expect(assertFounderDestination(`/en/admin/merchants/${PROFILE_ID}?back=${encodeURIComponent(query)}`, "en")).toBeNull();
  }
  expect(assertFounderDestination("/en/admin#", "en")).toBeNull();
  expect(assertFounderDestination(`/en/admin/merchants/${PROFILE_ID}?back=%3Fq%3DCairo`, "en")).toBeNull();
});

test("Founder return context preserves maximal encoded search and nested filters, without widening route scope", () => {
  const q = "漢".repeat(99) + "#";
  const query = new URLSearchParams({ q, archive: "all", segment: "S1", primaryChannel: "telegram", pilotState: "participating", followUp: "due", followUpFrom: "2026-12-01", followUpThrough: "2026-12-31", limit: "50", cursor: DISCOVERY_CURSOR }).toString();
  const directory = "/ar/admin/merchants?" + query;
  const profile = "/ar/admin/merchants/" + PROFILE_ID + "?" + new URLSearchParams({ back: query, storeQ: "漢".repeat(100), tab: "overview", commercialType: "offer", commercialCursor: DISCOVERY_CURSOR });
  expect(assertFounderDestination(directory, "ar")).toBe(directory);
  expect(assertFounderDestination(profile, "ar")).toBe(profile);
  expect(assertFounderDestination(directory + "#fragment", "ar")).toBeNull();
  expect(assertFounderDestination(directory + "&next=https%3A%2F%2Fevil.example", "ar")).toBeNull();
  expect(assertFounderDestination("/ar/admin/merchants?q=" + "a".repeat(101), "ar")).toBeNull();
  expect(assertFounderDestination("/ar/admin/merchants?q=" + "a".repeat(4096), "ar")).toBeNull();
});
