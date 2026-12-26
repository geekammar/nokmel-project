// Telegram's Android app variants may both claim ordinary t.me links.
export function telegramBotDestination(raw: string, userAgent: string, returnUrl: string): string | null {
  const link = URL.parse(raw);
  if (!link || link.origin !== "https://t.me" || link.username || link.password || link.hash) return null;
  const username = link.pathname.slice(1);
  if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(username)) return null;
  const params = [...link.searchParams];
  if (params.length > 1 || (params.length === 1 &&
    (params[0][0] !== "start" || !/^[A-Za-z0-9_-]{1,64}$/.test(params[0][1])))) return null;
  if (!/Android/i.test(userAgent)) return link.href;
  const fallback = URL.parse(returnUrl);
  if (!fallback || !["http:", "https:"].includes(fallback.protocol) || fallback.username || fallback.password) return null;
  const query = new URLSearchParams({ domain: username });
  if (params.length) query.set("start", params[0][1]);
  return `intent://resolve?${query}#Intent;scheme=tg;package=org.telegram.messenger;S.browser_fallback_url=${encodeURIComponent(fallback.href)};end`;
}

/** Use the same validated destination for both automatic navigation and the
 * actual fallback anchor, so even a direct tap never hands Android a generic
 * t.me URL that Telegram X can claim. */
export function telegramBotHref(raw: string): string | null {
  if (typeof window === "undefined" || typeof navigator === "undefined") return null;
  const fallback = new URL(window.location.href);
  fallback.searchParams.delete("return");
  return telegramBotDestination(raw, navigator.userAgent, fallback.href);
}

export function openTelegramBot(raw: string): boolean {
  const destination = telegramBotHref(raw);
  if (!destination) return false;
  window.location.assign(destination);
  return true;
}

/** A user-initiated start opens the Android app immediately. Desktop retains
 * the continuation link; status reads never call this function. */
export function openNewManagedBotAttempt(raw: string | null): boolean {
  return !!raw && typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent) && openTelegramBot(raw);
}
