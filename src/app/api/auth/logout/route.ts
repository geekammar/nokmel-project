import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson, clearSessionCookies, setMfaPendingCookie } from "@/http/api-response";
import { assertPreauthCsrf, assertSameOrigin, assertSessionCsrf } from "@/http/request";
import { authenticateSession, cancelMfaChallenge, revokeSession } from "@/modules/identity";
import { MFA_PENDING_COOKIE, PREAUTH_COOKIE, SESSION_COOKIE } from "@/shared/cookies";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const db = database();
    const pending = request.cookies.get(MFA_PENDING_COOKIE)?.value;
    const principal = await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    if (principal) {
      assertSessionCsrf(request, principal);
      await revokeSession(db, principal.sessionId);
    }
    if (pending) {
      const preauth = principal ? request.cookies.get(PREAUTH_COOKIE)?.value : assertPreauthCsrf(request);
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
