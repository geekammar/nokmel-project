import {
  founderAuditActions,
  founderAuditReasons,
} from "@/i18n/founder-console";
import type { Locale } from "@/i18n/locale";
import { parseDiscoveryTab, FOUNDER_CONTEXT_MAX, FOUNDER_DIRECTORY_QUERY_MAX } from "./merchant-discovery-view";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ADMIN_PREFIX_PATTERN = /^\/(?:ar|en)(\/admin(?:\/.*)?)$/;
const ADMIN_STORE_DETAIL_PATTERN = /^\/admin\/stores\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const ADMIN_MERCHANT_DETAIL_PATTERN = /^\/admin\/merchants\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const DISCOVERY_CURSOR_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z\.[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STORE_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UNSAFE_PATH_CHARS = /[\u0000-\u001f\u007f\\@#?%]/;
const UNSAFE_VALUE_CHARS = /[\u0000-\u001f\u007f\\#]/;
const UNSAFE_SEARCH_CHARS = /[\u0000-\u001f\u007f\\]/;
const UNSAFE_BACK_CHARS = /[\u0000-\u001f\u007f\\@#?]/;

const ARCHIVE_VALUES = new Set(["active", "archived", "all"]);
const SEGMENT_VALUES = new Set(["S1", "S2", "S3", "S4", "unknown"]);
const CHANNEL_VALUES = new Set([
  "telegram", "whatsapp", "instagram", "facebook", "marketplace", "web_store", "in_person", "other", "unknown",
]);
const PILOT_VALUES = new Set(["proposed", "participating", "completed", "stopped", "unknown"]);
const FOLLOW_UP_VALUES = new Set(["due", "upcoming", "unset"]);
const COMMERCIAL_TYPES = new Set(["offer", "response", "payment", "renewal"]);
const NOTE_KINDS = new Set([
  "interview", "friction", "feature_request", "support", "positive_value", "stop_reason", "general", "follow_up",
]);
const VALUE_METRICS = new Set([
  "order_entry_duration", "order_admin_duration", "lost_orders", "operational_errors",
  "tool_count", "manual_steps", "perceived_value",
]);
const DIRECTORY_KEYS = new Set([
  "q", "archive", "segment", "primaryChannel", "pilotState", "followUp",
  "followUpFrom", "followUpThrough", "limit", "cursor",
]);

function hasUnsafePath(value: string): boolean {
  return value.length === 0 || value.length > 512 || !value.startsWith("/") || value.includes("//") ||
    UNSAFE_PATH_CHARS.test(value);
}

function hasUnsafeQueryString(value: string): boolean {
  if (value.length > FOUNDER_CONTEXT_MAX || value.includes("//") || UNSAFE_VALUE_CHARS.test(value)) return true;
  try {
    decodeURIComponent(value);
  } catch {
    return true;
  }
  return false;
}

function isValidCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value) || value.startsWith("0000")) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isValidDiscoveryCursor(value: string): boolean {
  if (!DISCOVERY_CURSOR_PATTERN.test(value)) return false;
  const iso = value.slice(0, 27);
  if (!isValidCalendarDate(iso.slice(0, 10))) return false;
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 19) === iso.slice(0, 19);
}

function isValidStoreCursor(value: string): boolean {
  if (!STORE_CURSOR_PATTERN.test(value)) return false;
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
    const decoded = atob(padded);
    const parsed = JSON.parse(decoded) as { createdAt?: unknown; id?: unknown };
    if (!parsed || typeof parsed !== "object") return false;
    if (typeof parsed.createdAt !== "string" || typeof parsed.id !== "string") return false;
    const timestamp = new Date(parsed.createdAt);
    return Number.isFinite(timestamp.getTime()) && UUID_PATTERN.test(parsed.id);
  } catch {
    return false;
  }
}

function isSafeText(value: string, maxLength: number): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && value.length <= maxLength && !UNSAFE_SEARCH_CHARS.test(value) && !/[\p{Cc}\p{Cs}\uFFFD]/u.test(value);
}

