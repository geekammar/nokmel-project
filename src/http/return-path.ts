import { founderAuditActions, founderAuditReasons } from "@/i18n/founder-console";
import { discoveryTabs, parseBackQuery } from "@/ui/merchant-discovery-view";

const BASE = "https://nokmel.invalid";
const PREVIEW_PATH_PATTERN = /^\/(ar|en)\/app\/stores\/[0-9a-f-]+\/preview$/i;
const PREVIEW_QUERY_PATTERN = /^\?lang=(ar|en)$/;
const ORDER_LIST_PATH_PATTERN = /^\/(ar|en)\/app\/stores\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/orders$/i;
const ORDER_LIST_QUERY_PATTERN = /^\?(?:view=(?:attention|transfers)(?:&orderCursor=[\w-]{1,256})?|orderCursor=[\w-]{1,256})$/;
const CATALOG_PATH_PATTERN = /^\/(ar|en)\/app\/stores\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/products(?:\/categories)?$/i;
const CONVERSATION_PATH_PATTERN = /^\/(ar|en)\/app\/stores\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/conversations(?:\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})?$/i;
const INBOX_QUERY_PATTERN = /^\?cursor=[\w-]+$/;
const THREAD_QUERY_PATTERN = /^\?(?:cursor=[\w-]+(?:&inboxCursor=[\w-]+)?|inboxCursor=[\w-]+)$/;
const RETURN_QUERY_PATTERN = /^\?return=(storefront|merchant)$/;
const UUID_SEGMENT = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const ADMIN_STORE_PATH = new RegExp(`^/(?:ar|en)/admin/stores/${UUID_SEGMENT}$`, "i");
const ADMIN_PROFILE_PATH = new RegExp(`^/(?:ar|en)/admin/merchants/${UUID_SEGMENT}$`, "i");
const ADMIN_STORE_CURSOR_QUERY_PATTERN = /^\?cursor=[A-Za-z0-9_-]{1,256}$/;
const UUID_PATTERN = new RegExp(`^${UUID_SEGMENT}$`, "i");

type FounderTarget = "root" | "stores" | "store" | "merchants" | "profile" | "audit";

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
 * validated tab and the existing bounded directory back-context are kept.
 */
function validProfileQuery(search: string): boolean {
  if (!search) return true;
  const params = new URLSearchParams(search);
  const seen = new Set<string>();
  for (const [key, value] of params) {
    if (seen.has(key) || !["tab", "back"].includes(key) || value.length > 1_000) return false;
    seen.add(key);
  }
  const tab = params.get("tab");
  if (tab !== null && !(discoveryTabs as readonly string[]).includes(tab)) return false;
  const back = params.get("back");
  if (back !== null && parseBackQuery(back) === null) return false;
  return true;
}

function parseFounderTarget(value: unknown, locale: string): { url: URL; kind: FounderTarget } | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return null;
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
  if (url.origin !== BASE || url.hash) return null;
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
    kind === "root"
      ? search === "" || ADMIN_STORE_CURSOR_QUERY_PATTERN.test(search)
      : kind === "merchants"
        ? search === "" || parseBackQuery(search) !== null
        : kind === "profile"
          ? validProfileQuery(search)
          : kind === "audit"
            ? search === "" || validAuditQuery(search)
            : search === "";
  return validQuery ? url.pathname + url.search : null;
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
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return null;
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
  const previewLanguage = PREVIEW_PATH_PATTERN.test(url.pathname)
    && PREVIEW_QUERY_PATTERN.test(url.search);
  const orderView = ORDER_LIST_PATH_PATTERN.test(url.pathname)
    && ORDER_LIST_QUERY_PATTERN.test(url.search);
  const catalogJourney = CATALOG_PATH_PATTERN.test(url.pathname)
    && url.search === (url.pathname.endsWith("/categories") ? "?from=product" : "?new=1");
  const conversationPage = CONVERSATION_PATH_PATTERN.test(url.pathname)
    && (url.pathname.endsWith("/conversations") ? INBOX_QUERY_PATTERN : THREAD_QUERY_PATTERN).test(url.search);
  if (
    url.search && !RETURN_QUERY_PATTERN.test(url.search)
    && !previewLanguage && !orderView && !catalogJourney && !conversationPage
  ) {
    return null;
  }
  return url.pathname + url.search;
}
