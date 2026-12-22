import { isIPv4 } from "node:net";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const webhookPath = new RegExp(
  `^/api/channels/(?:(?:notification/)?telegram/${UUID}|managed/telegram/(?:storefront|merchant))/webhook$`,
);
const maxBytes = 64 * 1024;
const telegramSecretHeader = "x-telegram-bot-api-secret-token";
const stagingProofHeader = "x-nokmel-staging-telegram-edge";

const reply = (status) => new Response(null, {
  status,
  headers: { "cache-control": "no-store" },
});

function resolveWebhookPath(url, fixedPath) {
  if (!url.search) return fixedPath ?? url.pathname;
  if (fixedPath) return null;

  // Vercel dynamic functions can include the matched segment in request.url.
  // Only accept that one parameter and forward a canonical path without it.
  const params = [...url.searchParams];
  if (params.length !== 1) return null;
  const [key, id] = params[0];
  const prefix = key === "connectionId" ? "/api/channels/telegram"
    : key === "botId" ? "/api/channels/notification/telegram"
      : null;
  if (!prefix) return null;
  const canonical = `${prefix}/${id}/webhook`;
  const template = `${prefix}/[${key}]/webhook`;
  if (url.pathname !== canonical && url.pathname !== template && url.pathname !== template.replace("[", "%5B").replace("]", "%5D")) return null;
  return canonical;
}

function telegramSource(request) {
  const source = request.headers.get("x-vercel-forwarded-for");
  if (!source || !isIPv4(source)) return false;
  const [first, second, third] = source.split(".").map(Number);
  return (first === 149 && second === 154 && third >= 160 && third <= 175) ||
    (first === 91 && second === 108 && third >= 4 && third <= 7);
}

/** @param {string | null} [fixedPath] */
export async function POST(request, fixedPath = null) {
  const url = new URL(request.url);
  const publicPath = resolveWebhookPath(url, fixedPath);
  if (!publicPath || !webhookPath.test(publicPath)) return reply(404);
  if (request.method !== "POST") return reply(405);

  const secret = request.headers.get(telegramSecretHeader);
  if (!secret || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return reply(401);
  if (Number(request.headers.get("content-length")) > maxBytes) return reply(413);
  if (!request.body) return reply(400);

  const { NOKMEL_RENDER_STAGING_EDGE_ORIGIN: edgeOrigin,
    NOKMEL_RENDER_STAGING_ORIGIN: renderOrigin,
    NOKMEL_STAGING_TELEGRAM_EDGE_SECRET: edgeProof } = process.env;
  const staging = [edgeOrigin, renderOrigin, edgeProof].some((value) => value !== undefined);
  let target;
  let proof;
  if (staging) {
    // Use only a first-hop deployment with independently verified Vercel
    // source-header behavior. Staging must never fall through to legacy QA.
    target = URL.parse(renderOrigin ?? "");
    if (!target || target.origin !== renderOrigin ||
        !/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(renderOrigin) ||
        edgeOrigin === renderOrigin || !edgeProof || !/^[A-Za-z0-9_-]{43,86}$/.test(edgeProof) ||
        edgeProof === process.env.NOKMEL_VERCEL_BYPASS_SECRET) return reply(503);
    if (!edgeOrigin || url.origin !== edgeOrigin || url.protocol !== "https:" ||
        (fixedPath && url.pathname !== fixedPath)) return reply(404);
    if (!telegramSource(request) || edgeProof === secret) return reply(403);
    const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    const encoding = request.headers.get("content-encoding");
    if (contentType !== "application/json" || (encoding !== null && encoding !== "identity")) return reply(415);
    proof = { [stagingProofHeader]: edgeProof };
  } else {
    target = URL.parse(process.env.NOKMEL_DASHBOARD_ORIGIN ?? "");
    const access = process.env.NOKMEL_VERCEL_BYPASS_SECRET;
    if (!access) return reply(503);
    proof = { "x-vercel-protection-bypass": access };
  }
  if (!target || target.protocol !== "https:" || target.href !== `${target.origin}/` ||
      target.username || target.password) return reply(503);

  try {
    const reader = request.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return reply(413);
      }
      chunks.push(value);
    }
    const upstream = await fetch(new URL(publicPath, target), {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(25_000),
      headers: {
        "content-type": "application/json",
        [telegramSecretHeader]: secret,
        ...proof,
      },
      body: Buffer.concat(chunks),
    });
    await upstream.body?.cancel();
    return reply(upstream.status >= 300 && upstream.status < 400 ? 502 : upstream.status);
  } catch {
    return reply(502);
  }
}