function readUniqueParams(search: URLSearchParams | string | null | undefined): Map<string, string> | null {
  if (!search) return new Map();
  let params: URLSearchParams;
  if (typeof search === "string") {
    const raw = search.startsWith("?") ? search.slice(1) : search;
    if (!raw) return new Map();
    if (hasUnsafeQueryString(raw)) return null;
    params = new URLSearchParams(raw);
  } else {
    const raw = search.toString();
    if (!raw) return new Map();
    if (raw.length > FOUNDER_CONTEXT_MAX) return null;
    params = search;
  }

  const counts = new Map<string, number>();
  for (const [key] of params) {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const unique = new Map<string, string>();
  for (const [key, value] of params) {
    if ((counts.get(key) ?? 0) === 1 && !(key === "q" || key === "storeQ" ? UNSAFE_SEARCH_CHARS : UNSAFE_VALUE_CHARS).test(value)) {
      unique.set(key, value);
    }
  }
  return unique;
}

function sanitizeDirectoryEntries(
  entries: Map<string, string>,
  strictAllKeys: boolean,
): URLSearchParams | null {
  const out = new URLSearchParams();
  for (const [key, value] of entries) {
    if (!DIRECTORY_KEYS.has(key)) {
      if (strictAllKeys) return null;
      continue;
    }
    switch (key) {
      case "q":
        if (isSafeText(value, 100)) out.set("q", value);
        else if (strictAllKeys) return null;
        break;
      case "archive":
        if (ARCHIVE_VALUES.has(value)) out.set("archive", value);
        else if (strictAllKeys) return null;
        break;
      case "segment":
        if (SEGMENT_VALUES.has(value)) out.set("segment", value);
        else if (strictAllKeys) return null;
        break;
      case "primaryChannel":
        if (CHANNEL_VALUES.has(value)) out.set("primaryChannel", value);
        else if (strictAllKeys) return null;
        break;
      case "pilotState":
        if (PILOT_VALUES.has(value)) out.set("pilotState", value);
        else if (strictAllKeys) return null;
        break;
      case "followUp":
        if (FOLLOW_UP_VALUES.has(value)) out.set("followUp", value);
        else if (strictAllKeys) return null;
        break;
      case "followUpFrom":
        if (isValidCalendarDate(value)) out.set("followUpFrom", value);
        else if (strictAllKeys) return null;
        break;
      case "followUpThrough":
        if (isValidCalendarDate(value)) out.set("followUpThrough", value);
        else if (strictAllKeys) return null;
        break;
      case "limit":
        if (/^\d{1,2}$/.test(value) && Number(value) >= 1 && Number(value) <= 50) out.set("limit", value);
        else if (strictAllKeys) return null;
        break;
      case "cursor":
        if (isValidDiscoveryCursor(value)) out.set("cursor", value);
        else if (strictAllKeys) return null;
        break;
    }
  }

  const followUp = out.get("followUp");
  const from = out.get("followUpFrom");
  const through = out.get("followUpThrough");
  if (followUp === "unset" && (from || through)) {
    if (strictAllKeys) return null;
    out.delete("followUpFrom");
    out.delete("followUpThrough");
  } else if (from && through && from > through) {
    if (strictAllKeys) return null;
    out.delete("followUpFrom");
    out.delete("followUpThrough");
  }
  return out;
}

function sanitizeBackContext(value: string): string | null {
  if (value.length === 0 || value.length > FOUNDER_DIRECTORY_QUERY_MAX || UNSAFE_BACK_CHARS.test(value)) return null;
  if (hasUnsafeQueryString(value)) return null;
  const rawParams = new URLSearchParams(value);
  const seen = new Set<string>();
  const entries = new Map<string, string>();
  for (const [key, entry] of rawParams) {
    if (seen.has(key) || key === "back" || entry.length > 200 || (key === "q" ? UNSAFE_SEARCH_CHARS : UNSAFE_VALUE_CHARS).test(entry)) return null;
    seen.add(key);
    entries.set(key, entry);
  }
  const sanitized = sanitizeDirectoryEntries(entries, true);
  if (!sanitized) return null;
  const serialized = sanitized.toString();
  return serialized.length > 0 ? serialized : null;
}

/**
 * Builds a localized Founder URL preserving only per-route allowlisted valid
 * query parameters. Never forwards arbitrary query keys, nested unsafe back
 * contexts, external URLs, or URL fragments.
 */
export function buildFounderLocaleHref(
  pathname: string,
  search: URLSearchParams | string | null | undefined,
  targetLocale: Locale,
): string {
  const fallback = `/${targetLocale}/admin`;
  if (typeof pathname !== "string" || hasUnsafePath(pathname)) return fallback;
  const match = ADMIN_PREFIX_PATTERN.exec(pathname);
  if (!match) return fallback;
  const subpath = match[1];
  const entries = readUniqueParams(search);

  if (subpath === "/admin" || subpath === "/admin/stores") {
    const out = new URLSearchParams();
    const cursor = entries?.get("cursor");
    if (cursor && isValidStoreCursor(cursor)) out.set("cursor", cursor);
    const qs = out.toString();
    return `/${targetLocale}${subpath}${qs ? `?${qs}` : ""}`;
  }

  const storeDetail = ADMIN_STORE_DETAIL_PATTERN.exec(subpath);
  if (storeDetail) {
    return `/${targetLocale}/admin/stores/${storeDetail[1].toLowerCase()}`;
  }

  if (subpath === "/admin/merchants") {
    if (!entries) return `/${targetLocale}/admin/merchants`;
    const out = sanitizeDirectoryEntries(entries, false);
    const qs = out?.toString() ?? "";
    return `/${targetLocale}/admin/merchants${qs ? `?${qs}` : ""}`;
  }

  const merchantDetail = ADMIN_MERCHANT_DETAIL_PATTERN.exec(subpath);
  if (merchantDetail) {
    const targetPath = `/${targetLocale}/admin/merchants/${merchantDetail[1].toLowerCase()}`;
    if (!entries) return targetPath;
    const out = new URLSearchParams();
    const rawTab = entries.get("tab");
    const tab = parseDiscoveryTab(rawTab);
    if (rawTab === tab) out.set("tab", tab);

    const rawBack = entries.get("back");
    if (rawBack) {
      const safeBack = sanitizeBackContext(rawBack);
      if (safeBack) out.set("back", safeBack);
    }

    if (tab === "overview") {
      const commercialType = entries.get("commercialType");
      if (commercialType && COMMERCIAL_TYPES.has(commercialType)) out.set("commercialType", commercialType);
      if (entries.get("commercialEffective") === "1") out.set("commercialEffective", "1");
      const commercialCursor = entries.get("commercialCursor");
      if (commercialCursor && isValidDiscoveryCursor(commercialCursor)) out.set("commercialCursor", commercialCursor);
      const storeQ = entries.get("storeQ");
      if (storeQ && isSafeText(storeQ, 100)) out.set("storeQ", storeQ);
    } else if (tab === "journey") {
      const journeyCursor = entries.get("journeyCursor");
      if (journeyCursor && isValidDiscoveryCursor(journeyCursor)) out.set("journeyCursor", journeyCursor);
    } else if (tab === "value") {
      const valueMetric = entries.get("valueMetric");
      if (valueMetric && VALUE_METRICS.has(valueMetric)) out.set("valueMetric", valueMetric);
      if (entries.get("valueEffective") === "1") out.set("valueEffective", "1");
      const valueCursor = entries.get("valueCursor");
      if (valueCursor && isValidDiscoveryCursor(valueCursor)) out.set("valueCursor", valueCursor);
      const compareBaseline = entries.get("compareBaseline");
      if (compareBaseline && UUID_PATTERN.test(compareBaseline)) out.set("compareBaseline", compareBaseline.toLowerCase());
      const compareAgainst = entries.get("compareAgainst");
      if (compareAgainst && UUID_PATTERN.test(compareAgainst)) out.set("compareAgainst", compareAgainst.toLowerCase());
    } else if (tab === "notes") {
      const noteKind = entries.get("noteKind");
      if (noteKind && NOTE_KINDS.has(noteKind)) out.set("noteKind", noteKind);
      if (entries.get("noteEffective") === "1") out.set("noteEffective", "1");
      const noteCursor = entries.get("noteCursor");
      if (noteCursor && isValidDiscoveryCursor(noteCursor)) out.set("noteCursor", noteCursor);
    }

    const qs = out.toString();
    return `${targetPath}${qs ? `?${qs}` : ""}`;
  }

  if (subpath === "/admin/audit") {
    const out = new URLSearchParams();
    const rawScope = entries?.get("scope");
    const scope = rawScope === "store" ? "store" : "platform";
    out.set("scope", scope);

    if (scope === "store") {
      const storeId = entries?.get("storeId");
      if (storeId && UUID_PATTERN.test(storeId)) out.set("storeId", storeId.toLowerCase());
    }

    const action = entries?.get("action");
    if (action && (founderAuditActions as readonly string[]).includes(action)) out.set("action", action);

    const reason = entries?.get("reason");
    if (reason && (founderAuditReasons as readonly string[]).includes(reason)) out.set("reason", reason);

    const cursor = entries?.get("cursor");
    if (cursor && UUID_PATTERN.test(cursor)) out.set("cursor", cursor.toLowerCase());

    const qs = out.toString();
    return `/${targetLocale}/admin/audit${qs ? `?${qs}` : ""}`;
  }

  return fallback;
}
