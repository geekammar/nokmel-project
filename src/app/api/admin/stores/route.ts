import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { authenticateSession, requireFreshPlatformAdmin, requirePlatformAdmin } from "@/modules/identity";
import { createDraftStore } from "@/modules/stores";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const db = database();
    const principal = requirePlatformAdmin(
      await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value),
    );
    assertSessionCsrf(request, principal);
    requireFreshPlatformAdmin(principal);

    const body = await readJsonObject(request);
    const result = await createDraftStore(db, principal, {
      name: body.name,
      operationKey: body.operationKey,
    });
    return apiJson(result, result.replayed ? 200 : 201);
  } catch (error) {
    return apiError(error);
  }
}
