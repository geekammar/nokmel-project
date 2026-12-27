import { NextResponse, type NextRequest } from "next/server";
import { assertFounderDestination, FOUNDER_RETURN_CONTEXT_HEADER } from "@/http/return-path";
import { PRODUCTION_EDGE_HEADER, productionEdgeAllowed, requiresProductionEdge } from "@/http/production-edge";
import { evaluateRoutePolicy } from "@/http/route-policy";
import { evaluateStagingAccess, usesStagingBrowserAppAuth } from "@/http/staging-access";
import { PREAUTH_COOKIE, preauthCookieOptions } from "@/shared/cookies";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const appAuthStaging = usesStagingBrowserAppAuth() && pathname !== "/api/healthz";
  const productionEdge = requiresProductionEdge();
  const routePolicy = evaluateRoutePolicy({
    pathname,
    enforceCanonicalHost: appAuthStaging,
    hostHeader: request.headers.get("host"),
    forwardedHost: request.headers.get("x-forwarded-host"),
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });
  if (!productionEdge && !routePolicy.allowed) {
    return NextResponse.json(
      { error: { code: "route_host_rejected" } },
      { status: 403, headers: {
        "Cache-Control": "no-store",
        ...(appAuthStaging ? { "X-Robots-Tag": "noindex, nofollow" } : {}),
      } },
    );
  }
  const stagingAccess = evaluateStagingAccess(
    pathname,
    request.headers.get("authorization"),
    request.headers.get("x-forwarded-proto"),
    { method: request.method, search: request.nextUrl.search, proof: request.headers.get("x-nokmel-staging-telegram-edge"), telegramSecret: request.headers.get("x-telegram-bot-api-secret-token") },
    request.method,
  );
  if (!stagingAccess.allowed) {
    const misconfigured = stagingAccess.reason === "misconfigured";
    const integrationDisabled = stagingAccess.reason === "integration_disabled";
    const browserRouteDisabled = stagingAccess.reason === "browser_route_disabled";
    const hidden = integrationDisabled || browserRouteDisabled;
    const code = misconfigured ? "staging_access_unavailable"
      : integrationDisabled ? "staging_integration_disabled"
      : browserRouteDisabled ? "staging_browser_route_disabled"
      : "staging_access_required";
    return NextResponse.json(
      { error: { code } },
      {
        status: misconfigured ? 503 : hidden ? 404 : 401,
        headers: {
          "Cache-Control": "no-store, private, max-age=0",
          Pragma: "no-cache",
          ...(appAuthStaging ? { "X-Robots-Tag": "noindex, nofollow" } : {}),
          ...(!misconfigured && !hidden ? { "WWW-Authenticate": 'Basic realm="Nokmel Prelaunch Staging", charset="UTF-8"' } : {}),
        },
      },
    );
  }
  if (productionEdge && !productionEdgeAllowed({ pathname, search, method: request.method, headers: request.headers })) {
    return NextResponse.json({ error: { code: "route_host_rejected" } }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  const locale = pathname.split("/")[1];
  const target = locale === "en" || locale === "ar"
    ? assertFounderDestination(pathname + search, locale) ?? assertFounderDestination(pathname, locale)
    : null;
  // Never trust a client-supplied navigation context.
  let next = () => NextResponse.next();
  if (stagingAccess.required || target || request.headers.has(FOUNDER_RETURN_CONTEXT_HEADER) ||
      (productionEdge && !pathname.endsWith("/webhook"))) {
    const headers = new Headers(request.headers);
    // The shared Basic credential is only for this outer gate. Do not expose
    // it to route handlers, Server Components, or Server Actions downstream.
    if (stagingAccess.required) headers.delete("authorization");
    headers.delete(FOUNDER_RETURN_CONTEXT_HEADER);
    if (productionEdge && !pathname.endsWith("/webhook")) headers.delete(PRODUCTION_EDGE_HEADER);
    if (target) headers.set(FOUNDER_RETURN_CONTEXT_HEADER, target);
    next = () => NextResponse.next({ request: { headers } });
  }
  const response =
    request.nextUrl.pathname === "/"
      ? NextResponse.redirect(new URL("/ar", request.url))
      : next();

  if (!request.cookies.get(PREAUTH_COOKIE)) {
    response.cookies.set(
      PREAUTH_COOKIE,
      `${crypto.randomUUID()}${crypto.randomUUID()}`,
      preauthCookieOptions(),
    );
  }

  if (stagingAccess.required) {
    response.headers.set("Cache-Control", "no-store, private, max-age=0");
    response.headers.set("Pragma", "no-cache");
    if (appAuthStaging) response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
