import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson, clearSessionCookies, setMfaPendingCookie } from "@/http/api-response";
import { assertPreauthCsrf, assertSameOrigin } from "@/http/request";
import { cancelMfaChallenge, revokePresentedSession } from "@/modules/identity";
import { CSRF_COOKIE, CSRF_HEADER, MFA_PENDING_COOKIE, PREAUTH_COOKIE, SESSION_COOKIE } from "@/shared/cookies";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const db = database();
    const pending = request.cookies.get(MFA_PENDING_COOKIE)?.value;
    const revoked = await revokePresentedSession(
      db,
      request.cookies.get(SESSION_COOKIE)?.value,
      request.cookies.get(CSRF_COOKIE)?.value,
      request.headers.get(CSRF_HEADER),
    );
    if (pending) {
      const preauth = revoked ? request.cookies.get(PREAUTH_COOKIE)?.value : assertPreauthCsrf(request);
      if (preauth) await cancelMfaChallenge(db, pending, preauth);
    }
    const response = apiJson({ ok: true });
    clearSessionCookies(response);
    setMfaPendingCookie(response);
    return response;
  } catch (error) {
    return apiError(error);
  }
}
