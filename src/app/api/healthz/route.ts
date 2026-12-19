export function GET() {
  const candidate = process.env.RENDER_GIT_COMMIT
    ?? process.env.VERCEL_GIT_COMMIT_SHA
    ?? process.env.BUILD_SHA;
  const sha = candidate && /^[a-f0-9]{40}$/i.test(candidate) ? candidate.toLowerCase() : null;
  return Response.json(
    { service: "nokmel", status: "ok", sha },
    { headers: { "Cache-Control": "no-store" } },
  );
}
