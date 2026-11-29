import { NextResponse, type NextRequest } from "next/server";
import { PREAUTH_COOKIE, preauthCookieOptions } from "@/shared/cookies";

export function proxy(request: NextRequest) {
  const response =
    request.nextUrl.pathname === "/"
      ? NextResponse.redirect(new URL("/ar", request.url))
      : NextResponse.next();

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
