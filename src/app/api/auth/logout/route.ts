import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson, clearSessionCookies } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf } from "@/http/request";
import { authenticateSession, revokeSession } from "@/modules/identity";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const db = database();
    const principal = await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value);
    if (principal) {
      assertSessionCsrf(request, principal);
      await revokeSession(db, principal.sessionId);
    }
    const response = apiJson({ ok: true });
    clearSessionCookies(response);
    return response;
  } catch (error) {
    return apiError(error);
  }
}
