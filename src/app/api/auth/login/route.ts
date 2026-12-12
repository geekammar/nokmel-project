import type { NextRequest } from "next/server";
import { database } from "@/db/client";
import { isLocale } from "@/i18n/locale";
import { apiError, apiJson, clearSessionCookies, setMfaPendingCookie, setSessionCookies } from "@/http/api-response";
import { assertPreauthCsrf, assertSameOrigin, clientIpHash, readJsonObject } from "@/http/request";
import { assertFounderDestination, assertFounderReturnPath, assertReturnPath } from "@/http/return-path";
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
    // The authentication-entry discriminator is a strict, bounded server-side
    // contract: an absent entry keeps legacy behavior, only "founder" is known.
    const entry = body.entry;
    if (entry !== undefined && entry !== "founder") {
      throw new AppError("invalid_input", 400, { field: "entry" });
    }
    // The destination is re-validated here: the form value is never trusted.
    // The dedicated Founder entry accepts only Founder-scoped destinations,
    // while the legacy shared login keeps its merchant-compatible behavior.
    const returnTo = assertReturnPath(body.next, locale);
    const founderPath = (
      entry === "founder" ? assertFounderDestination(body.next, locale) : assertFounderReturnPath(body.next, locale)
    ) ?? `/${locale}/admin`;

    const result = await signIn(db, {
      email: body.email,
      password: body.password,
      ipHash: clientIpHash(request),
      entry: entry === "founder" ? "founder" : undefined,
      mfa: { preauthToken, returnPath: founderPath },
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
