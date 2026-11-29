import { expect, test } from "vitest";
import {
  assertAddressText,
  assertCartQuantity,
  assertCheckoutKeyToken,
  assertCustomerName,
  assertCustomerPhone,
  decodeOrderCursor,
  encodeOrderCursor,
  parseOrderLimit,
} from "../../src/modules/checkout";

test("validates checkout customer fields and bounded cart quantities", () => {
  expect(assertCustomerName("  Ammar  Ali ")).toBe("Ammar Ali");
  expect(assertCustomerName("أحمد محمود")).toBe("أحمد محمود");
  expect(() => assertCustomerName("")).toThrow();
  expect(() => assertCustomerName("\u0000bad")).toThrow();
  expect(assertCustomerPhone("+20 100 000 0001")).toBe("+201000000001");
  expect(assertCustomerPhone("01000000001")).toBe("01000000001");
  expect(() => assertCustomerPhone("call me")).toThrow();
  expect(() => assertCustomerPhone("123")).toThrow();
  expect(assertAddressText("12 Nile Street, Cairo")).toBe("12 Nile Street, Cairo");
  expect(assertAddressText("٥ شارع النيل، القاهرة")).toBe("٥ شارع النيل، القاهرة");
  expect(() => assertAddressText("abc")).toThrow();
  expect(assertCartQuantity(1)).toBe(1);
  expect(assertCartQuantity(0)).toBe(0);
  expect(assertCartQuantity(99)).toBe(99);
  expect(() => assertCartQuantity(100)).toThrow();
  expect(() => assertCartQuantity(-1)).toThrow();
  expect(assertCheckoutKeyToken("A".repeat(24))).toBe("A".repeat(24));
  expect(() => assertCheckoutKeyToken("A".repeat(23))).toThrow();
  expect(parseOrderLimit(0)).toBe(5);
  expect(parseOrderLimit(2)).toBe(2);
  expect(parseOrderLimit(500)).toBe(20);
});

test("round-trips bounded My Orders cursors", () => {
  const cursor = {
    createdAt: new Date("2026-11-29T10:00:00.000Z"),
    id: "11111111-1111-4111-8111-111111111111",
  };
  expect(decodeOrderCursor(encodeOrderCursor(cursor))).toEqual(cursor);
  expect(decodeOrderCursor(undefined)).toBeUndefined();
  expect(() => decodeOrderCursor("not-a-cursor")).toThrow();
  expect(() => decodeOrderCursor("x".repeat(257))).toThrow();
});
