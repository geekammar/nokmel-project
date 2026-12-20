import { founderAuditActions, founderAuditReasons } from "@/i18n/founder-console";
import { discoveryTabs, FOUNDER_CONTEXT_MAX, FOUNDER_DIRECTORY_QUERY_MAX } from "@/ui/merchant-discovery-view";

export const FOUNDER_RETURN_CONTEXT_HEADER = "x-nokmel-founder-return-context";

const BASE = "https://nokmel.invalid";
const PREVIEW_PATH_PATTERN = /^\/(ar|en)\/app\/stores\/[0-9a-f-]+\/preview$/i;
const PREVIEW_QUERY_PATTERN = /^\?lang=(ar|en)$/;
const ORDER_LIST_PATH_PATTERN = /^\/(ar|en)\/app\/stores\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/orders$/i;
const ORDER_LIST_QUERY_PATTERN = /^\?(?:view=(?:attention|transfers)(?:&orderCursor=[\w-]{1,256})?|orderCursor=[\w-]{1,256})$/;
const CATALOG_PATH_PATTERN = /^\/(ar|en)\/app\/stores\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/products(?:\/categories)?$/i;
const CONVERSATION_PATH_PATTERN = /^\/(ar|en)\/app\/stores\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/conversations(?:\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})?$/i;
const INBOX_QUERY_PATTERN = /^\?(?:view=waiting(?:&cursor=[\w-]+)?|cursor=[\w-]+)$/;
const THREAD_QUERY_PATTERN = /^\?(?:(?:cursor=[\w-]+(?:&inboxCursor=[\w-]+)?|inboxCursor=[\w-]+)(?:&inboxView=waiting)?|inboxView=waiting)$/;
const RETURN_QUERY_PATTERN = /^\?return=(storefront|merchant)$/;
// Matches assertUuid (src/modules/identity/validation.ts) and founder audit query validation.
const UUID_SEGMENT = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const MERCHANT_RETURN_PATH_MAX = 512;
// Longest supported Catalog detail path + percent-encoded query (three UTF-8
// bytes per UTF-16 code unit at most) + allowed status and base64url cursor.
const CATALOG_CONTEXT_RETURN_PATH_MAX =
  "/ar/app/stores/".length + 36 + "/products/".length + 36 +
  "?q=".length + 80 * 9 + "&status=published".length + "&productCursor=".length + 256;
const CATALOG_CONTEXT_PATH = new RegExp(`^/(?:ar|en)/app/stores/${UUID_SEGMENT}/products(?:/categories|/${UUID_SEGMENT})?$`, "i");
const TELEGRAM_SETTINGS_PATH = new RegExp(`^/(?:ar|en)/app/stores/${UUID_SEGMENT}/settings/telegram$`, "i");
const ADMIN_STORE_PATH = new RegExp(`^/(?:ar|en)/admin/stores/${UUID_SEGMENT}$`, "i");
const ADMIN_PROFILE_PATH = new RegExp(`^/(?:ar|en)/admin/merchants/${UUID_SEGMENT}$`, "i");
const UUID_PATTERN = new RegExp(`^${UUID_SEGMENT}$`, "i");
const CONTROL_OR_SURROGATE = /[\p{Cc}\p{Cs}]/u;
const DISCOVERY_QUERY_KEYS = [
  "q", "archive", "segment", "primaryChannel", "pilotState", "followUp",
  "followUpFrom", "followUpThrough", "limit", "cursor",
] as const;
const DISCOVERY_ARCHIVES = ["active", "archived", "all"] as const;
const DISCOVERY_SEGMENTS = ["S1", "S2", "S3", "S4", "unknown"] as const;
const DISCOVERY_CHANNELS = [
  "telegram", "whatsapp", "instagram", "facebook", "marketplace", "web_store", "in_person", "other", "unknown",
] as const;
const DISCOVERY_PILOT_STATES = ["proposed", "participating", "completed", "stopped", "unknown"] as const;
const DISCOVERY_FOLLOW_UPS = ["due", "upcoming", "unset"] as const;
const DISCOVERY_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{6}Z$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]{1,256}$/;

type FounderTarget = "root" | "stores" | "store" | "merchants" | "profile" | "audit";

