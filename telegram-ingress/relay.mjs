const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";
const webhookPath = new RegExp(
  `^/api/channels/(?:(?:notification/)?telegram/${UUID}|managed/telegram/(?:storefront|merchant))/webhook$`,
);
const maxBytes = 64 * 1024;

const reply = (status) => new Response(null, {
  status,
  headers: { "cache-control": "no-store" },
});

export async function POST(request, fixedPath = null) {
  const { pathname, search } = new URL(request.url);
  const publicPath = fixedPath ?? pathname;
  if (search || !webhookPath.test(publicPath)) return reply(404);
  if (request.method !== "POST") return reply(405);

  const secret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!secret || !/^[A-Za-z0-9_-]{32,256}$/.test(secret)) return reply(401);
  if (Number(request.headers.get("content-length")) > maxBytes) return reply(413);
  if (!request.body) return reply(400);

  const target = URL.parse(process.env.NOKMEL_DASHBOARD_ORIGIN ?? "");
  const access = process.env.NOKMEL_VERCEL_BYPASS_SECRET;
  if (!target || target.protocol !== "https:" || target.href !== `${target.origin}/` ||
      target.username || target.password || !access) return reply(503);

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
        "x-telegram-bot-api-secret-token": secret,
        "x-vercel-protection-bypass": access,
      },
      body: Buffer.concat(chunks),
    });
    await upstream.body?.cancel();
    return reply(upstream.status >= 300 && upstream.status < 400 ? 502 : upstream.status);
  } catch {
    return reply(502);
  }
}

