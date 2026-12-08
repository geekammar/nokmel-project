import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf } from "@/http/request";
import { authenticateSession, requireFreshPlatformAdmin, requirePlatformAdmin } from "@/modules/identity";
import { revokeInvitation } from "@/modules/stores";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/admin/invitations/[invitationId]/revoke">,
) {
  try {
    assertSameOrigin(request);
    const db = database();
    const principal = requirePlatformAdmin(
      await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value),
    );
    assertSessionCsrf(request, principal);
    requireFreshPlatformAdmin(principal);
    const { invitationId } = await context.params;
    const result = await revokeInvitation(db, principal, invitationId);
    return apiJson(result);
  } catch (error) {
    return apiError(error);
  }
}
