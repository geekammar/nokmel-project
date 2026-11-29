import { expect, test } from "vitest";
import { AppError } from "../../src/modules/identity/errors";
import {
  assertBoundedText,
  assertPassword,
  assertUuid,
  normalizeEmail,
} from "../../src/modules/identity/validation";

test("emails are normalized and bounded", () => {
  expect(normalizeEmail("  Merchant@Example.COM ")).toBe("merchant@example.com");
  for (const value of ["", "no-at", "a@b", "a".repeat(250) + "@b.co", "a@b.c\u0000"]) {
    expect(() => normalizeEmail(value)).toThrow(AppError);
  }
});

test("passwords and display text are bounded", () => {
  expect(assertPassword("correct horse battery staple")).toHaveLength(28);
  expect(() => assertPassword("short")).toThrow(AppError);
  expect(() => assertPassword("a".repeat(257))).toThrow(AppError);
  expect(() => assertPassword("😀".repeat(100))).toThrow(AppError);
  expect(assertBoundedText("  My   Store  ", "name", 1, 80)).toBe("My Store");
  expect(() => assertBoundedText("   ", "name", 1, 80)).toThrow(AppError);
  expect(() => assertBoundedText("bad\u0000name", "name", 1, 80)).toThrow(AppError);
});

test("identifiers require canonical UUIDs", () => {
  expect(assertUuid("3f0d9f5e-4a1b-4c8e-9f2a-1b2c3d4e5f60", "id")).toBe(
    "3f0d9f5e-4a1b-4c8e-9f2a-1b2c3d4e5f60",
  );
  expect(() => assertUuid("not-a-uuid", "id")).toThrow(AppError);
});
