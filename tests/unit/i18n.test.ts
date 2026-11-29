import { expect, test } from "vitest";
import { identityCopy } from "../../src/i18n/identity";
import { errorCodes } from "../../src/shared/error-codes";

function shape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(shape);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, entry]) => [key, shape(entry)]),
    );
  }
  return typeof value;
}

test("Arabic and English identity copy stay structurally identical", () => {
  expect(shape(identityCopy.ar)).toEqual(shape(identityCopy.en));
});

test("every stable error code has localized copy", () => {
  for (const code of errorCodes) {
    expect(identityCopy.ar.errors[code]).toBeTruthy();
    expect(identityCopy.en.errors[code]).toBeTruthy();
  }
});
