import { expect, test } from "vitest";
import {
  formatFounderDateTime,
  formatFounderDateTimeUtc,
  founderDateTimeIso,
} from "../../src/ui/founder-format";

test("formatFounderDateTime keeps UTC semantics without embedded RLM marks in Arabic", () => {
  const twoDigit = "2026-12-13T05:42:00.000Z";
  const singleDigit = "2026-12-03T05:05:00.000Z";

  const arTwo = formatFounderDateTime("ar", twoDigit);
  const arSingle = formatFounderDateTime("ar", singleDigit);
  expect(arTwo).not.toContain("\u200f");
  expect(arSingle).not.toContain("\u200f");
  expect(arTwo).toContain("13");
  expect(arTwo).toContain("2026");
  expect(arTwo).toContain("5:42");
  expect(arSingle).toContain("3");
  expect(arSingle).toContain("5:05");
  expect(arTwo).not.toContain("UTC");

  expect(formatFounderDateTime("en", twoDigit)).toBe("Dec 13, 2026, 5:42 AM");
  expect(formatFounderDateTime("en", singleDigit)).toBe("Dec 3, 2026, 5:05 AM");
  expect(formatFounderDateTime("ar", "not-a-date")).toBe("—");
  expect(formatFounderDateTime("en", "not-a-date")).toBe("—");
});

test("formatFounderDateTimeUtc isolates Arabic date-time and UTC token for plain-text consumers", () => {
  const ar = formatFounderDateTimeUtc("ar", "2026-12-13T05:42:00.000Z");
  expect(ar.startsWith("\u2067")).toBe(true);
  expect(ar).toContain("\u2069 \u2066UTC\u2069");
  expect(ar.match(/UTC/g)).toHaveLength(1);
  expect(ar).not.toContain("\u200f");

  const en = formatFounderDateTimeUtc("en", "2026-12-13T05:42:00.000Z");
  expect(en).toBe("Dec 13, 2026, 5:42 AM UTC");
  expect(en.match(/UTC/g)).toHaveLength(1);

  expect(formatFounderDateTimeUtc("ar", "invalid")).toBe("—");
  expect(founderDateTimeIso("2026-12-13T05:42:00Z")).toBe("2026-12-13T05:42:00.000Z");
  expect(founderDateTimeIso("invalid")).toBeUndefined();
});
