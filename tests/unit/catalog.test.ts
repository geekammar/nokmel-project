import { describe, expect, test } from "vitest";
import {
  decodeCatalogCursor,
  encodeCatalogCursor,
  assertPriceMinor,
  assertProductDescription,
  assertSlug,
} from "../../src/modules/catalog";
import { parseMoneyInput, parseStockInput } from "../../src/ui/money";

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
    for (const value of ["12,50", "١٢٫٥٠", "۱۲٫۵۰", "١٢.٥", "12,5"]) {
      expect(parseMoneyInput(value)).toBe(1250);
    }
    expect(parseMoneyInput("١٬٢٥٠٫٢٥")).toBe(125025);
    expect(parseMoneyInput("0,01")).toBe(1);
    for (const value of ["1,234", "1,2,3", "1,2.34", "12,3456", "1e3", "0x10", "90071992547409.92"]) {
      expect(parseMoneyInput(value)).toBeNull();
    }
    for (const value of ["٥", "۵", "5"]) expect(parseStockInput(value)).toBe(5);
    for (const value of ["", "-1", "0x10", "1e2", "1.0", "٤٫٥"]) expect(parseStockInput(value)).toBeNull();
    expect(parseMoneyInput("-1")).toBeNull();
    expect(parseMoneyInput("12.345")).toBeNull();
    expect(parseMoneyInput("")).toBeNull();
  });
});
