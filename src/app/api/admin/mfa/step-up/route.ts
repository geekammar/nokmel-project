import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { authenticateSession, requirePlatformAdmin, stepUpFounder } from "@/modules/identity";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const db = database();
    const principal = requirePlatformAdmin(await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value));
    assertSessionCsrf(request, principal);
    const body = await readJsonObject(request, 1024);
    await stepUpFounder(db, principal, body.code);
    return apiJson({ ok: true });
  } catch (error) {
    return apiError(error);
  }
}
