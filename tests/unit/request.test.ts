import { NextRequest } from "next/server";
import { expect, test } from "vitest";
import {
  assertPreauthCsrf,
  assertSameOrigin,
  readJsonObject,
} from "../../src/http/request";
import { CSRF_HEADER, PREAUTH_COOKIE } from "../../src/shared/cookies";

const token = "p".repeat(43);

function makeRequest(
  init: { origin?: string | null; site?: string; preauth?: string | null; header?: string } = {},
) {
  const headers = new Headers({ "content-type": "application/json" });
  if (init.origin !== null) headers.set("origin", init.origin ?? "http://localhost");
  if (init.site) headers.set("sec-fetch-site", init.site);
  if (init.header) headers.set(CSRF_HEADER, init.header);
  const request = new NextRequest("http://localhost/api/test", {
    method: "POST",
    headers,
    body: JSON.stringify({ ok: true }),
  });
  if (init.preauth !== null) request.cookies.set(PREAUTH_COOKIE, init.preauth ?? token);
  return request;
}

test("unsafe requests require an exact same origin", () => {
  expect(() => assertSameOrigin(makeRequest())).not.toThrow();
  expect(() => assertSameOrigin(makeRequest({ origin: "https://evil.example" }))).toThrow();
  expect(() => assertSameOrigin(makeRequest({ origin: null }))).toThrow();
  expect(() => assertSameOrigin(makeRequest({ site: "cross-site" }))).toThrow();
});

test("pre-auth CSRF uses a double-submit token", () => {
  expect(() =>
    assertPreauthCsrf(makeRequest({ preauth: token, header: token })),
  ).not.toThrow();
  expect(() =>
    assertPreauthCsrf(makeRequest({ preauth: token, header: "x".repeat(43) })),
  ).toThrow();
  expect(() =>
    assertPreauthCsrf(makeRequest({ preauth: null, header: token })),
  ).toThrow();
  expect(() =>
    assertPreauthCsrf(makeRequest({ preauth: token, header: "" })),
  ).toThrow();
});

test("JSON bodies are typed, bounded and object shaped", async () => {
  await expect(readJsonObject(makeRequest())).resolves.toEqual({ ok: true });

  const wrongType = new NextRequest("http://localhost/api/test", {
    method: "POST",
    headers: { "content-type": "text/plain", origin: "http://localhost" },
    body: "ok",
  });
  await expect(readJsonObject(wrongType)).rejects.toMatchObject({ code: "invalid_input" });

  const arrayBody = new NextRequest("http://localhost/api/test", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost" },
    body: "[1,2,3]",
  });
  await expect(readJsonObject(arrayBody)).rejects.toMatchObject({ code: "invalid_input" });

  const oversized = new NextRequest("http://localhost/api/test", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost",
      "content-length": "20000",
    },
    body: JSON.stringify({ ok: true }),
  });
  await expect(readJsonObject(oversized)).rejects.toMatchObject({ code: "invalid_input" });

  const largeBody = new NextRequest("http://localhost/api/test", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost" },
    body: JSON.stringify({ value: "x".repeat(20_000) }),
  });
  await expect(readJsonObject(largeBody)).rejects.toMatchObject({ code: "invalid_input" });
});