function decodeBase64Url(value: string): string | null {
  if (!BASE64URL_PATTERN.test(value) || value.length % 4 === 1) return null;
  const padded = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  try {
    return atob(padded);
  } catch {
    return null;
  }
}

/** Matches decodeStoreCursor (src/modules/stores/validation.ts) without importing server modules. */
function validStoreCursor(value: string): boolean {
  const decoded = decodeBase64Url(value);
  if (!decoded) return false;
  try {
    const parsed = JSON.parse(decoded) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    const record = parsed as Record<string, unknown>;
    if (typeof record.createdAt !== "string" || typeof record.id !== "string") return false;
    if (Number.isNaN(new Date(record.createdAt).getTime())) return false;
    return UUID_PATTERN.test(record.id);
  } catch {
    return false;
  }
}

function validStoreListQuery(search: string): boolean {
  if (!search) return true;
  const params = new URLSearchParams(search);
  const entries = [...params.entries()];
  if (entries.length !== 1) return false;
  const [key, value] = entries[0];
  return key === "cursor" && validStoreCursor(value);
}

function validCatalogContextQuery(search: string): boolean {
  const entries = [...new URLSearchParams(search)];
  if (!entries.length || entries.length > 3) return false;
  const seen = new Set<string>();
  for (const [key, value] of entries) {
    if (seen.has(key)) return false;
    seen.add(key);
    if (key === "q") {
      if (!value.trim() || value.length > 80 || CONTROL_OR_SURROGATE.test(value)) return false;
    } else if (key === "status") {
      if (value !== "draft" && value !== "published" && value !== "archived") return false;
    } else if (key === "productCursor") {
      // Catalog and store lookups share the same timestamp + UUID cursor shape.
      if (!validStoreCursor(value)) return false;
    } else {
      return false;
    }
  }
  return true;
}

function validCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validDiscoveryCursor(value: string): boolean {
  if (value.length !== 64 || value[27] !== ".") return false;
  const instant = value.slice(0, 27);
  if (!DISCOVERY_INSTANT_PATTERN.test(instant) || !validCalendarDate(instant.slice(0, 10))) return false;
  return UUID_PATTERN.test(value.slice(28));
}

/**
 * Pure semantic validator matching src/modules/merchant-discovery/directory.ts
 * and src/db/schema.ts for both /admin/merchants queries and nested `back`.
 */
function validDiscoveryQuery(value: string): boolean {
  if (value.length === 0 || value.length > FOUNDER_DIRECTORY_QUERY_MAX) return false;
  const raw = value.startsWith("?") ? value.slice(1) : value;
  if (raw.length === 0) return false;
  try { decodeURIComponent(raw); } catch { return false; }
  const params = new URLSearchParams(raw);
  const seen = new Set<string>();
  for (const [key, entry] of params) {
    if (!(DISCOVERY_QUERY_KEYS as readonly string[]).includes(key) || seen.has(key)) return false;
    if (entry.length === 0 || entry.length > 200 || CONTROL_OR_SURROGATE.test(entry)) return false;
    seen.add(key);
    switch (key) {
      case "q":
        if (entry.length > 100 || entry.trim().length === 0) return false;
        break;
      case "archive":
        if (!(DISCOVERY_ARCHIVES as readonly string[]).includes(entry)) return false;
        break;
      case "segment":
        if (!(DISCOVERY_SEGMENTS as readonly string[]).includes(entry)) return false;
        break;
      case "primaryChannel":
        if (!(DISCOVERY_CHANNELS as readonly string[]).includes(entry)) return false;
        break;
      case "pilotState":
        if (!(DISCOVERY_PILOT_STATES as readonly string[]).includes(entry)) return false;
        break;
      case "followUp":
        if (!(DISCOVERY_FOLLOW_UPS as readonly string[]).includes(entry)) return false;
        break;
      case "followUpFrom":
      case "followUpThrough":
        if (!validCalendarDate(entry)) return false;
        break;
      case "limit": {
        if (!/^\d{1,2}$/.test(entry)) return false;
        const limit = Number(entry);
        if (!Number.isInteger(limit) || limit < 1 || limit > 50) return false;
        break;
      }
      case "cursor":
        if (!validDiscoveryCursor(entry)) return false;
        break;
    }
  }
  const from = params.get("followUpFrom");
  const through = params.get("followUpThrough");
  const followUp = params.get("followUp");
  if ((from && through && from > through) || (followUp === "unset" && (from || through))) return false;
  return seen.size > 0;
}

