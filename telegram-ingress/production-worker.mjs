// Cloudflare Worker: attach only app and telegram routes in the approved zone.
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const webhookPath = new RegExp(`^/api/channels/(?:(?:notification/)?telegram/${UUID}|managed/telegram/(?:storefront|merchant))/webhook$`);
const proofHeader = "x-nokmel-production-edge";
const botHeader = "x-telegram-bot-api-secret-token";
const maxBytes = 65536;
const reply = status => new Response(null, {status, headers: {"cache-control": "no-store"}});
function exactOrigin(value) {
  try { const u = new URL(value); return u.protocol === "https:" && u.origin === value ? value : null; } catch { return null; }
}
function telegramSource(ip) {
  if (!ip || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(ip)) return false;
  const [a,b,c,d] = ip.split(".").map(Number);
  return d <= 255 && ((a === 149 && b === 154 && c >= 160 && c <= 175) ||
    (a === 91 && b === 108 && c >= 4 && c <= 7));
}
async function boundedBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("deadline")), 5000); });
  try {
    const chunks = [];
    let size = 0;
    while (true) {
      const {done,value} = await Promise.race([reader.read(), timeout]);
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) return null;
      chunks.push(value);
    }
    if (!size || (request.headers.has("content-length") && Number(request.headers.get("content-length")) !== size)) return null;
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    return body;
  } finally { clearTimeout(timer); void reader.cancel().catch(() => {}); }
}
export default {
  async fetch(request, env) {
    const app = exactOrigin(env.APP_ORIGIN);
    const telegram = exactOrigin(env.TELEGRAM_WEBHOOK_ORIGIN);
    const proof = env.NOKMEL_PRODUCTION_EDGE_SECRET;
    if (!app || !telegram || app === telegram || !proof || !/^[A-Za-z0-9_-]{43,86}$/.test(proof)) return reply(503);
    const url = new URL(request.url);
    const webhook = webhookPath.test(url.pathname);
    if (url.origin !== (webhook ? telegram : app)) return reply(404);
    try {
      if (webhook) {
        if (request.method !== "POST" || url.search) return reply(404);
        // Only the platform-generated first-hop address is used. Disable workers.dev
        // and preview URLs and verify spoof rejection before real traffic.
        if (!telegramSource(request.headers.get("cf-connecting-ip"))) return reply(403);
        const secret = request.headers.get(botHeader);
        if (!secret || !/^[A-Za-z0-9_-]{32,256}$/.test(secret) || secret === proof) return reply(401);
        const length = request.headers.get("content-length");
        if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) return reply(413);
        if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") ?? "") ||
            (request.headers.has("content-encoding") && request.headers.get("content-encoding") !== "identity")) return reply(415);
        const body = await boundedBody(request);
        if (!body) return reply(400);
        const response = await fetch(url, {method:"POST", redirect:"manual", signal: AbortSignal.timeout(25000),
          headers: {"content-type":"application/json", [botHeader]:secret, [proofHeader]:proof}, body});
        await response.body?.cancel();
        return reply(response.status >= 300 && response.status < 400 ? 502 : response.status);
      }
      // Same-route fetch reaches the configured DNS origin. Do not forward a
      // caller-supplied proof, proxy host headers, or Telegram token.
      const headers = new Headers(request.headers);
      for (const name of [proofHeader, botHeader, "x-forwarded-host", "x-forwarded-proto", "forwarded"]) headers.delete(name);
      headers.set(proofHeader, proof);
      return await fetch(new Request(request, {headers, redirect:"manual"}), {cf:{cacheEverything:false, cacheTtl:0}});
    } catch { return reply(502); }
  }
};
