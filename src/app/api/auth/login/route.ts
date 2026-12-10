import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { apiError, apiJson, clearSessionCookies, setMfaPendingCookie, setSessionCookies } from "@/http/api-response";
import { assertPreauthCsrf, assertSameOrigin, clientIpHash, readJsonObject } from "@/http/request";
import { assertFounderReturnPath, assertReturnPath } from "@/http/return-path";
import { AppError, cancelMfaChallenge, signIn } from "@/modules/identity";
import { MFA_PENDING_COOKIE } from "@/shared/cookies";

export async function POST(request: NextRequest) {
  let restarted = false;
  try {
    assertSameOrigin(request);
    const preauthToken = assertPreauthCsrf(request);
    const db = database();
    await cancelMfaChallenge(db, request.cookies.get(MFA_PENDING_COOKIE)?.value, preauthToken);
    restarted = true;
    const body = await readJsonObject(request);
    const locale = body.locale;
    if (typeof locale !== "string" || !isLocale(locale)) {
      throw new AppError("invalid_input", 400, { field: "locale" });
    }
    // The destination is re-validated here: the form value is never trusted.
    const returnTo = assertReturnPath(body.next, locale);

    const result = await signIn(db, {
      email: body.email,
      password: body.password,
      ipHash: clientIpHash(request),
      mfa: { preauthToken, returnPath: assertFounderReturnPath(body.next, locale) ?? `/${locale}/admin` },
    });

    if (result.kind === "mfa") {
      const response = apiJson({ redirectTo: `/${locale}/login/mfa` });
      clearSessionCookies(response);
      setMfaPendingCookie(response, result.token);
      return response;
    }
    const response = apiJson({ redirectTo: returnTo ?? `/${locale}/app` });
    setMfaPendingCookie(response);
    setSessionCookies(response, result.session);
    return response;
  } catch (error) {
    const response = apiError(error);
    if (restarted) setMfaPendingCookie(response);
    return response;
  }
}