/**
 * Strict bounded validation for the audit destination: an explicit scope is
 * required, the store identifier is required exactly for the store scope, and
 * the action, reason and cursor must match the existing allowlists.
 */
function validAuditQuery(search: string): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search);
  const scope = params.get("scope");
  if (scope !== "platform" && scope !== "store") return false;
  const keys = ["scope", "storeId", "action", "reason", "cursor"];
  const seen = new Set<string>();
  for (const [key, value] of params) {
    if (seen.has(key) || !keys.includes(key) || value.length > 200) return false;
    seen.add(key);
  }
  if (scope === "store") {
    const storeId = params.get("storeId");
    if (!storeId || !UUID_PATTERN.test(storeId)) return false;
  } else if (params.get("storeId") !== null) {
    return false;
  }
  const action = params.get("action");
  if (action !== null && !(founderAuditActions as readonly string[]).includes(action)) return false;
  const reason = params.get("reason");
  if (reason !== null && !(founderAuditReasons as readonly string[]).includes(reason)) return false;
  const cursor = params.get("cursor");
  if (cursor !== null && !UUID_PATTERN.test(cursor)) return false;
  return true;
}

/**
 * Strict bounded validation for the merchant-profile destination: only the
 * validated tab and a semantically validated directory back-context are kept.
 */
function validProfileQuery(search: string): boolean {
  if (!search) return true;
  const params = new URLSearchParams(search);
  const seen = new Set<string>();
  const tab = params.get("tab") ?? "overview";
  if (!(discoveryTabs as readonly string[]).includes(tab)) return false;
  const tabKeys: Record<string, readonly string[]> = {
    overview: ["storeQ", "commercialType", "commercialEffective", "commercialCursor"],
    journey: ["journeyCursor"],
    notes: ["noteKind", "noteEffective", "noteCursor"],
    value: ["valueMetric", "valueEffective", "valueCursor", "compareBaseline", "compareAgainst"],
  };
  const choices: Record<string, readonly string[]> = {
    commercialType: ["offer", "response", "payment", "renewal"],
    noteKind: ["interview", "friction", "feature_request", "support", "positive_value", "stop_reason", "general", "follow_up"],
    valueMetric: ["order_entry_duration", "order_admin_duration", "lost_orders", "operational_errors", "tool_count", "manual_steps", "perceived_value"],
  };
  for (const [key, value] of params) {
    if (seen.has(key) || !["tab", "back", ...tabKeys[tab]].includes(key) || value.length > FOUNDER_DIRECTORY_QUERY_MAX || CONTROL_OR_SURROGATE.test(value)) return false;
    if (choices[key] && !choices[key].includes(value)) return false;
    if (key.endsWith("Effective") && value !== "1") return false;
    if (key.endsWith("Cursor") && !validDiscoveryCursor(value)) return false;
    if (key.startsWith("compare") && !UUID_PATTERN.test(value)) return false;
    if (key === "storeQ" && value.length > 100) return false;
    seen.add(key);
  }
  const back = params.get("back");
  if (back !== null && (back.startsWith("?") || !validDiscoveryQuery(back))) return false;
  return true;
}

