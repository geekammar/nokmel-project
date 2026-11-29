import { describe, expect, test } from "vitest";
import {
  decodeCatalogCursor,
  encodeCatalogCursor,
  assertPriceMinor,
  assertProductDescription,
  assertSlug,
} from "../../src/modules/catalog";
import { parseMoneyInput } from "../../src/ui/money";

function expectError(fn: () => unknown, match: Record<string, unknown>) {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toMatchObject(match);
}

describe("catalog validation", () => {
  test("slugs are canonical and store-scoped by the database contract", () => {
    expect(assertSlug(" Classic-Tea ")).toBe("classic-tea");
    for (const invalid of ["", "a", "Classic Tea", "classic_tea", "-tea", "tea-", "tea--shop", "شاي"]) {
      expectError(() => assertSlug(invalid), { code: "invalid_input", field: "slug" });
    }
  });

  test("price is an integer minor unit and descriptions stay bounded", () => {
    expect(assertPriceMinor(1250)).toBe(1250);
    for (const invalid of [0, -1, 1.5, "12.50", 100_000_001]) {
      expectError(() => assertPriceMinor(invalid), { code: "invalid_input", field: "priceMinor" });
    }
    expect(assertProductDescription("line one\r\nline two", "descriptionEn")).toBe("line one\nline two");
    expectError(() => assertProductDescription("x".repeat(1001), "descriptionEn"), {
      code: "invalid_input",
      field: "descriptionEn",
    });
  });

  test("cursors round trip and reject malformed values", () => {
    const cursor = { createdAt: new Date("2026-11-29T12:00:00.000Z"), id: "3f4c1d6d-5f0e-4f6e-9e4e-8f7c3e2b1a90" };
    expect(decodeCatalogCursor(encodeCatalogCursor(cursor))).toEqual(cursor);
    expectError(() => decodeCatalogCursor("not-a-cursor"), { code: "invalid_input", field: "cursor" });
  });

  test("money input is parsed without floating point drift", () => {
    expect(parseMoneyInput("120")).toBe(12000);
    expect(parseMoneyInput("120.5")).toBe(12050);
    expect(parseMoneyInput("120.50")).toBe(12050);
    expect(parseMoneyInput("1,250.25")).toBe(125025);
    expect(parseMoneyInput("-1")).toBeNull();
    expect(parseMoneyInput("12.345")).toBeNull();
    expect(parseMoneyInput("")).toBeNull();
  });
});
