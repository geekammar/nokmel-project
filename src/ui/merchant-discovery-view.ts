export type DiscoveryTab = "overview" | "journey" | "value" | "notes";

export const discoveryTabs: readonly DiscoveryTab[] = ["overview", "journey", "value", "notes"];

// A 100-code-unit search may require 900 encoded characters, plus filters and cursor.
export const FOUNDER_DIRECTORY_QUERY_MAX = 1536;
// A profile can carry a double-encoded directory query plus a separate store search.
export const FOUNDER_CONTEXT_MAX = 4096;

const backKeys = [
  "q", "archive", "segment", "primaryChannel", "pilotState", "followUp",
  "followUpFrom", "followUpThrough", "limit", "cursor",
] as const;

export function parseDiscoveryTab(value: unknown): DiscoveryTab {
  return typeof value === "string" && (discoveryTabs as readonly string[]).includes(value)
    ? value as DiscoveryTab
    : "overview";
}

/** Accept only the bounded directory query as a return context. */
export function parseBackQuery(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > FOUNDER_DIRECTORY_QUERY_MAX) return null;
  const raw = value.startsWith("?") ? value.slice(1) : value;
  const params = new URLSearchParams(raw);
  const seen = new Set<string>();
  for (const [key, entry] of params) {
    if (!(backKeys as readonly string[]).includes(key) || seen.has(key) || entry.length > 200) return null;
    seen.add(key);
  }
  const normalized = params.toString();
  return normalized.length > 0 ? normalized : null;
}

const directoryFilterKeys = [
  "q", "limit", "cursor", "segment", "primaryChannel", "pilotState", "archive", "followUp",
  "followUpFrom", "followUpThrough",
] as const;

const directorySearchKeys = [
  "q", "segment", "primaryChannel", "pilotState", "followUp", "followUpFrom", "followUpThrough",
] as const;

/** True when the request narrows the directory beyond the default active view. */
export function hasDirectoryFilters(params: URLSearchParams): boolean {
  if (directorySearchKeys.some((key) => (params.get(key) ?? "").trim() !== "")) return true;
  const archive = params.get("archive");
  return archive !== null && archive !== "" && archive !== "active";
}

export function directoryQueryRecord(params: URLSearchParams): Record<string, string | undefined> {
  return {
    q: params.get("q") ?? undefined,
    archive: params.get("archive") ?? undefined,
    segment: params.get("segment") ?? undefined,
    primaryChannel: params.get("primaryChannel") ?? undefined,
    pilotState: params.get("pilotState") ?? undefined,
    followUp: params.get("followUp") ?? undefined,
    followUpFrom: params.get("followUpFrom") ?? undefined,
    followUpThrough: params.get("followUpThrough") ?? undefined,
    limit: params.get("limit") ?? undefined,
    cursor: params.get("cursor") ?? undefined,
  };
}

export function readDirectoryFilters(
  query: Record<string, string | string[] | undefined>,
): { params: URLSearchParams; invalid: boolean } {
  const params = new URLSearchParams();
  let invalid = false;
  for (const [key, value] of Object.entries(query)) {
    if (!(directoryFilterKeys as readonly string[]).includes(key)) {
      invalid = true;
      continue;
    }
    if (typeof value !== "string") {
      invalid = true;
      continue;
    }
    // Native GET forms submit "" for unset fields and whitespace-only searches.
    if (value === "" || (key === "q" && value.trim() === "")) continue;
    params.set(key, key === "q" && value.length <= 100 ? value.trim() : value);
  }
  return { params, invalid };
}

export function merchantQuery(
  entries: Record<string, string | number | undefined | null>,
): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(entries)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  return params.toString();
}

export function directoryHref(
  locale: string,
  entries: Record<string, string | number | undefined | null>,
): string {
  const query = merchantQuery(entries);
  return `/${locale}/admin/merchants${query ? `?${query}` : ""}`;
}

export function profileHref(
  locale: string,
  profileId: string,
  options: {
    tab?: DiscoveryTab;
    back?: string | null;
    entries?: Record<string, string | number | undefined | null>;
  } = {},
): string {
  const query = merchantQuery({
    tab: options.tab ?? "overview",
    back: options.back ?? undefined,
    ...options.entries,
  });
  return `/${locale}/admin/merchants/${encodeURIComponent(profileId)}${query ? `?${query}` : ""}`;
}