function parseFounderTarget(value: unknown, locale: string): { url: URL; kind: FounderTarget } | null {
  if (typeof value !== "string" || value.length === 0 || value.length > FOUNDER_CONTEXT_MAX) return null;
  if (!value.startsWith("/") || value.includes("//") || value.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f@]/.test(value)) return null;
  // Dot segments are rejected raw: URL canonicalization must never be relied
  // on to neutralize traversal in a redirect context.
  if (/(^|\/)\.\.?(\/|$)/.test(value.split(/[?#]/, 1)[0])) return null;
  // Founder routes are plain ASCII: reject encoded path segments that could
  // smuggle separators, dot segments or nested encodings.
  if (value.split(/[?#]/, 1)[0].includes("%")) return null;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE || value.includes("#")) return null;
  try { decodeURIComponent(url.search); } catch { return null; }
  const { pathname } = url;
  if (!pathname.startsWith(`/${locale}/admin`)) return null;
  if (pathname === `/${locale}/admin`) return { url, kind: "root" };
  if (pathname === `/${locale}/admin/stores`) return { url, kind: "stores" };
  if (pathname === `/${locale}/admin/merchants`) return { url, kind: "merchants" };
  if (pathname === `/${locale}/admin/audit`) return { url, kind: "audit" };
  if (ADMIN_STORE_PATH.test(pathname)) return { url, kind: "store" };
  if (ADMIN_PROFILE_PATH.test(pathname)) return { url, kind: "profile" };
  return null;
}

/**
 * Validates a post-login destination for the dedicated Founder entry. Only
 * founder-scoped routes in the current locale are accepted, with route-specific
 * validated query contexts. Everything else — including merchant destinations —
 * returns null so callers fall back to the founder landing page.
 */
export function assertFounderDestination(value: unknown, locale: string): string | null {
  const target = parseFounderTarget(value, locale);
  if (!target) return null;
  const { url, kind } = target;
  const search = url.search;
  const validQuery =
    kind === "root" || kind === "stores"
      ? validStoreListQuery(search)
      : kind === "merchants"
        ? search === "" || validDiscoveryQuery(search)
        : kind === "profile"
          ? validProfileQuery(search)
          : kind === "audit"
            ? search === "" || validAuditQuery(search)
            : search === "";
  const destination = url.pathname + url.search;
  return validQuery && destination.length <= FOUNDER_CONTEXT_MAX ? destination : null;
}

/**
 * Validates a founder login destination while preserving legacy shared-login
 * behavior: founder routes are preferred, and an otherwise valid merchant
 * destination is still accepted for compatibility.
 */
export function assertFounderReturnPath(value: unknown, locale: string): string | null {
  return assertFounderDestination(value, locale) ?? assertReturnPath(value, locale);
}

/**
 * Validates a post-login destination. Only relative paths inside the current
 * locale's authorized app area are accepted, with known query parameters
 * and no fragment. Everything else falls back to the default
 * landing page, so a crafted `next` can never open an external or admin page.
 */
export function assertReturnPath(value: unknown, locale: string): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > CATALOG_CONTEXT_RETURN_PATH_MAX) return null;
  if (!value.startsWith("/") || value.includes("//") || value.includes("\\")) return null;
  if (/[\u0000-\u001f\u007f@]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  if (!url.pathname.startsWith(`/${locale}/app/`)) return null;
  if (url.hash) return null;
  const deliveryStatus = url.search === "?return=delivery-status" && TELEGRAM_SETTINGS_PATH.test(url.pathname);
  const previewLanguage = PREVIEW_PATH_PATTERN.test(url.pathname)
    && PREVIEW_QUERY_PATTERN.test(url.search);
  const orderView = ORDER_LIST_PATH_PATTERN.test(url.pathname)
    && ORDER_LIST_QUERY_PATTERN.test(url.search);
  const catalogJourney = CATALOG_PATH_PATTERN.test(url.pathname)
    && url.search === (url.pathname.endsWith("/categories") ? "?from=product" : "?new=1");
  const catalogContext = CATALOG_CONTEXT_PATH.test(url.pathname) && validCatalogContextQuery(url.search);
  // The normal 512-character limit still applies to every other destination.
  // Only a normalized Catalog context URL can use the encoding allowance.
  if (value.length > MERCHANT_RETURN_PATH_MAX) {
    if (!catalogContext) return null;
    const query = new URLSearchParams(url.search);
    const q = query.get("q");
    if (!q || q !== q.trim() || value !== `${url.pathname}?${query}`) return null;
  }
  const conversationPage = CONVERSATION_PATH_PATTERN.test(url.pathname)
    && (url.pathname.endsWith("/conversations") ? INBOX_QUERY_PATTERN : THREAD_QUERY_PATTERN).test(url.search);
  if (
    url.search && !RETURN_QUERY_PATTERN.test(url.search)
    && !deliveryStatus && !previewLanguage && !orderView && !catalogJourney && !catalogContext && !conversationPage
  ) {
    return null;
  }
  return url.pathname + url.search;
}

/** Build the dedicated entry using only a validated local Founder destination. */
export function founderLoginHref(locale: string, destination?: string | null): string {
  const next = assertFounderDestination(destination, locale);
  return `/${locale}/admin/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
}
