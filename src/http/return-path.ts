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
const ADMIN_STORE_PATH = /^\/(?:ar|en)\/admin\/stores\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function assertFounderReturnPath(value: unknown, locale: string): string | null {
  if (typeof value !== "string") return null;
  if (value === `/${locale}/admin` || (value.startsWith(`/${locale}/admin/`) && ADMIN_STORE_PATH.test(value))) return value;
  return assertReturnPath(value, locale);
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
