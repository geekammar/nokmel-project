import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { AppError, authenticateSession, requireFreshPlatformAdmin, requirePlatformAdmin } from "@/modules/identity";
import { issueInvitation } from "@/modules/stores";
import { SESSION_COOKIE } from "@/shared/cookies";

export async function POST(
  request: NextRequest,
  context: RouteContext<"/api/admin/stores/[storeId]/invitations">,
) {
  try {
    assertSameOrigin(request);
    const db = database();
    const principal = requirePlatformAdmin(
      await authenticateSession(db, request.cookies.get(SESSION_COOKIE)?.value),
    );
    assertSessionCsrf(request, principal);
    requireFreshPlatformAdmin(principal);

    const { storeId } = await context.params;
    const body = await readJsonObject(request);
    const locale = body.locale;
    if (typeof locale !== "string" || !isLocale(locale)) {
      throw new AppError("invalid_input", 400, { field: "locale" });
    }

    const origin = process.env.APP_ORIGIN
      ? URL.parse(process.env.APP_ORIGIN)?.origin
      : new URL(request.url).origin;
    if (!origin) throw new AppError("internal", 500);

    const result = await issueInvitation(db, principal, {
      storeId,
      email: body.email,
      role: body.role,
      ttlHours: body.ttlHours,
      operationKey: body.operationKey,
    });

    return apiJson(
      {
        invitation: result.invitation,
        inviteUrl: result.token ? `${origin}/${locale}/invite#${result.token}` : null,
        replayed: result.replayed,
      },
      result.replayed ? 200 : 201,
    );
  } catch (error) {
    return apiError(error);
  }
}