/** Exact minor-unit decimal, without floating point arithmetic. */
export function formatMinorUnits(value: string | number): string {
  const raw = typeof value === "number" ? String(value) : value.trim();
  if (!/^-?\d+$/.test(raw)) return raw;
  const negative = raw.startsWith("-");
  const digits = (negative ? raw.slice(1) : raw).padStart(3, "0");
  const whole = digits.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${whole}.${digits.slice(-2)}`;
}

/** Plain major-unit input value without grouping separators. */
export function minorUnitsToInput(value: string | number): string {
  const raw = typeof value === "number" ? String(value) : value.trim();
  if (!/^-?\d+$/.test(raw)) return "";
  const negative = raw.startsWith("-");
  const digits = (negative ? raw.slice(1) : raw).padStart(3, "0");
  return `${negative ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

const maxMinor = "2147483647";

/** Parse a major-unit decimal string to exact minor units; null when invalid. */
export function minorUnitsFromAmount(input: string): string | null {
  const normalized = input.trim();
  if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(normalized)) return null;
  const [wholePart, fractionPart = ""] = normalized.split(".");
  const whole = wholePart.replace(/^0+(?=\d)/, "");
  const fraction = fractionPart.padEnd(2, "0");
  const minor = `${whole}${fraction}`.replace(/^0+(?=\d)/, "");
  if (minor.length > maxMinor.length || (minor.length === maxMinor.length && minor > maxMinor)) return null;
  return minor;
}

export function formatExactDecimal(value: string): string {
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) return value;
  if (!value.includes(".")) return value;
  return value.replace(/0+$/, "").replace(/\.$/, "");
}

export function cairoToday(now: Date = new Date()): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function isPastDate(value: string | null, today: string): boolean {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && value < today;
}

export function optionalText(form: FormData, name: string): string | undefined {
  const value = form.get(name);
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

export function optionalInteger(form: FormData, name: string): number | undefined {
  const value = optionalText(form, name);
  if (value === undefined) return undefined;
  return /^\d{1,9}$/.test(value) ? Number(value) : Number.NaN;
}

export function optionalDecimal(form: FormData, name: string): string | undefined {
  const value = optionalText(form, name);
  if (value === undefined) return undefined;
  return /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/.test(value) ? value : "";
}

export function optionalDate(form: FormData, name: string): string | undefined {
  const value = optionalText(form, name);
  if (value === undefined) return undefined;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : "";
}

/** The wall-clock value entered in the datetime control is explicitly UTC. */
export function instantFromUtcInput(form: FormData, name: string, original?: string): string | undefined {
  const value = optionalText(form, name);
  if (value === undefined) return undefined;
  if (original && value === utcInputValue(original)) return original;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return "";
  const instant = `${value}:00.000Z`;
  const parsed = new Date(instant);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString() === instant ? instant : "";
}

export function utcInputValue(instant: string): string {
  return instant.slice(0, 16);
}

/** Drop undefined values so adapters send only the fields the founder touched. */
export function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as Partial<T>;
}

export function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

/** Safe label lookup for values that came back as unbounded database strings. */
export function localized(map: Record<string, string>, key: string | null | undefined): string | undefined {
  return key ? map[key] : undefined;
}

export function summarizeJourneyMilestones<T extends { key: string; state: "observed" | "not_yet" | "unknown" | "not_applicable" }>(
  milestones: readonly T[],
) {
  const observedCount = milestones.filter((milestone) => milestone.state === "observed").length;
  const notYetCount = milestones.filter((milestone) => milestone.state === "not_yet").length;
  const unknownCount = milestones.filter((milestone) => milestone.state === "unknown").length;
  const notApplicableCount = milestones.filter((milestone) => milestone.state === "not_applicable").length;
  // Never suggest an unknown milestone as an actionable "next" step.
  const nextMilestone = milestones.find((milestone) => milestone.state === "not_yet") ?? null;
  return { observedCount, notYetCount, unknownCount, notApplicableCount, nextMilestone };
}
