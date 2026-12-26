import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { apiError, apiJson } from "@/http/api-response";
import { assertSameOrigin, assertSessionCsrf, readJsonObject } from "@/http/request";
import { authenticateSession, requireFreshPlatformAdmin, requirePlatformAdmin } from "@/modules/identity";
import { isLocale } from "@/i18n/locale";
import { AppError } from "@/modules/identity";
import { createDraftStore, inviteDiscoveryOwner } from "@/modules/stores";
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
    if (body.intent === "invite-owner") {
      if (typeof body.locale !== "string" || !isLocale(body.locale)) throw new AppError("invalid_input", 400);
      const origin = process.env.APP_ORIGIN ? URL.parse(process.env.APP_ORIGIN)?.origin : null;
      if (!origin) throw new AppError("internal", 500);
      const result = await inviteDiscoveryOwner(db, principal, { email: body.email, operationKey: body.operationKey });
      return apiJson({ store: result.store, invitation: result.invitation,
        inviteUrl: result.token ? `${origin}/${body.locale}/invite#${result.token}` : null,
        verificationCode: result.verificationCode, replayed: result.replayed }, result.replayed ? 200 : 201);
    }
    const result = await createDraftStore(db, principal, {
      name: body.name,
      operationKey: body.operationKey,
    });
    return apiJson(result, result.replayed ? 200 : 201);
  } catch (error) {
    return apiError(error);
  }
}
