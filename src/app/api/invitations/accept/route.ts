import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { apiError, apiJson, setSessionCookies } from "@/http/api-response";
import { assertPreauthCsrf, assertSameOrigin, clientIpHash, readJsonObject } from "@/http/request";
import {
  AppError,
  INVITATION_THROTTLE,
  takeThrottleSlot,
  throttleKey,
} from "@/modules/identity";
import { acceptInvitation } from "@/modules/stores";

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    assertPreauthCsrf(request);
    const db = database();
    const slot = await takeThrottleSlot(
      db,
      throttleKey("invitation.public", clientIpHash(request)),
      INVITATION_THROTTLE,
    );
    if (!slot.allowed) {
      throw new AppError("rate_limited", 429, { retryAfterSeconds: slot.retryAfterSeconds });
    }

    const body = await readJsonObject(request);
    const locale = body.locale;
    if (typeof locale !== "string" || !isLocale(locale)) {
      throw new AppError("invalid_input", 400, { field: "locale" });
    }

    const result = await acceptInvitation(db, {
      token: body.token,
      password: body.password,
      verificationCode: body.verificationCode,
      email: body.email,
      storeName: body.storeName,
    });
    const response = apiJson({ redirectTo: `/${locale}/app` });
    setSessionCookies(response, result.session);
    return response;
  } catch (error) {
    return apiError(error);
  }
}
