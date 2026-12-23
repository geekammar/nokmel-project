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

test("Telegram linking failures tell merchants what was blocked and how to recover in both locales", () => {
  for (const locale of ["ar", "en"] as const) {
    const errors = identityCopy[locale].errors;
    expect(errors.channel_link_pending).toMatch(/Start|بدء/);
    expect(errors.channel_provider_error).toMatch(/same attempt|المحاولة نفسها/);
    expect(errors.channel_bot_taken).toMatch(/operator|المشغّل/);
    expect(errors.channel_webhook_conflict).toMatch(/did not change|لم نغيّر/);
    expect(errors.notification_provider_error).toMatch(/same attempt|المحاولة نفسها/);
    expect(errors.linking_disabled).toMatch(/explicitly approve|يعتمد المشغّل/);
  }
});
