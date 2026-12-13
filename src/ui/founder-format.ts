import type { Locale } from "@/i18n/locale";

const RLI = "\u2067";
const LRI = "\u2066";
const PDI = "\u2069";

const dateTimeFormatters: Record<Locale, Intl.DateTimeFormat> = {
  ar: new Intl.DateTimeFormat("ar", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }),
  en: new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }),
};

/**
 * Formats a UTC instant in the active locale without ICU's embedded RLM markers
 * so mixed-direction dates, times, and single- or two-digit days never scramble.
 */
export function formatFounderDateTime(locale: Locale, value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  if (locale === "ar") {
    const parts = dateTimeFormatters.ar.formatToParts(date);
    const byType = new Map(parts.map((part) => [part.type, part.value]));
    const day = byType.get("day") ?? "";
    const month = byType.get("month") ?? "";
    const year = byType.get("year") ?? "";
    const hour = byType.get("hour") ?? "";
    const minute = byType.get("minute") ?? "";
    const dayPeriod = byType.get("dayPeriod") ?? "";
    return `${day} ${month} ${year}، ${hour}:${minute}${dayPeriod ? ` ${dayPeriod}` : ""}`;
  }
  return dateTimeFormatters.en.format(date);
}

/**
 * Formats a UTC instant with a bidi-isolated UTC suffix for both HTML text
 * and plain-text consumers such as <select><option> labels.
 */
export function formatFounderDateTimeUtc(locale: Locale, value: string | Date): string {
  const formatted = formatFounderDateTime(locale, value);
  if (formatted === "—") return formatted;
  if (locale === "ar") {
    return `${RLI}${formatted}${PDI} ${LRI}UTC${PDI}`;
  }
  return `${formatted} UTC`;
}

/** Returns a valid ISO-8601 UTC string for semantic <time dateTime> attributes, or undefined. */
export function founderDateTimeIso(value: string | Date): string | undefined {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}
