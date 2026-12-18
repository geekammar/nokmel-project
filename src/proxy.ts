import { NextResponse, type NextRequest } from "next/server";
import { assertFounderDestination, FOUNDER_RETURN_CONTEXT_HEADER } from "@/http/return-path";
import { evaluateRoutePolicy } from "@/http/route-policy";
import { PREAUTH_COOKIE, preauthCookieOptions } from "@/shared/cookies";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const routePolicy = evaluateRoutePolicy({
    pathname,
    requestOrigin: request.nextUrl.origin,
    hostHeader: request.headers.get("host"),
    forwardedHost: request.headers.get("x-forwarded-host"),
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });
  if (!routePolicy.allowed) {
    return NextResponse.json(
      { error: { code: "route_host_rejected" } },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  const locale = pathname.split("/")[1];
  const target = locale === "en" || locale === "ar"
    ? assertFounderDestination(pathname + search, locale) ?? assertFounderDestination(pathname, locale)
    : null;
  // Never trust a client-supplied navigation context.
  let next = () => NextResponse.next();
  if (target || request.headers.has(FOUNDER_RETURN_CONTEXT_HEADER)) {
    const headers = new Headers(request.headers);
    headers.delete(FOUNDER_RETURN_CONTEXT_HEADER);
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

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
