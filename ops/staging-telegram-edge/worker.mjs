const MAX_BODY_BYTES = 64 * 1024; // Match server WEBHOOK_BODY_MAX_BYTES.
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const CHILD_PATH = new RegExp("^/api/channels/(?:notification/)?telegram/(" + UUID + ")/webhook$");
const DNS_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
const RENDER_HOST = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.onrender\.com$/;
const EDGE_SECRET = /^[A-Za-z0-9_-]{43,86}$/;
const TELEGRAM_SECRET = /^[A-Za-z0-9_-]{1,256}$/;

function reply(status) {
  return new Response(null, {status, headers: {"cache-control": "no-store"}});
}

function isTelegramAddress(address) {
  if (!address || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(address)) return false;
  const octets = address.split(".").map(Number);
  if (octets.some(value => value > 255)) return false;
  const [a, b, c] = octets;
  // Official Telegram-hosted Bot API webhook ranges; not the authentication layer.
  return (a === 149 && b === 154 && c >= 160 && c <= 175)
    || (a === 91 && b === 108 && c >= 4 && c <= 7);
}

async function readBody(body, declaredLength) {
  if (!body) return {status: 400};
  const reader = body.getReader();
  const bounded = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      if (value.byteLength > bounded.length - length) {
        void reader.cancel().catch(() => {});
        return {status: 413};
      }
      bounded.set(value, length);
      length += value.byteLength;
    }
  } catch {
    return {status: 400};
  } finally {
    reader.releaseLock();
  }
  if (!length || (declaredLength !== null && length !== Number(declaredLength))) return {status: 400};
  return {bytes: bounded.subarray(0, length)};
}

export function makeHandler(fetchUpstream = (url, options) => fetch(url, options)) {
  return async function handle(request, env) {
    const {EDGE_HOST, RENDER_STAGING_ORIGIN, NOKMEL_STAGING_TELEGRAM_EDGE_SECRET} = env;
    if (typeof EDGE_HOST !== "string" || !DNS_HOST.test(EDGE_HOST) ||
        typeof RENDER_STAGING_ORIGIN !== "string" ||
        typeof NOKMEL_STAGING_TELEGRAM_EDGE_SECRET !== "string" ||
        !EDGE_SECRET.test(NOKMEL_STAGING_TELEGRAM_EDGE_SECRET)) return reply(503);
    let origin;
    try {
      origin = new URL(RENDER_STAGING_ORIGIN);
    } catch {
      return reply(503);
    }
    if (origin.protocol !== "https:" || !RENDER_HOST.test(origin.hostname) ||
        origin.origin !== RENDER_STAGING_ORIGIN) return reply(503);

    const url = new URL(request.url);
    if (request.url !== "https://" + EDGE_HOST + url.pathname ||
        !CHILD_PATH.test(url.pathname)) return reply(404);
    if (request.method !== "POST") return reply(405);

    // Only Cloudflare's first-hop visitor address. Never use XFF or x-real-ip.
    if (request.headers.has("cf-worker") ||
        !isTelegramAddress(request.headers.get("cf-connecting-ip"))) return reply(403);

    const telegramSecret = request.headers.get("x-telegram-bot-api-secret-token");
    if (!telegramSecret || !TELEGRAM_SECRET.test(telegramSecret)) return reply(403);
    const contentType = request.headers.get("content-type");
    if (!contentType || !/^application\/json(?:;\s*charset\s*=\s*utf-8)?$/i.test(contentType)) return reply(415);
    const coding = request.headers.get("content-encoding");
    if (coding !== null && coding.toLowerCase() !== "identity") return reply(415);
    const declaredLength = request.headers.get("content-length");
    if (declaredLength !== null) {
      if (!/^(?:0|[1-9]\d*)$/.test(declaredLength)) return reply(400);
      if (Number(declaredLength) > MAX_BODY_BYTES) return reply(413);
    }

    const body = await readBody(request.body, declaredLength);
    if (!body.bytes) return reply(body.status);

    try {
      const result = await fetchUpstream(origin.origin + url.pathname, {
        method: "POST",
        // Rebuild headers rather than cloning the attacker-controlled request.
        headers: {
          "content-type": contentType,
          "x-telegram-bot-api-secret-token": telegramSecret,
          "x-nokmel-staging-telegram-edge": NOKMEL_STAGING_TELEGRAM_EDGE_SECRET,
        },
        body: body.bytes,
        redirect: "manual",
        signal: AbortSignal.timeout(12_000),
      });
      if (result.body) void result.body.cancel().catch(() => {});
      // Never relay Location, cookies, or the body; Telegram only needs ACK status.
      if (result.status >= 200 && result.status < 300) return reply(200);
      if (result.status >= 400 && result.status <= 599) return reply(result.status);
      return reply(502);
    } catch {
      // An uncertain origin outcome must be retried by Telegram, not by the edge.
      return reply(502);
    }
  };
}

export default {fetch: makeHandler()};
