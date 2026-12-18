import { NextResponse, type NextRequest } from "next/server";
import type { IssuedSession } from "@/modules/identity";
import { AppError, MFA_CHALLENGE_SECONDS } from "@/modules/identity";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  MFA_PENDING_COOKIE,
  SESSION_COOKIE,
  csrfCookieOptions,
  sessionCookieOptions,
} from "@/shared/cookies";

export function apiJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export function apiError(error: unknown): NextResponse {
  if (error instanceof AppError) {
    const response = apiJson(
      {
        error: {
          code: error.code,
          ...(error.field ? { field: error.field } : {}),
          ...(error.details ? { details: error.details } : {}),
        },
      },
      error.status,
    );
    if (error.retryAfterSeconds) {
      response.headers.set("Retry-After", String(error.retryAfterSeconds));
    }
    return response;
  }
  return apiJson({ error: { code: "internal" } }, 500);
}

export function setSessionCookies(response: NextResponse, session: IssuedSession): void {
  const maxAge = Math.max(1, Math.floor((session.expiresAt.getTime() - Date.now()) / 1000));
  response.cookies.set(SESSION_COOKIE, session.sessionToken, sessionCookieOptions(maxAge));
  response.cookies.set(CSRF_COOKIE, session.csrfToken, csrfCookieOptions(maxAge));
}

export function clearSessionCookies(response: NextResponse): void {
  response.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(0));
  response.cookies.set(CSRF_COOKIE, "", csrfCookieOptions(0));
}

export function setMfaPendingCookie(response: NextResponse, token = ""): void {
  response.cookies.set(MFA_PENDING_COOKIE, token, {
    ...sessionCookieOptions(token ? MFA_CHALLENGE_SECONDS : 0),
    sameSite: "strict",
  });
}

export function csrfHeader(request: NextRequest): string | undefined {
  return request.headers.get(CSRF_HEADER) ?? undefined;
}
