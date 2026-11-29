import { expect, test } from "vitest";
import { AppError } from "../../src/modules/identity/errors";
import {
  assertOpaqueToken,
  equalToken,
  generateOpaqueToken,
  hashToken,
} from "../../src/modules/identity/tokens";

test("opaque tokens are random, fixed-length and hashed with SHA-256", () => {
  const first = generateOpaqueToken();
  const second = generateOpaqueToken();
  expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(first).not.toBe(second);
  expect(hashToken(first)).toMatch(/^[a-f0-9]{64}$/);
  expect(hashToken(first)).not.toBe(first);
  expect(equalToken(first, first)).toBe(true);
  expect(equalToken(first, second)).toBe(false);
});

test("malformed opaque tokens are rejected", () => {
  for (const value of [undefined, "", "short", "a".repeat(42), "!".repeat(43)]) {
    expect(() => assertOpaqueToken(value, "token")).toThrow(AppError);
  }
  expect(assertOpaqueToken(generateOpaqueToken(), "token")).toHaveLength(43);
});
