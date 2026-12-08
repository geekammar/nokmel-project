import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf } from "@/http/request";
import { authenticateSession, disableUserAccount, requireFreshPlatformAdmin, requirePlatformAdmin } from "@/modules/identity";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/admin/users/[userId]/disable">,
) {
  try {
    assertSameOrigin(request);
    const db = database();
    const principal = requirePlatformAdmin(
      await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value),
    );
    assertSessionCsrf(request, principal);
    requireFreshPlatformAdmin(principal);
    const { userId } = await context.params;
    const result = await disableUserAccount(db, principal, userId);
    return apiJson(result);
  } catch (error) {
    return apiError(error);
  }
}
