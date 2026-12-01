const BASE = "https://nokmel.invalid";
const RETURN_QUERY_PATTERN = /^\?return=(storefront|merchant)$/;

/**
 * Validates a post-login destination. Only relative paths inside the current
 * locale's authorized app area are accepted, with the single known section
 * return parameter and no fragment. Everything else falls back to the default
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
  if (url.search && !RETURN_QUERY_PATTERN.test(url.search)) return null;
  return url.pathname + url.search;
}
